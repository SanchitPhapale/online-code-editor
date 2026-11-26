require("dotenv").config();
const dns = require("dns");
// Use Google DNS for local development
if (process.env.NODE_ENV !== "production") {
    dns.setServers(["8.8.8.8", "8.8.4.4"]);
}

const express = require("express");
const mongoose = require("mongoose");
const session = require("express-session");
const MongoStore = require("connect-mongo");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const crypto = require("crypto");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;
const isProduction = process.env.NODE_ENV === "production";


app.listen(PORT, "0.0.0.0", () => {
  console.log(`Server running on port ${PORT}`);
});

if (
  !process.env.MONGODB_URI ||
  !process.env.SESSION_SECRET ||
  !process.env.APP_PASSWORD
) {
  console.error(
    "Missing required environment variables. Check your .env file.",
  );
  process.exit(1);
}
if (process.env.SESSION_SECRET.length < 32) {
  console.error("SESSION_SECRET must be at least 32 characters long.");
  process.exit(1);
}

if (isProduction) app.set("trust proxy", 1);

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: [
          "'self'",
          "https://cdnjs.cloudflare.com",
          "https://cdn.jsdelivr.net",
        ],
        styleSrc: [
          "'self'",
          "'unsafe-inline'",
          "https://cdnjs.cloudflare.com",
          "https://fonts.googleapis.com",
        ],
        fontSrc: [
          "'self'",
          "https://fonts.gstatic.com",
          "https://cdnjs.cloudflare.com",
          "data:",
        ],
        connectSrc: ["'self'"],
        imgSrc: ["'self'", "data:"],
        upgradeInsecureRequests: isProduction ? [] : null,
      },
    },
  }),
);
app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: false }));

const cookieSecure = process.env.COOKIE_SECURE === "true" || isProduction;

app.use(
  session({
    name: "sanchit.editor.sid",
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    store: MongoStore.create({
      mongoUrl: process.env.MONGODB_URI,
      collectionName: "sessions",
      ttl: 60 * 60 * 24 * 7,
    }),
    cookie: {
      httpOnly: true,
      secure: cookieSecure,
      sameSite: "lax",
      maxAge: 1000 * 60 * 60 * 24 * 7,
    },
  }),
);

const fileSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 180 },
  content: { type: String, default: "" },
  parentFolderId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Folder",
    default: null,
  },
  isDeleted: { type: Boolean, default: false },
  deletedAt: { type: Date, default: null },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
  lastSavedAt: { type: Date, default: Date.now },
  sizeBytes: { type: Number, default: 0 },
  encoding: { type: String, default: "UTF-8" },
});
fileSchema.index({ isDeleted: 1, parentFolderId: 1, name: 1 });
const File = mongoose.model("File", fileSchema);

const folderSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 180 },
  parentFolderId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Folder",
    default: null,
  },
  isDeleted: { type: Boolean, default: false },
  deletedAt: { type: Date, default: null },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});
folderSchema.index({ isDeleted: 1, parentFolderId: 1, name: 1 });
const Folder = mongoose.model("Folder", folderSchema);

const versionSchema = new mongoose.Schema({
  fileId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "File",
    required: true,
    index: true,
  },
  fileName: { type: String, required: true },
  content: { type: String, default: "" },
  message: { type: String, default: "Saved version", maxlength: 240 },
  createdAt: { type: Date, default: Date.now },
  sizeBytes: { type: Number, default: 0 },
});
const FileVersion = mongoose.model("FileVersion", versionSchema);

const activitySchema = new mongoose.Schema({
  action: { type: String, required: true },
  targetType: {
    type: String,
    enum: ["file", "folder", "workspace"],
    default: "file",
  },
  targetId: { type: mongoose.Schema.Types.ObjectId, default: null },
  targetName: { type: String, default: "" },
  details: { type: String, default: "" },
  createdAt: { type: Date, default: Date.now },
});
const Activity = mongoose.model("Activity", activitySchema);

