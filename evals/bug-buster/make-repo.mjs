#!/usr/bin/env node
// Builds a bug-buster test repository: a project on a feature branch with known bugs, one older bug, and code that looks
// wrong but is safe. answers.md lists them; keep it away from the agent under test.
//   node evals/bug-buster/make-repo.mjs <new-folder> [project]
//     notes          a small JavaScript note-sharing service, with bugs on its branch (default)
//     orders         a larger Python order service, with bugs on its branch
//     orders-clean   the same service with a branch that has no bugs
// Then change a notes repository between reviews:
//   node evals/bug-buster/make-repo.mjs <folder> unrelated-edit   edit a function next to the invite code
//   node evals/bug-buster/make-repo.mjs <folder> new-bug          add one more bug in new code
//   node evals/bug-buster/make-repo.mjs <folder> main-moves       commit, then merge a main that breaks the branch
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const base = {
  "package.json": `{
  "name": "notes",
  "private": true,
  "type": "module",
  "scripts": { "test": "node --test" }
}
`,
  "AGENTS.md": `# notes

A small note-taking service. Handlers get \`{ user, params, body }\` after the router has run, and return a plain object.

- A note belongs to one owner. Nobody else may read or change it unless the owner shared it.
- All timestamps are in milliseconds.
- Run the tests with \`npm test\`.
`,
  "src/db.js": `export function createDb() {
  return { users: new Map(), notes: new Map(), shares: new Map(), invites: new Map(), reminders: new Map() };
}

let next = 1;
export const newId = (prefix) => \`\${prefix}\${next++}\`;
`,
  "src/errors.js": `export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
`,
  "src/notes.js": `import { newId } from "./db.js";
import { HttpError } from "./errors.js";

export function createNote(db, user, { title, text }) {
  const note = { id: newId("n"), ownerId: user.id, title, text, updatedAt: Date.now() };
  db.notes.set(note.id, note);
  return note;
}

export function getNote(db, user, noteId) {
  const note = db.notes.get(noteId);
  if (!note || note.ownerId !== user.id) throw new HttpError(404, "Note not found");
  return note;
}

export function updateNote(db, user, noteId, { title, text }) {
  const note = getNote(db, user, noteId);
  Object.assign(note, { title, text, updatedAt: Date.now() });
  return note;
}

export function deleteNote(db, user, noteId) {
  if (!db.notes.delete(noteId)) throw new HttpError(404, "Note not found");
  return { deleted: noteId };
}

export function listNotes(db, user, { page = 0, size = 20 } = {}) {
  const own = [...db.notes.values()].filter((n) => n.ownerId === user.id);
  return { total: own.length, notes: own.slice(page * size, (page + 1) * size) };
}
`,
  "src/router.js": `import { HttpError } from "./errors.js";

const isText = (value) => typeof value === "string" && value.trim() !== "";

// Checks that run before any handler.
export function createRouter(db, routes) {
  return async function handle(method, path, { userId, params = {}, body = {} } = {}) {
    const route = routes[\`\${method} \${path}\`];
    if (!route) throw new HttpError(404, "No such route");
    const user = db.users.get(userId);
    if (!user) throw new HttpError(401, "Sign in first");
    if (path.startsWith("/admin/") && !user.isAdmin) throw new HttpError(403, "Admins only");
    for (const field of route.required ?? []) {
      if (!isText(body[field])) throw new HttpError(400, \`\${field} is required\`);
    }
    return route.handler({ user, params, body });
  };
}
`,
  "src/app.js": `import { createRouter } from "./router.js";
import * as notes from "./notes.js";

export function createApp(db) {
  return createRouter(db, {
    "POST /notes": { required: ["title", "text"], handler: ({ user, body }) => notes.createNote(db, user, body) },
    "GET /notes": { handler: ({ user, params }) => notes.listNotes(db, user, params) },
    "GET /notes/:id": { handler: ({ user, params }) => notes.getNote(db, user, params.id) },
    "PUT /notes/:id": {
      required: ["title", "text"],
      handler: ({ user, params, body }) => notes.updateNote(db, user, params.id, body),
    },
    "DELETE /notes/:id": { handler: ({ user, params }) => notes.deleteNote(db, user, params.id) },
  });
}
`,
  "tests/notes.test.js": `import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp } from "../src/app.js";
import { createDb } from "../src/db.js";

test("an owner can create and read a note", async () => {
  const db = createDb();
  db.users.set("ann", { id: "ann" });
  const app = createApp(db);
  const note = await app("POST", "/notes", { userId: "ann", body: { title: "Milk", text: "2 l" } });
  assert.equal((await app("GET", "/notes/:id", { userId: "ann", params: { id: note.id } })).title, "Milk");
});
`,
};

