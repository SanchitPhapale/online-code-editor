
(() => {
  const $ = (id) => document.getElementById(id);
  const state = {
    files: [],
    folders: [],
    trashFiles: [],
    trashFolders: [],
    activity: [],
    currentFile: null,
    currentView: "files",
    editor: null,
    dirty: false,
    saveTimer: null,
    autosaveTimer: null,
    fontSize: 13,
    wrap: true,
    theme: "light",
    expandedFolders: new Set(),
    contextTarget: null,
    recentIds: [],
    favorites: new Set(),
  };

  async function api(url, options = {}) {
    const response = await fetch(url, {
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        ...(options.headers || {}),
      },
      ...options,
    });
    const data =
      response.status === 204 ? {} : await response.json().catch(() => ({}));
    if (response.status === 401) {
      showLogin();
      throw new Error(data.error || "Please log in again.");
    }
    if (!response.ok) throw new Error(data.error || "Request failed.");
    return data;
  }

  function toast(message, type = "") {
    const node = document.createElement("div");
    node.className = `toast ${type}`;
    node.textContent = message;
    $("toastRegion").appendChild(node);
    setTimeout(() => node.remove(), 3200);
  }

  function formatDate(value) {
    if (!value) return "—";
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(value));
  }

  function formatSize(bytes = 0) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  }

  function escapeHtml(value = "") {
    return String(value).replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
  }

  function showLogin() {
    $("appShell").classList.add("hidden");
    $("loginScreen").classList.remove("hidden");
    $("passwordInput").value = "";
    $("passwordInput").focus();
  }

  function showApp() {
    $("loginScreen").classList.add("hidden");
    $("appShell").classList.remove("hidden");
  }

  async function checkSession() {
    try {
      const result = await api("/api/auth/status");
      if (result.unlocked) {
        showApp();
        await refreshAll();
      } else showLogin();
    } catch {
      showLogin();
    }
  }

  $("togglePassword").addEventListener("click", () => {
    const input = $("passwordInput");
    input.type = input.type === "password" ? "text" : "password";
  });

  $("loginForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    $("loginError").textContent = "";
    const button = $("loginForm").querySelector("button[type=submit]");
    button.disabled = true;
    button.textContent = "Unlocking…";
    try {
      await api("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ password: $("passwordInput").value }),
      });
      showApp();
      await refreshAll();
      toast("Workspace unlocked.");
    } catch (error) {
      $("loginError").textContent = error.message;
    } finally {
      button.disabled = false;
      button.innerHTML = "Unlock workspace <span>→</span>";
    }
  });

  $("logoutButton").addEventListener("click", async () => {
    try {
      await api("/api/auth/logout", { method: "POST", body: "{}" });
    } catch (e) {
      /* lock locally even if session expired */
    }
    state.currentFile = null;
    showLogin();
    toast("Workspace locked.");
  });

  function initEditor() {
    if (state.editor) return;
    state.editor = CodeMirror.fromTextArea($("codeEditor"), {
      theme: "material-darker",
      lineNumbers: true,
      styleActiveLine: true,
      matchBrackets: true,
      autoCloseBrackets: true,
      lineWrapping: true,
      indentUnit: 2,
      tabSize: 2,
      viewportMargin: Infinity,
    });
    state.editor.on("change", () => {
      if (!state.currentFile) return;
      markDirty(true);
      clearTimeout(state.autosaveTimer);
      state.autosaveTimer = setTimeout(() => autosave(), 1400);
      updateCursor();
    });
    state.editor.on("cursorActivity", updateCursor);
    state.editor.setSize("100%", "100%");
  }

  function modeFor(name) {
    const ext = (name.split(".").pop() || "").toLowerCase();
    const modes = {
      html: "htmlmixed",
      htm: "htmlmixed",
      xhtml: "htmlmixed",
      css: "css",
      scss: "text/x-scss",
      js: "javascript",
      mjs: "javascript",
      cjs: "javascript",
      jsx: "jsx",
      ts: "javascript",
      json: { name: "javascript", json: true },
      md: "markdown",
      markdown: "markdown",
      py: "python",
      java: "text/x-java",
      c: "text/x-csrc",
      h: "text/x-csrc",
      cpp: "text/x-c++src",
      cc: "text/x-c++src",
      cs: "text/x-csharp",
      php: "application/x-httpd-php",
      sql: "text/x-sql",
      xml: "xml",
      svg: "xml",
      yml: "yaml",
      yaml: "yaml",
      sh: "shell",
      txt: null,
    };
    return Object.prototype.hasOwnProperty.call(modes, ext) ? modes[ext] : null;
  }

  function languageLabel(name) {
    const ext = (name.split(".").pop() || "txt").toUpperCase();
    return (
      {
        HTM: "HTML",
        JS: "JavaScript",
        MJS: "JavaScript",
        CSS: "CSS",
        JSON: "JSON",
        MD: "Markdown",
        PY: "Python",
        CPP: "C++",
        TXT: "Plain text",
      }[ext] || ext
    );
  }

  function markDirty(value) {
    state.dirty = value;
    $("dirtyIndicator").classList.toggle("hidden", !value);
    $("tabDirty").classList.toggle("hidden", !value);
    $("saveStatus").textContent = value
      ? "Unsaved changes"
      : "All changes saved";
    $("saveStatus").style.color = value ? "#bd8b4d" : "";
  }

  function updateCursor() {
    if (!state.editor) return;
    const p = state.editor.getCursor();
    $("lineColumn").textContent = `Ln ${p.line + 1}, Col ${p.ch + 1}`;
    $("fileSize").textContent = formatSize(
      new Blob([state.editor.getValue()]).size,
    );
  }

  function openEditorView() {
    $("welcomeView").classList.add("hidden");
    $("listView").classList.add("hidden");
    $("editorView").classList.remove("hidden");
    state.currentView = "editor";
  }

  async function openFile(id) {
    try {
      const { file } = await api(`/api/files/${id}`);
      state.currentFile = file;
      state.recentIds = [id, ...state.recentIds.filter((x) => x !== id)].slice(
        0,
        30,
      );
      initEditor();
      state.editor.setOption("mode", modeFor(file.name));
      state.editor.setValue(file.content || "");
      state.editor.clearHistory();
      markDirty(false);
      openEditorView();
      $("editorFileName").textContent = file.name;
      $("tabFileName").textContent = file.name;
      $("languageLabel").textContent = languageLabel(file.name);
      $("fileTypeIcon").textContent = iconFor(file.name);
      updateCursor();
      renderTree();
      if (window.innerWidth <= 760)
        $("sidebar").classList.remove("mobile-open");
      setTimeout(() => state.editor.refresh(), 30);
    } catch (e) {
      toast(e.message, "error");
    }
  }

  async function saveCurrent(createVersion = true, message = "") {
    if (!state.currentFile) return;
    const content = state.editor.getValue();
    $("saveButton").disabled = true;
    $("saveStatus").textContent = "Saving…";
    try {
      const result = await api(`/api/files/${state.currentFile.id}`, {
        method: "PUT",
        body: JSON.stringify({ content, createVersion, message }),
      });
      state.currentFile = result.file;
      markDirty(false);
      $("saveStatus").textContent = "Saved successfully";
      $("editorFileName").textContent = result.file.name;
      $("tabFileName").textContent = result.file.name;
      $("fileSize").textContent = formatSize(result.file.sizeBytes);
      await refreshData(false);
      toast(
        createVersion
          ? "File saved and version recorded."
          : "Changes synced to cloud.",
      );
    } catch (e) {
      $("saveStatus").textContent = "Save failed";
      toast(e.message, "error");
    } finally {
      $("saveButton").disabled = false;
    }
  }

  async function autosave() {
    if (!state.currentFile || !state.dirty) return;
    const content = state.editor.getValue();
    try {
      const result = await api(`/api/files/${state.currentFile.id}`, {
        method: "PUT",
        body: JSON.stringify({ content, createVersion: false }),
      });
      state.currentFile = result.file;
      markDirty(false);
      $("saveStatus").textContent = "Synced to cloud";
      $("fileSize").textContent = formatSize(result.file.sizeBytes);
    } catch (e) {
      $("saveStatus").textContent = "Sync failed";
      toast("Autosave failed: " + e.message, "error");
    }
  }

  $("saveButton").addEventListener("click", () => {
    if (!state.currentFile) return;
    showModal(
      "Save version",
      "Add a short note describing what changed. This will be saved in the file history.",
      [
        {
          label: "Commit message",
          value: "Updated " + state.currentFile.name,
          id: "modalInput",
        },
      ],
      async () => saveCurrent(true, $("modalInput").value.trim()),
    );
  });

  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      if (state.currentFile) $("saveButton").click();
    }
    if (
      (e.ctrlKey || e.metaKey) &&
      e.key.toLowerCase() === "f" &&
      state.editor
    ) {
      e.preventDefault();
      $("findButton").click();
    }
  });

  $("findButton").addEventListener("click", () => {
    if (state.editor) state.editor.execCommand("find");
  });

  $("formatButton").addEventListener("click", formatDocument);

  async function formatDocument() {
    if (!state.editor || !state.currentFile) return;
    const ext = (state.currentFile.name.split(".").pop() || "").toLowerCase();
    const parser = {
      html: "html",
      htm: "html",
      css: "css",
      scss: "scss",
      js: "babel",
      jsx: "babel",
      json: "json",
      md: "markdown",
    }[ext];
    if (!parser || !window.prettier || !window.prettierPlugins) {
      toast("Formatting is not available for this file type.", "error");
      return;
    }
    try {
      const formatted = await prettier.format(state.editor.getValue(), {
        parser,
        plugins: prettierPlugins,
        semi: true,
        singleQuote: true,
        tabWidth: 2,
      });
      state.editor.setValue(formatted);
      toast("Document formatted. Save to keep this version.");
    } catch (e) {
      toast("Could not format: " + e.message, "error");
    }
  }

  $("wrapButton").addEventListener("click", () => {
    state.wrap = !state.wrap;
    state.editor && state.editor.setOption("lineWrapping", state.wrap);
    $("wrapButton").classList.toggle("active", state.wrap);
  });

  $("fontPlus").addEventListener("click", () => setFont(1));
  $("fontMinus").addEventListener("click", () => setFont(-1));

  function setFont(delta) {
    state.fontSize = Math.max(10, Math.min(22, state.fontSize + delta));
    document
      .querySelectorAll(".CodeMirror")
      .forEach((x) => (x.style.fontSize = state.fontSize + "px"));
  }

  $("themeButton").addEventListener("click", () => {
    document.body.classList.toggle("dark");
    state.theme = document.body.classList.contains("dark") ? "dark" : "light";
  });

  $("historyButton").addEventListener("click", showHistory);

  $("fileMoreButton").addEventListener("click", (e) => {
    if (!state.currentFile) return;
    showContextMenu(e.currentTarget, { type: "file", item: state.currentFile });
  });

  function iconFor(name) {
    const ext = (name.split(".").pop() || "").toLowerCase();
    return (
      {
        html: "◇",
        htm: "◇",
        css: "▧",
        js: "JS",
        json: "{}",
        md: "M",
        txt: "≡",
        py: "Py",
      }[ext] || "▤"
    );
  }

  function renderTree() {
    const root = $("fileTree");
    root.innerHTML = "";
    const files = state.files,
      folders = state.folders;
    if (!files.length && !folders.length) {
      root.innerHTML =
        '<div class="tree-empty">Your workspace is ready.<br>Create your first file.</div>';
      return;
    }
    const addLevel = (parentId, container, depth = 0) => {
      folders
        .filter((f) => (f.parentFolderId || null) === (parentId || null))
        .forEach((folder) => {
          const row = document.createElement("div");
          row.className = "tree-row";
          row.style.paddingLeft = 7 + depth * 1 + "px";
          row.innerHTML = `<span>${state.expandedFolders.has(folder.id) ? "⌄" : "›"}</span><span style="color:#bd9858">▰</span><span class="tree-label">${escapeHtml(folder.name)}</span><button class="tree-more" aria-label="Folder options">···</button>`;
          row.addEventListener("click", (e) => {
            if (e.target.closest(".tree-more")) return;
            state.expandedFolders.has(folder.id)
              ? state.expandedFolders.delete(folder.id)
              : state.expandedFolders.add(folder.id);
            renderTree();
          });
          row.querySelector(".tree-more").addEventListener("click", (e) => {
            e.stopPropagation();
            showContextMenu(e.currentTarget, { type: "folder", item: folder });
          });
          container.appendChild(row);
          if (state.expandedFolders.has(folder.id)) {
            const child = document.createElement("div");
            child.className = "tree-children";
            container.appendChild(child);
            addLevel(folder.id, child, depth + 1);
            files
              .filter((f) => f.parentFolderId === folder.id)
              .forEach((file) => addFileRow(file, child, depth + 1));
          }
        });
      if (!parentId)
        files
          .filter((f) => !f.parentFolderId)
          .forEach((file) => addFileRow(file, container, depth));
    };
    addLevel(null, root);
  }

  function addFileRow(file, container, depth) {
    const row = document.createElement("div");
    row.className =
      "tree-row" + (state.currentFile?.id === file.id ? " selected" : "");
    row.style.paddingLeft = 23 + depth * 1 + "px";
    row.innerHTML = `<span style="color:#7892ad">${iconFor(file.name)}</span><span class="tree-label">${escapeHtml(file.name)}</span><button class="tree-more" aria-label="File options">···</button>`;
    row.addEventListener("click", (e) => {
      if (!e.target.closest(".tree-more")) openFile(file.id);
    });
    row.querySelector(".tree-more").addEventListener("click", (e) => {
      e.stopPropagation();
      showContextMenu(e.currentTarget, { type: "file", item: file });
    });
    container.appendChild(row);
  }

  function showContextMenu(anchor, target) {
    state.contextTarget = target;
    const menu = $("contextMenu");
    menu.innerHTML =
      target.type === "file"
        ? `
      <button data-action="open">Open file</button><button data-action="rename">Rename</button>
      <button data-action="history">Version history</button><button data-action="favorite">☆ Add to favorites</button>
      <button data-action="trash" class="danger">Move to recycle bin</button>`
        : `
      <button data-action="rename">Rename folder</button><button data-action="newfile">New file inside</button>
      <button data-action="newfolder">New folder inside</button><button data-action="trash" class="danger">Move to recycle bin</button>`;
    const rect = anchor.getBoundingClientRect();
    menu.style.left = Math.min(rect.left, window.innerWidth - 205) + "px";
    menu.style.top = Math.min(rect.bottom + 5, window.innerHeight - 210) + "px";
    menu.classList.remove("hidden");
  }

  $("contextMenu").addEventListener("click", async (e) => {
    const action = e.target.dataset.action;
    if (!action || !state.contextTarget) return;
    const target = state.contextTarget;
    $("contextMenu").classList.add("hidden");
    if (action === "open") return openFile(target.item.id);
    if (action === "history") return showHistory(target.item.id);
    if (action === "rename") return renameItem(target.type, target.item);
    if (action === "trash") return moveToTrash(target.type, target.item);
    if (action === "newfile") return createFile(target.item.id);
    if (action === "newfolder") return createFolder(target.item.id);
    if (action === "favorite") {
      state.favorites.add(target.item.id);
      toast("Added to favorites (this device only).");
    }
  });

  document.addEventListener("click", (e) => {
    if (
      !e.target.closest("#contextMenu") &&
      !e.target.closest(".tree-more") &&
      e.target.id !== "fileMoreButton"
    )
      $("contextMenu").classList.add("hidden");
  });

  function showModal(title, description, fields, onConfirm, danger = false) {
    const card = $("modalCard");
    card.innerHTML =
      `<h2>${escapeHtml(title)}</h2><p>${escapeHtml(description)}</p>` +
      fields
        .map(
          (f) =>
            `<label for="${f.id}">${escapeHtml(f.label)}</label><input id="${f.id}" value="${escapeHtml(f.value || "")}" placeholder="${escapeHtml(f.placeholder || "")}" ${f.type === "password" ? 'type="password"' : ""}>`,
        )
        .join("") +
      `<div class="modal-actions"><button class="secondary-button" id="modalCancel">Cancel</button><button class="${danger ? "primary-button" : "primary-button"}" id="modalConfirm">${escapeHtml(danger ? "Delete permanently" : "Continue")}</button></div>`;
    $("modalBackdrop").classList.remove("hidden");
    $("modalCancel").onclick = closeModal;
    $("modalConfirm").onclick = async () => {
      try {
        await onConfirm();
        closeModal();
      } catch (e) {
        toast(e.message, "error");
      }
    };
    const input = fields.length ? $(fields[0].id) : null;
    if (input) {
      input.focus();
      input.select();
    }
  }

  function closeModal() {
    $("modalBackdrop").classList.add("hidden");
    $("modalCard").innerHTML = "";
  }

  $("modalBackdrop").addEventListener("click", (e) => {
    if (e.target.id === "modalBackdrop") closeModal();
  });

  async function createFile(parentFolderId = null) {
    showModal(
      "Create a new file",
      "Choose a name and extension. You can write any text or code in the editor.",
      [
        {
          label: "File name",
          id: "modalInput",
          value: "untitled.txt",
          placeholder: "example.html",
        },
      ],
      async () => {
        const name = $("modalInput").value.trim();
        const { file } = await api("/api/files", {
          method: "POST",
          body: JSON.stringify({ name, parentFolderId, content: "" }),
        });
        await refreshData();
        await openFile(file.id);
        toast("File created.");
      },
    );
  }

  async function createFolder(parentFolderId = null) {
    showModal(
      "Create a folder",
      "Keep related files organized in your workspace.",
      [{ label: "Folder name", id: "modalInput", value: "New Folder" }],
      async () => {
        await api("/api/folders", {
          method: "POST",
          body: JSON.stringify({
            name: $("modalInput").value.trim(),
            parentFolderId,
          }),
        });
        await refreshData();
        toast("Folder created.");
      },
    );
  }

  async function renameItem(type, item) {
    showModal(
      "Rename " + type,
      "Choose a new name. The existing file contents and history will be kept.",
      [{ label: "New name", id: "modalInput", value: item.name }],
      async () => {
        const name = $("modalInput").value.trim();
        if (type === "file") {
          await api(`/api/files/${item.id}`, {
            method: "PUT",
            body: JSON.stringify({ name }),
          });
          if (state.currentFile?.id === item.id) {
            state.currentFile.name = name;
            $("editorFileName").textContent = name;
            $("tabFileName").textContent = name;
            $("languageLabel").textContent = languageLabel(name);
            state.editor.setOption("mode", modeFor(name));
          }
        } else
          await api(`/api/folders/${item.id}`, {
            method: "PATCH",
            body: JSON.stringify({ name }),
          });
        await refreshData();
        toast("Renamed successfully.");
      },
    );
  }

  async function moveToTrash(type, item) {
    showModal(
      "Move to recycle bin?",
      `"${item.name}" will be moved to the recycle bin. You can restore it later.`,
      [],
      async () => {
        await api(
          `/api/${type === "file" ? "files" : "folders"}/${item.id}/trash`,
          { method: "POST", body: "{}" },
        );
        if (state.currentFile?.id === item.id) {
          state.currentFile = null;
          $("editorView").classList.add("hidden");
          $("welcomeView").classList.remove("hidden");
        }
        await refreshAll();
        toast("Moved to recycle bin.");
      },
    );
  }

  $("newFileButton").addEventListener("click", () => createFile());
  $("newFolderButton").addEventListener("click", () => createFolder());
  $("welcomeNewFile").addEventListener("click", () => createFile());
  $("welcomeNewFolder").addEventListener("click", () => createFolder());
  $("listNewFile").addEventListener("click", () => createFile());
  $("listNewFolder").addEventListener("click", () => createFolder());

  async function showHistory(fileId = state.currentFile?.id) {
    if (!fileId) return;
    try {
      const { versions } = await api(`/api/files/${fileId}/versions`);
      const card = $("modalCard");
      card.innerHTML = `<h2>Version history</h2><p>Saved snapshots and commit messages for this file.</p><div id="historyList"></div><div class="modal-actions"><button class="secondary-button" id="modalCancel">Close</button></div>`;
      const list = $("historyList");
      if (!versions.length)
        list.innerHTML = '<div class="list-empty">No saved versions yet.</div>';
      versions.forEach((version, index) => {
        const item = document.createElement("div");
        item.className = "history-item";
        item.innerHTML = `<strong>${escapeHtml(version.message || "Saved version")}</strong><span>${formatDate(version.createdAt)} · ${formatSize(version.sizeBytes)}</span><button class="secondary-button" data-version="${version.id}">Preview / restore</button>`;
        item
          .querySelector("button")
          .addEventListener("click", () => previewVersion(fileId, version.id));
        list.appendChild(item);
      });
      $("modalBackdrop").classList.remove("hidden");
      $("modalCancel").onclick = closeModal;
    } catch (e) {
      toast(e.message, "error");
    }
  }

  async function previewVersion(fileId, versionId) {
    try {
      const { version } = await api(
        `/api/files/${fileId}/versions/${versionId}`,
      );
      showModal(
        "Restore this version?",
        `Preview: ${version.fileName} · ${formatDate(version.createdAt)}. Restoring will first preserve the current content as a safety snapshot.`,
        [],
        async () => {
          const result = await api(
            `/api/files/${fileId}/versions/${versionId}/restore`,
            { method: "POST", body: "{}" },
          );
          closeModal();
          await openFile(fileId);
          toast("Previous version restored.");
        },
      );
      const preview = document.createElement("pre");
      preview.className = "version-preview";
      preview.textContent =
        version.content.slice(0, 1200) +
        (version.content.length > 1200 ? "\n… preview shortened" : "");
      $("modalCard").insertBefore(
        preview,
        $("modalCard").querySelector(".modal-actions"),
      );
    } catch (e) {
      toast(e.message, "error");
    }
  }

  async function refreshData(render = true) {
    const data = await api("/api/files");
    state.files = data.files;
    state.folders = data.folders;
    if (render) renderTree();
    const stats = await api("/api/stats");
    $("storageFileCount").textContent = `${stats.fileCount} files`;
    $("trashBadge").textContent = stats.trashCount;
  }

  async function refreshAll() {
    await refreshData();
    await renderList("files");
  }

  async function refreshTrash() {
    const data = await api("/api/trash");
    state.trashFiles = data.files;
    state.trashFolders = data.folders;
    $("trashBadge").textContent = data.files.length + data.folders.length;
  }

  async function renderList(view) {
    state.currentView = view;
    $("welcomeView").classList.add("hidden");
    $("editorView").classList.add("hidden");
    $("listView").classList.remove("hidden");
    const config = {
      files: [
        "YOUR WORKSPACE",
        "All files",
        "Everything you keep in one place.",
      ],
      recent: [
        "PICK UP WHERE YOU LEFT OFF",
        "Recent files",
        "Files you opened on this device recently.",
      ],
      favorites: ["QUICK ACCESS", "Favorites", "Your starred files."],
      trash: [
        "RECOVERY",
        "Recycle bin",
        "Restore deleted items or permanently remove them.",
      ],
      activity: [
        "WORKSPACE RECORD",
        "Activity history",
        "A timeline of changes made in your workspace.",
      ],
      about: [
        "ABOUT",
        "A quieter place to work.",
        "A private home for your code, notes and ideas.",
      ],
    }[view];
    $("listEyebrow").textContent = config[0];
    $("listTitle").textContent = config[1];
    $("listDescription").textContent = config[2];
    $("listNewFile").classList.toggle(
      "hidden",
      view === "trash" || view === "activity" || view === "about",
    );
    $("listNewFolder").classList.toggle(
      "hidden",
      view === "trash" || view === "activity" || view === "about",
    );
    document
      .querySelectorAll(".nav-item[data-view]")
      .forEach((n) => n.classList.toggle("active", n.dataset.view === view));
    const content = $("listContent");
    content.innerHTML = "";
    if (view === "trash") {
      await refreshTrash();
      const all = [
        ...state.trashFolders.map((x) => ({ ...x, type: "folder" })),
        ...state.trashFiles.map((x) => ({ ...x, type: "file" })),
      ];
      all.sort((a, b) => new Date(b.deletedAt) - new Date(a.deletedAt));
      if (!all.length)
        return (content.innerHTML =
          '<div class="list-empty">Your recycle bin is empty.</div>');
      const header = document.createElement("div");
      header.className = "list-row";
      header.innerHTML = `<strong style="flex:1">Deleted items</strong><button class="secondary-button" id="emptyTrash">Empty recycle bin</button>`;
      content.appendChild(header);
      header.querySelector("button").onclick = () =>
        showModal(
          "Empty recycle bin?",
          "This permanently deletes all items currently in the recycle bin. This cannot be undone.",
          [],
          async () => {
            await api("/api/trash", { method: "DELETE" });
            await refreshAll();
            await renderList("trash");
            toast("Recycle bin emptied.");
          },
          true,
        );
      all.forEach((item) => {
        const row = document.createElement("div");
        row.className = "list-row";
        row.innerHTML = `<div class="list-file-icon">${item.type === "folder" ? "▰" : iconFor(item.name)}</div><div class="list-row-main"><strong>${escapeHtml(item.name)}</strong><span>${item.type} · Deleted ${formatDate(item.deletedAt)}</span></div><div class="list-row-meta">${formatSize(item.sizeBytes || 0)}</div><button class="secondary-button" data-restore>Restore</button><button class="icon-button" data-delete title="Permanently delete">×</button>`;
        row.querySelector("[data-restore]").onclick = async () => {
          await api(`/api/trash/${item.type}/${item.id}/restore`, {
            method: "POST",
            body: "{}",
          });
          await refreshAll();
          await renderList("trash");
          toast("Item restored.");
        };
        row.querySelector("[data-delete]").onclick = () =>
          showModal(
            "Permanently delete?",
            `"${item.name}" and its saved data will be permanently deleted. This cannot be undone.`,
            [],
            async () => {
              await api(`/api/trash/${item.type}/${item.id}`, {
                method: "DELETE",
              });
              await renderList("trash");
              await refreshData();
              toast("Permanently deleted.");
            },
            true,
          );
        content.appendChild(row);
      });
    } else if (view === "activity") {
      const { activity } = await api("/api/activity");
      if (!activity.length)
        return (content.innerHTML =
          '<div class="list-empty">No activity yet. Your file history will appear here.</div>');
      activity.forEach((a) => {
        const row = document.createElement("div");
        row.className = "activity-item";
        row.innerHTML = `<strong>${escapeHtml(a.action)} · ${escapeHtml(a.targetName || "Workspace")}</strong><span>${formatDate(a.createdAt)}${a.details ? " · " + escapeHtml(a.details) : ""}</span>`;
        content.appendChild(row);
      });
    } else if (view === "about") {
      content.innerHTML = `<div class="list-empty"><h2 style="color:var(--text)">Online Code Editor</h2><p>A simple, private workspace for writing and keeping code and text files across your devices.</p><p>Built by <a href="https://sanchitbuilds-com.onrender.com/" target="_blank" rel="noopener">SanchitBuilds.com</a></p><p>Files are stored in your MongoDB Atlas database. This app does not execute code.</p><p>All rights reserved by <a href="https://sanchitbuilds-com.onrender.com/" target="_blank" rel="noopener">SanchitBuilds.com</a>.</p></div>`;
    } else {
      let items = state.files;
      if (view === "recent")
        items = state.recentIds
          .map((id) => state.files.find((f) => f.id === id))
          .filter(Boolean);
      if (view === "favorites")
        items = state.files.filter((f) => state.favorites.has(f.id));
      if (!items.length && !state.folders.length)
        return (content.innerHTML =
          '<div class="list-empty">Nothing here yet. Create a file to get started.</div>');
      const folders = view === "files" ? state.folders : [];
      folders.forEach((folder) =>
        content.appendChild(makeListRow(folder, "folder")),
      );
      items.forEach((file) => content.appendChild(makeListRow(file, "file")));
    }
  }

  function makeListRow(item, type) {
    const row = document.createElement("div");
    row.className = "list-row";
    row.innerHTML = `<div class="list-file-icon">${type === "folder" ? "▰" : iconFor(item.name)}</div><div class="list-row-main"><strong>${escapeHtml(item.name)}</strong><span>${type === "folder" ? "Folder" : languageLabel(item.name) + " · Modified " + formatDate(item.updatedAt)}</span></div><div class="list-row-meta">${type === "file" ? formatSize(item.sizeBytes) : ""}</div><button class="icon-button" title="More options">•••</button>`;
    row.addEventListener("click", (e) => {
      if (e.target.closest("button")) return;
      type === "file"
        ? openFile(item.id)
        : (state.expandedFolders.add(item.id),
          renderTree(),
          toast("Folder expanded in explorer."));
    });
    row.querySelector("button").addEventListener("click", (e) => {
      e.stopPropagation();
      showContextMenu(e.currentTarget, { type, item });
    });
    return row;
  }

  document
    .querySelectorAll(".nav-item[data-view]")
    .forEach((button) =>
      button.addEventListener("click", () => renderList(button.dataset.view)),
    );

  // Sidebar collapse button (desktop)
  $("sidebarCollapse").addEventListener("click", () =>
    $("sidebar").classList.toggle("collapsed"),
  );

  // Mobile Sidebar Navigation
  function initSidebarNavigation() {
    const sidebar = $("sidebar");
    const menuButton = $("mobileMenuButton");

    if (!sidebar || !menuButton) {
      console.warn("Sidebar or mobile menu button not found.");
      return;
    }

    // Open or close sidebar using hamburger button
    menuButton.addEventListener("click", (e) => {
      e.stopPropagation();
      sidebar.classList.toggle("mobile-open");
    });

    // Close sidebar when clicking anywhere outside it
    document.addEventListener("click", (e) => {
      const isMobile = window.matchMedia("(max-width: 800px)").matches;

      if (!isMobile) return;
      if (!sidebar.classList.contains("mobile-open")) return;

      // Do not close when clicking inside sidebar or menu button
      if (sidebar.contains(e.target) || menuButton.contains(e.target)) {
        return;
      }

      sidebar.classList.remove("mobile-open");
    });

    // Automatically close mobile sidebar when scrolling outside it
    document.addEventListener(
      "scroll",
      (e) => {
        const isMobile = window.matchMedia("(max-width: 800px)").matches;

        if (!isMobile) return;

        // Ignore scrolling inside the sidebar
        if (e.target.closest && e.target.closest("#sidebar")) {
          return;
        }

        // Close sidebar when main page scrolls
        sidebar.classList.remove("mobile-open");
      },
      {
        capture: true,
        passive: true,
      },
    );

    // Close sidebar using Escape key
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        sidebar.classList.remove("mobile-open");
      }
    });
  }

  checkSession();
  initSidebarNavigation();
})();