function requireAuth(req, res, next) {
  if (req.session && req.session.unlocked === true) return next();
  return res.status(401).json({ error: "Please unlock your workspace first." });
}
function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}
function validName(name) {
  return (
    typeof name === "string" &&
    name.trim().length > 0 &&
    name.trim().length <= 180 &&
    !/[\/\\]/.test(name.trim()) &&
    name.trim() !== "." &&
    name.trim() !== ".."
  );
}
function byteLength(value) {
  return Buffer.byteLength(value || "", "utf8");
}
async function logActivity(
  action,
  targetType,
  targetId,
  targetName,
  details = "",
) {
  await Activity.create({ action, targetType, targetId, targetName, details });
}

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: {
    error: "Too many login attempts. Please wait 15 minutes and try again.",
  },
});

app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    database: mongoose.connection.readyState === 1 ? "connected" : "connecting",
  });
});

app.get("/api/auth/status", (req, res) => {
  res.json({ unlocked: Boolean(req.session && req.session.unlocked) });
});

app.post("/api/auth/login", loginLimiter, async (req, res) => {
  const password = req.body && req.body.password;
  if (
    typeof password !== "string" ||
    !safeEqual(password, process.env.APP_PASSWORD)
  ) {
    return res
      .status(401)
      .json({ error: "That password isn't correct. Please try again." });
  }
  req.session.regenerate((err) => {
    if (err)
      return res
        .status(500)
        .json({ error: "Could not start a secure session." });
    req.session.unlocked = true;
    req.session.save((saveErr) => {
      if (saveErr)
        return res
          .status(500)
          .json({ error: "Could not save your login session." });
      res.json({ ok: true });
    });
  });
});

app.post("/api/auth/logout", requireAuth, (req, res) => {
  req.session.destroy(() => {
    res.clearCookie("sanchit.editor.sid");
    res.json({ ok: true });
  });
});

app.use("/api", (req, res, next) => {
  if (req.path.startsWith("/auth/") || req.path === "/health") return next();
  return requireAuth(req, res, next);
});

// Files and folders
app.get("/api/files", async (req, res, next) => {
  try {
    const files = await File.find({ isDeleted: false })
      .sort({ name: 1 })
      .lean();
    const folders = await Folder.find({ isDeleted: false })
      .sort({ name: 1 })
      .lean();
    res.json({
      files: files.map((f) => ({
        ...f,
        id: String(f._id),
        parentFolderId: f.parentFolderId ? String(f.parentFolderId) : null,
      })),
      folders: folders.map((f) => ({
        ...f,
        id: String(f._id),
        parentFolderId: f.parentFolderId ? String(f.parentFolderId) : null,
      })),
    });
  } catch (e) {
    next(e);
  }
});

app.post("/api/files", async (req, res, next) => {
  try {
    const { name, parentFolderId = null, content = "" } = req.body || {};
    if (!validName(name))
      return res.status(400).json({ error: "Enter a valid file name." });
    if (typeof content !== "string" || byteLength(content) > 1024 * 1024) {
      return res
        .status(400)
        .json({ error: "Files must contain text and be no larger than 1 MB." });
    }
    if (parentFolderId && !mongoose.isValidObjectId(parentFolderId))
      return res.status(400).json({ error: "Invalid folder." });
    if (
      parentFolderId &&
      !(await Folder.exists({ _id: parentFolderId, isDeleted: false }))
    )
      return res.status(404).json({ error: "Folder not found." });
    const file = await File.create({
      name: name.trim(),
      parentFolderId: parentFolderId || null,
      content,
      sizeBytes: byteLength(content),
    });
    await FileVersion.create({
      fileId: file._id,
      fileName: file.name,
      content,
      message: "File created",
      sizeBytes: file.sizeBytes,
    });
    await logActivity(
      "created",
      "file",
      file._id,
      file.name,
      "New file created",
    );
    res
      .status(201)
      .json({
        file: {
          ...file.toObject(),
          id: String(file._id),
          parentFolderId: file.parentFolderId
            ? String(file.parentFolderId)
            : null,
        },
      });
  } catch (e) {
    next(e);
  }
});

app.get("/api/files/:id", async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id))
      return res.status(400).json({ error: "Invalid file ID." });
    const file = await File.findOne({
      _id: req.params.id,
      isDeleted: false,
    }).lean();
    if (!file) return res.status(404).json({ error: "File not found." });
    res.json({
      file: {
        ...file,
        id: String(file._id),
        parentFolderId: file.parentFolderId
          ? String(file.parentFolderId)
          : null,
      },
    });
  } catch (e) {
    next(e);
  }
});