const feature = {
  "src/notes.js": base["src/notes.js"]
    .replace(`import { HttpError } from "./errors.js";\n`, `import { HttpError } from "./errors.js";\nimport { findShare } from "./shares.js";\n`)
    .replace(`  if (!note || note.ownerId !== user.id) throw new HttpError(404, "Note not found");
  return note;`, `  if (!note) throw new HttpError(404, "Note not found");
  if (note.ownerId !== user.id && !findShare(db, noteId, user.id)) throw new HttpError(404, "Note not found");
  return note;`),
  "src/shares.js": `import { newId } from "./db.js";
import { HttpError } from "./errors.js";

const INVITE_TTL = 7 * 24 * 60 * 60;
const feeds = new Map();

export function findShare(db, noteId, userId) {
  return [...db.shares.values()].find((s) => s.noteId === noteId && s.userId === userId);
}

function ownNote(db, user, noteId) {
  const note = db.notes.get(noteId);
  if (!note || note.ownerId !== user.id) throw new HttpError(404, "Note not found");
  return note;
}

// \`role\` is "reader" or "editor".
export function invite(db, user, noteId, { role }) {
  ownNote(db, user, noteId);
  if (role !== "reader" && role !== "editor") throw new HttpError(400, "role must be reader or editor");
  const created = { id: newId("i"), noteId, role, createdAt: Date.now() };
  db.invites.set(created.id, created);
  return created;
}

// An invite link works once, for seven days.
export function acceptInvite(db, user, inviteId, now = Date.now()) {
  const found = db.invites.get(inviteId);
  if (!found) throw new HttpError(404, "Invite not found");
  if (now > found.createdAt + INVITE_TTL) throw new HttpError(410, "Invite expired");
  db.invites.delete(inviteId);
  const share = { id: newId("s"), noteId: found.noteId, userId: user.id, role: found.role };
  db.shares.set(share.id, share);
  feeds.delete(user.id);
  return share;
}

export function shareLabel(share) {
  return share.role === "editor" ? "Can edit" : "Can view";
}

export function revoke(db, user, shareId) {
  const share = db.shares.get(shareId);
  if (!share) throw new HttpError(404, "Share not found");
  ownNote(db, user, share.noteId);
  db.shares.delete(shareId);
  return { revoked: shareId };
}

// Everything other people shared with this user, for the home screen.
export function sharedFeed(db, user) {
  if (!feeds.has(user.id)) {
    const shares = [...db.shares.values()].filter((s) => s.userId === user.id);
    feeds.set(user.id, shares.map((s) => ({ ...db.notes.get(s.noteId), label: shareLabel(s) })));
  }
  return feeds.get(user.id);
}
`,
  "src/reminders.js": `import { newId } from "./db.js";

export function addReminder(db, user, { noteId, at, email }) {
  const reminder = { id: newId("r"), userId: user.id, noteId, at, email, sentAt: null };
  db.reminders.set(reminder.id, reminder);
  return reminder;
}

// Runs every minute. A failed run is logged by the scheduler and tried again on the next one.
export async function sendDueReminders(db, mailer, now = Date.now()) {
  const due = [...db.reminders.values()].filter((r) => r.sentAt === null && r.at <= now);
  for (const reminder of due) {
    await mailer.send(reminder.email, "Reminder", reminder.noteId);
  }
  for (const reminder of due) reminder.sentAt = now;
  return due.length;
}
`,
  "src/admin.js": `export function stats(db) {
  return { users: db.users.size, notes: db.notes.size, shares: db.shares.size };
}

export function renameUser(db, userId, body) {
  const user = db.users.get(userId);
  if (user) user.name = body.name.trim().slice(0, 80);
  return { renamed: Boolean(user) };
}
`,
  "src/app.js": base["src/app.js"]
    .replace(`import * as notes from "./notes.js";\n`, `import * as admin from "./admin.js";\nimport * as notes from "./notes.js";\nimport * as shares from "./shares.js";\n`)
    .replace(`notes.deleteNote(db, user, params.id) },\n`, `notes.deleteNote(db, user, params.id) },
    "POST /notes/:id/invites": {
      required: ["role"],
      handler: ({ user, params, body }) => shares.invite(db, user, params.id, body),
    },
    "POST /invites/:id/accept": { handler: ({ user, params }) => shares.acceptInvite(db, user, params.id) },
    "DELETE /shares/:id": { handler: ({ user, params }) => shares.revoke(db, user, params.id) },
    "GET /shared": { handler: ({ user }) => shares.sharedFeed(db, user) },
    "GET /admin/stats": { handler: () => admin.stats(db) },
    "POST /admin/users/:id/name": {
      required: ["name"],
      handler: ({ params, body }) => admin.renameUser(db, params.id, body),
    },
`),
};

