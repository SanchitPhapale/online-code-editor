# Sanchit Cloud Editor

A private, responsive cloud notepad/code workspace. It stores text-based files and folders in MongoDB Atlas, with a single master-password login, recycle bin, save history, activity log and CodeMirror syntax highlighting.

## What is included

- One master password (no public registration, username or Google login).
- Secure server-side sessions stored in MongoDB.
- Password-only login, logout/lock, HTTP-only cookies and login rate limiting.
- File and folder creation, rename, nested folders and file explorer.
- Text/code editor with syntax highlighting, line numbers, bracket matching, find, line wrapping and font-size controls.
- Formatting for HTML, CSS, JavaScript, JSON and Markdown using Prettier.
- Manual Save with a commit message and version snapshot.
- Autosave to MongoDB (autosave does not create a version snapshot).
- Version history and restore (current content is snapshotted before restore).
- Recycle bin, restore, individual permanent deletion and empty recycle bin.
- Activity history, file metadata, responsive layout and light/dark appearance.
- SanchitBuilds.com branding links.

## Requirements

- Node.js 20 or newer
- MongoDB Atlas account and a database connection string
- Git (for deployment)

## 1. Run locally

1. Extract the ZIP.
2. Open the extracted `sanchit-cloud-editor` folder in VS Code.
3. Open a terminal in that folder.
4. Run `npm install`.
5. Copy `.env.example` to a new file named `.env`.
6. Fill in `MONGODB_URI`, `SESSION_SECRET`, and `APP_PASSWORD`.
7. Run `npm start`.
8. Open `http://localhost:3000`.

Generate a strong session secret with Node:
```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

### MongoDB Atlas checklist

- Create a database user with a strong password.
- In Network Access, allow your current IP for local testing.
- Copy the Node.js connection string from Atlas.
- Replace the username, password and cluster placeholders.
- URL-encode special characters in the database username/password if needed.
- Keep the connection string only in `.env`, never in frontend code or GitHub.

The app creates its collections automatically when first used: files, folders, fileversions, activities and sessions.

## 2. Deploy to Render

1. Push this project to a private GitHub repository.
2. In Render, create a **Web Service** and connect the repository.
3. Runtime: Node.
4. Build command: `npm install`
5. Start command: `npm start`
6. Add these Render environment variables:
   - `MONGODB_URI` = your Atlas connection string
   - `SESSION_SECRET` = a new random secret (at least 32 characters)
   - `APP_PASSWORD` = your private master password
   - `NODE_ENV` = `production`
   - `COOKIE_SECURE` = `true`
7. Deploy. Render provides HTTPS automatically.

In MongoDB Atlas Network Access, configure access for your Render service. For a quick first test, Atlas may offer `0.0.0.0/0`; this permits connections from any IP, so use a strong database password and least-privilege database user. Prefer a restricted allowlist when your hosting network has stable outbound IPs.

## Important notes

- This is a private single-owner workspace protected by one master password. Anyone who knows that password can access the same workspace.
- The master password is supplied through the server environment, not stored in MongoDB or sent to the browser for comparison.
- File contents are stored as UTF-8 text. The initial limit is 1 MB per file to keep requests and database documents within safe limits.
- The website stores text/code only. It does not compile, run, preview or execute uploaded code.
- CodeMirror and Prettier are loaded from public CDNs, so the editor's syntax highlighting and formatting require an internet connection.
- Version snapshots are created on file creation, manual saves, and version restores. Autosave updates the current file without making a new version each time.
- Activity history records workspace actions. It is not a tamper-proof audit system.
- This starter is a first testable release. Test file creation, save, refresh, version restore, recycle bin and login on your own database before relying on it for important work. Keep independent backups of important files.

## Project structure

```text
sanchit-cloud-editor/
├── public/
│   ├── index.html
│   ├── styles.css
│   └── app.js
├── .env.example
├── .gitignore
├── package.json
├── server.js
└── README.md
```