app.put("/api/files/:id", async (req, res, next) => {
  try {
    const { content, message, createVersion = false, name } = req.body || {};
    if (!mongoose.isValidObjectId(req.params.id))
      return res.status(400).json({ error: "Invalid file ID." });
    const file = await File.findOne({ _id: req.params.id, isDeleted: false });
    if (!file) return res.status(404).json({ error: "File not found." });
    if (typeof name === "string") {
      if (!validName(name))
        return res.status(400).json({ error: "Enter a valid file name." });
      file.name = name.trim();
    }
    if (content !== undefined) {
      if (typeof content !== "string" || byteLength(content) > 1024 * 1024)
        return res
          .status(400)
          .json({
            error: "Files must contain text and be no larger than 1 MB.",
          });
      file.content = content;
      file.sizeBytes = byteLength(content);
    }
    file.updatedAt = new Date();
    file.lastSavedAt = new Date();
    await file.save();
    if (createVersion) {
      await FileVersion.create({
        fileId: file._id,
        fileName: file.name,
        content: file.content,
        message:
          typeof message === "string" && message.trim()
            ? message.trim().slice(0, 240)
            : "Manual save",
        sizeBytes: file.sizeBytes,
      });
      await logActivity(
        "saved version",
        "file",
        file._id,
        file.name,
        message || "Manual save",
      );
    } else if (typeof name === "string") {
      await logActivity("renamed", "file", file._id, file.name, "File renamed");
    }
    res.json({
      ok: true,
      file: {
        ...file.toObject(),
        id: String(file._id),
        parentFolderId: file.parentFolderId
          ? String(file.parentFolderId)
          : null,
      },
    });
  } catch (e) {
    next(e);
  }
});

app.post("/api/folders", async (req, res, next) => {
  try {
    const { name, parentFolderId = null } = req.body || {};
    if (!validName(name))
      return res.status(400).json({ error: "Enter a valid folder name." });
    if (parentFolderId && !mongoose.isValidObjectId(parentFolderId))
      return res.status(400).json({ error: "Invalid parent folder." });
    if (
      parentFolderId &&
      !(await Folder.exists({ _id: parentFolderId, isDeleted: false }))
    )
      return res.status(404).json({ error: "Parent folder not found." });
    const folder = await Folder.create({
      name: name.trim(),
      parentFolderId: parentFolderId || null,
    });
    await logActivity(
      "created",
      "folder",
      folder._id,
      folder.name,
      "New folder created",
    );
    res
      .status(201)
      .json({
        folder: {
          ...folder.toObject(),
          id: String(folder._id),
          parentFolderId: folder.parentFolderId
            ? String(folder.parentFolderId)
            : null,
        },
      });
  } catch (e) {
    next(e);
  }
});