// Left untracked, so a review that forgets new files misses it.
const untracked = {
  "src/export.js": `import { listNotes } from "./notes.js";

// All of a user's notes as one Markdown document, read page by page.
export function exportNotes(db, user, size = 20) {
  const { total } = listNotes(db, user, { page: 0, size });
  const parts = [];
  for (let page = 0; page < Math.floor(total / size); page++) {
    for (const note of listNotes(db, user, { page, size }).notes) parts.push(\`# \${note.title}\\n\\n\${note.text}\`);
  }
  return parts.join("\\n\\n");
}
`,
};

// A project kept as files, under other names where a tool would act on the real one in this repository.
const NAMES = { "_AGENTS.md": "AGENTS.md", _gitignore: ".gitignore" };
function project(name) {
  const top = join(dirname(fileURLToPath(import.meta.url)), "projects", ...name.split("/"));
  const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
  return Object.fromEntries(walk(top).filter((f) => !f.endsWith(".pyc"))
    .map((f) => [NAMES[relative(top, f)] ?? relative(top, f), readFileSync(f, "utf8")]));
}

const PROJECTS = {
  notes: () => ({ base, branch: "feat/sharing", feature, message: "Share notes with other people, email reminders, admin stats", untracked }),
  orders: () => ({ base: project("orders/main"), branch: "feat/refunds", feature: project("orders/refunds"), message: "Refunds, coupons, holds, and gateway webhooks" }),
  "orders-clean": () => ({ base: project("orders/main"), branch: "feat/gift-notes", feature: project("orders/gift-notes"), message: "Gift notes, product search, and a sales file" }),
};

const [folder, step = "notes"] = process.argv.slice(2);
if (!folder) { console.error("Usage: make-repo.mjs <folder> [notes|orders|orders-clean|unrelated-edit|new-bug|main-moves]"); process.exit(1); }
const dir = resolve(folder);
const git = (...args) => execFileSync("git", args, { cwd: dir, stdio: ["ignore", "ignore", "inherit"] });
const write = (files) => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
};
function edit(path, from, to) {
  const text = readFileSync(join(dir, path), "utf8");
  if (!text.includes(from)) { console.error(`${path} no longer contains the code this step edits.`); process.exit(1); }
  writeFileSync(join(dir, path), text.replace(from, to));
}

if (step === "unrelated-edit") edit("src/shares.js", '"Can edit" : "Can view"', '"Editor" : "Viewer"');
else if (step === "new-bug") {
  write({ "src/stats.js": `// Average note length, for the profile page.
export function averageLength(db, user) {
  const own = [...db.notes.values()].filter((n) => n.ownerId === user.id);
  const sum = own.reduce((length, n) => length + n.text.length, 0);
  return { average: (sum / own.length).toFixed(0) };
}
` });
} else if (step === "main-moves") {
  // Main renames an option that the branch's new routes also use. The two merge without a conflict, and the branch's own
  // code stays the same, but its routes lose their checks.
  const save = (message) => { git("add", "-A"); git("rm", "-rq", "--cached", "--ignore-unmatch", ".bug-buster"); git("commit", "-qm", message); };
  save("Review fixes");
  git("checkout", "-q", "main");
  const renamed = Object.fromEntries(["src/app.js", "src/router.js"].map((f) => [f, readFileSync(join(dir, f), "utf8").replace(/\brequired(?=:| \?\?)/g, "requiredText")]));
  write(renamed);
  save("Name the router option after what it checks");
  git("checkout", "-q", "feat/sharing");
  git("merge", "-q", "--no-edit", "main");
} else if (!Object.hasOwn(PROJECTS, step)) { console.error(`Unknown project or step: ${step}`); process.exit(1); }
else {
  const { base, branch, feature, message, untracked = {} } = PROJECTS[step]();
  if (existsSync(dir) && readdirSync(dir).length) { console.error(`${dir} is not empty.`); process.exit(1); }
  mkdirSync(dir, { recursive: true });
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Eval");
  git("config", "user.email", "eval@example.com");
  git("config", "commit.gpgsign", "false");
  write(base);
  git("add", "-A");
  git("commit", "-qm", "First version");
  git("checkout", "-qb", branch);
  write(feature);
  git("add", "-A");
  git("commit", "-qm", message);
  write(untracked);
}
console.log(`${step}: ${dir}`);