app.patch("/api/folders/:id", async (req, res, next) => {
  try {
    const { name, parentFolderId } = req.body || {};
    if (!mongoose.isValidObjectId(req.params.id))
      return res.status(400).json({ error: "Invalid folder ID." });
    const folder = await Folder.findOne({
      _id: req.params.id,
      isDeleted: false,
    });
    if (!folder) return res.status(404).json({ error: "Folder not found." });
    if (name !== undefined) {
      if (!validName(name))
        return res.status(400).json({ error: "Enter a valid folder name." });
      folder.name = name.trim();
    }
    if (parentFolderId !== undefined) {
      if (
        parentFolderId &&
        (!mongoose.isValidObjectId(parentFolderId) ||
          parentFolderId === String(folder._id))
      )
        return res.status(400).json({ error: "Invalid destination folder." });
      folder.parentFolderId = parentFolderId || null;
    }
    folder.updatedAt = new Date();
    await folder.save();
    await logActivity(
      "updated",
      "folder",
      folder._id,
      folder.name,
      "Folder renamed or moved",
    );
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

app.post("/api/files/:id/trash", async (req, res, next) => {
  try {
    const file = await File.findOne({ _id: req.params.id, isDeleted: false });
    if (!file) return res.status(404).json({ error: "File not found." });
    file.isDeleted = true;
    file.deletedAt = new Date();
    await file.save();
    await logActivity("moved to recycle bin", "file", file._id, file.name);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

app.post("/api/folders/:id/trash", async (req, res, next) => {
  try {
    const folder = await Folder.findOne({
      _id: req.params.id,
      isDeleted: false,
    });
    if (!folder) return res.status(404).json({ error: "Folder not found." });
    const folderIds = [folder._id];
    async function collect(parentId) {
      const children = await Folder.find({
        parentFolderId: parentId,
        isDeleted: false,
      }).select("_id");
      for (const child of children) {
        folderIds.push(child._id);
        await collect(child._id);
      }
    }
    await collect(folder._id);
    await Folder.updateMany(
      { _id: { $in: folderIds } },
      { isDeleted: true, deletedAt: new Date() },
    );
    await File.updateMany(
      { parentFolderId: { $in: folderIds }, isDeleted: false },
      { isDeleted: true, deletedAt: new Date() },
    );
    await logActivity(
      "moved to recycle bin",
      "folder",
      folder._id,
      folder.name,
      "Folder and its contents moved to recycle bin",
    );
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

app.get("/api/trash", async (req, res, next) => {
  try {
    const files = await File.find({ isDeleted: true })
      .sort({ deletedAt: -1 })
      .lean();
    const folders = await Folder.find({ isDeleted: true })
      .sort({ deletedAt: -1 })
      .lean();
    res.json({
      files: files.map((f) => ({
        ...f,
        id: String(f._id),
        parentFolderId: f.parentFolderId ? String(f.parentFolderId) : null,
      })),
      folders: folders.map((f) => ({
        ...f,
        id: String(f._id),
        parentFolderId: f.parentFolderId ? String(f.parentFolderId) : null,
      })),
    });
  } catch (e) {
    next(e);
  }
});

app.post("/api/trash/:type/:id/restore", async (req, res, next) => {
  try {
    const Model =
      req.params.type === "file"
        ? File
        : req.params.type === "folder"
          ? Folder
          : null;
    if (!Model || !mongoose.isValidObjectId(req.params.id))
      return res.status(400).json({ error: "Invalid recycle bin item." });
    const item = await Model.findOne({ _id: req.params.id, isDeleted: true });
    if (!item) return res.status(404).json({ error: "Item not found." });
    if (req.params.type === "folder") {
      const ids = [item._id];
      async function collect(parentId) {
        const children = await Folder.find({
          parentFolderId: parentId,
          isDeleted: true,
        }).select("_id");
        for (const child of children) {
          ids.push(child._id);
          await collect(child._id);
        }
      }
      await collect(item._id);
      await Folder.updateMany(
        { _id: { $in: ids } },
        { isDeleted: false, deletedAt: null },
      );
      await File.updateMany(
        { parentFolderId: { $in: ids } },
        { isDeleted: false, deletedAt: null },
      );
    } else {
      item.isDeleted = false;
      item.deletedAt = null;
      await item.save();
    }
    await logActivity("restored", req.params.type, item._id, item.name);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

app.delete("/api/trash/:type/:id", async (req, res, next) => {
  try {
    const Model =
      req.params.type === "file"
        ? File
        : req.params.type === "folder"
          ? Folder
          : null;
    if (!Model || !mongoose.isValidObjectId(req.params.id))
      return res.status(400).json({ error: "Invalid recycle bin item." });
    const item = await Model.findOne({ _id: req.params.id, isDeleted: true });
    if (!item)
      return res.status(404).json({ error: "Item not found in recycle bin." });
    if (req.params.type === "folder") {
      const ids = [item._id];
      async function collect(parentId) {
        const children = await Folder.find({ parentFolderId: parentId }).select(
          "_id",
        );
        for (const child of children) {
          ids.push(child._id);
          await collect(child._id);
        }
      }
      await collect(item._id);
      const nestedFiles = await File.find({
        parentFolderId: { $in: ids },
      }).select("_id");
      await FileVersion.deleteMany({
        fileId: { $in: nestedFiles.map((file) => file._id) },
      });
      await File.deleteMany({ parentFolderId: { $in: ids } });
      await Folder.deleteMany({ _id: { $in: ids } });
    } else {
      await File.deleteOne({ _id: item._id });
      await FileVersion.deleteMany({ fileId: item._id });
    }
    await logActivity(
      "permanently deleted",
      req.params.type,
      item._id,
      item.name,
      "Permanent deletion",
    );
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

app.delete("/api/trash", async (req, res, next) => {
  try {
    const files = await File.find({ isDeleted: true }).select("_id name");
    const fileIds = files.map((x) => x._id);
    await FileVersion.deleteMany({ fileId: { $in: fileIds } });
    await File.deleteMany({ isDeleted: true });
    await Folder.deleteMany({ isDeleted: true });
    await logActivity(
      "emptied recycle bin",
      "workspace",
      null,
      "Recycle Bin",
      "All trashed files and folders permanently deleted",
    );
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

app.get("/api/files/:id/versions", async (req, res, next) => {
  try {
    const versions = await FileVersion.find({ fileId: req.params.id })
      .sort({ createdAt: -1 })
      .select("-content")
      .lean();
    res.json({ versions: versions.map((v) => ({ ...v, id: String(v._id) })) });
  } catch (e) {
    next(e);
  }
});

app.get("/api/files/:id/versions/:versionId", async (req, res, next) => {
  try {
    const version = await FileVersion.findOne({
      _id: req.params.versionId,
      fileId: req.params.id,
    }).lean();
    if (!version) return res.status(404).json({ error: "Version not found." });
    res.json({ version: { ...version, id: String(version._id) } });
  } catch (e) {
    next(e);
  }
});

app.post(
  "/api/files/:id/versions/:versionId/restore",
  async (req, res, next) => {
    try {
      const file = await File.findOne({ _id: req.params.id, isDeleted: false });
      const version = await FileVersion.findOne({
        _id: req.params.versionId,
        fileId: req.params.id,
      });
      if (!file || !version)
        return res.status(404).json({ error: "File or version not found." });
      await FileVersion.create({
        fileId: file._id,
        fileName: file.name,
        content: file.content,
        message: "Snapshot before restoring an older version",
        sizeBytes: file.sizeBytes,
      });
      file.content = version.content;
      file.sizeBytes = byteLength(version.content);
      file.updatedAt = new Date();
      file.lastSavedAt = new Date();
      await file.save();
      await FileVersion.create({
        fileId: file._id,
        fileName: file.name,
        content: file.content,
        message: "Restored previous version",
        sizeBytes: file.sizeBytes,
      });
      await logActivity(
        "restored version",
        "file",
        file._id,
        file.name,
        "Restored an older version",
      );
      res.json({
        ok: true,
        file: {
          id: String(file._id),
          content: file.content,
          name: file.name,
          sizeBytes: file.sizeBytes,
          updatedAt: file.updatedAt,
        },
      });
    } catch (e) {
      next(e);
    }
  },
);

app.get("/api/activity", async (req, res, next) => {
  try {
    const items = await Activity.find()
      .sort({ createdAt: -1 })
      .limit(150)
      .lean();
    res.json({ activity: items.map((x) => ({ ...x, id: String(x._id) })) });
  } catch (e) {
    next(e);
  }
});

app.get("/api/stats", async (req, res, next) => {
  try {
    const [fileCount, folderCount, trashFiles, trashFolders] =
      await Promise.all([
        File.countDocuments({ isDeleted: false }),
        Folder.countDocuments({ isDeleted: false }),
        File.countDocuments({ isDeleted: true }),
        Folder.countDocuments({ isDeleted: true }),
      ]);
    res.json({ fileCount, folderCount, trashCount: trashFiles + trashFolders });
  } catch (e) {
    next(e);
  }
});

app.use(express.static(path.join(__dirname, "public")));

app.get("*", (req, res) =>
  res.sendFile(path.join(__dirname, "public", "index.html")),
);

app.use((err, req, res, next) => {
  console.error(err);
  if (err && err.code === 11000)
    return res
      .status(409)
      .json({ error: "An item with that name already exists." });
  res
    .status(500)
    .json({ error: "Something went wrong on the server. Please try again." });
});

mongoose
  .connect(process.env.MONGODB_URI)
  .then(() => {
    console.log("Connected to MongoDB Atlas.");
    app.listen(PORT, () =>
      console.log(`Sanchit Cloud Editor running on port ${PORT}`),
    );
  })
  .catch((err) => {
    console.error("MongoDB connection failed:", err.message);
    process.exit(1);
  });
