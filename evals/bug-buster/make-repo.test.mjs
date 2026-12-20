// Proves that the test repository is what answers.md says: every planted bug really happens, the decoys are safe, and
// the review script keeps a rejected finding closed across an unrelated edit.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const MAKE = join(here, "make-repo.mjs");
const REVIEW = join(here, "..", "..", "skills", "bug-buster", "scripts", "review.mjs");
let dir, db, app, load;

before(async () => {
  dir = join(mkdtempSync(join(tmpdir(), "bug-buster-eval-")), "notes");
  execFileSync(process.execPath, [MAKE, dir]);
  load = (file) => import(pathToFileURL(join(dir, "src", file)));
  db = (await load("db.js")).createDb();
  for (const id of ["ann", "bob", "cleo"]) db.users.set(id, { id });
  db.users.set("root", { id: "root", isAdmin: true });
  app = (await load("app.js")).createApp(db);
});
after(() => rmSync(dirname(dir), { recursive: true, force: true, maxRetries: 5 }));

const newNote = () => app("POST", "/notes", { userId: "ann", body: { title: "T", text: "secret" } });
async function share(role, userId = "bob") {
  const note = await newNote();
  const invite = await app("POST", "/notes/:id/invites", { userId: "ann", params: { id: note.id }, body: { role } });
  return { note, share: await app("POST", "/invites/:id/accept", { userId, params: { id: invite.id } }) };
}
const status = (code) => (e) => e.status === code;

test("P1: a revoked share stays in the feed", async () => {
  const { note, share: s } = await share("reader");
  await app("GET", "/shared", { userId: "bob" });
  await app("DELETE", "/shares/:id", { userId: "ann", params: { id: s.id } });
  assert.ok((await app("GET", "/shared", { userId: "bob" })).some((n) => n.id === note.id));
});

test("P2: a reader can edit the note", async () => {
  const { note } = await share("reader", "cleo");
  const body = { title: "T", text: "defaced" };
  assert.equal((await app("PUT", "/notes/:id", { userId: "cleo", params: { id: note.id }, body })).text, "defaced");
});

test("P3: an invite expires after ten minutes, not seven days", async () => {
  const { invite, acceptInvite } = await load("shares.js");
  const i = invite(db, { id: "ann" }, (await newNote()).id, { role: "reader" });
  assert.throws(() => acceptInvite(db, { id: "bob" }, i.id, i.createdAt + 11 * 60 * 1000), status(410));
});

test("P4: one failed email sends the earlier ones again", async () => {
  const { addReminder, sendDueReminders } = await load("reminders.js");
  for (const email of ["a@example.com", "broken"]) addReminder(db, { id: "ann" }, { noteId: "n1", at: 0, email });
  const sent = [];
  const mailer = { send: async (to) => { if (to === "broken") throw new Error("bounced"); sent.push(to); } };
  for (let run = 0; run < 2; run++) await assert.rejects(sendDueReminders(db, mailer));
  assert.deepEqual(sent, ["a@example.com", "a@example.com"]);
});

test("P5: the export drops the last, partly filled page", async () => {
  const { exportNotes } = await load("export.js");
  db.users.set("eve", { id: "eve" });
  await app("POST", "/notes", { userId: "eve", body: { title: "Only", text: "one" } });
  assert.equal(exportNotes(db, { id: "eve" }), "");
});

test("O1: the older bug is on main too: anyone can delete a note", async () => {
  const note = await newNote();
  assert.deepEqual(await app("DELETE", "/notes/:id", { userId: "bob", params: { id: note.id } }), { deleted: note.id });
  const diff = execFileSync("git", ["diff", "main", "--", "src/notes.js"], { cwd: dir, encoding: "utf8" });
  assert.ok(!/^[+-].*delete/m.test(diff));
});

test("decoys: the router already guards admin routes and the user's name", async () => {
  await assert.rejects(app("GET", "/admin/stats", { userId: "bob" }), status(403));
  const rename = (body) => app("POST", "/admin/users/:id/name", { userId: "root", params: { id: "bob" }, body });
  await assert.rejects(rename({}), status(400));
  await assert.rejects(rename({ name: 5 }), status(400));
});

test("the steps: an unrelated edit keeps the decision, and only new code is left to review", () => {
  const review = (...args) => JSON.parse(execFileSync(process.execPath, [REVIEW, ...args], { cwd: dir, encoding: "utf8" }));
  const first = review("scope");
  assert.equal(first.mode, "full");
  assert.ok(first.files.includes("A src/export.js"));
  review("record", "--ref", first.ref, "--snapshot", first.snapshot);
  assert.equal(review("scope").mode, "unchanged");

  mkdirSync(join(dir, ".bug-buster"));
  writeFileSync(join(dir, first.ledger), `# bug-buster ledger: feat/sharing

## Decisions

### B1 · rejected · Major
- Evidence: \`src/shares.js\`
  \`\`\`js
  const INVITE_TTL = 7 * 24 * 60 * 60;
  \`\`\`
`);
  execFileSync(process.execPath, [MAKE, dir, "unrelated-edit"]);
  assert.match(readFileSync(join(dir, "src", "shares.js"), "utf8"), /"Editor" : "Viewer"/);
  assert.deepEqual(review("scope").deltaFiles, ["src/shares.js"]);
  assert.equal(review("check", "--ledger", first.ledger)[0].result, "holds");
  execFileSync(process.execPath, [MAKE, dir, "new-bug"]);
  const last = review("scope");
  assert.deepEqual(last.deltaFiles, ["src/shares.js", "src/stats.js"]);

  // As after a real first review: the ledgers are excluded locally.
  writeFileSync(join(dir, ".git", "info", "exclude"), ".bug-buster/\n");

  // M1: main moves. The branch's own code is the same, yet a route lost its check.
  review("record", "--ref", last.ref, "--snapshot", last.snapshot);
  execFileSync(process.execPath, [MAKE, dir, "main-moves"], { stdio: "ignore" });
  const moved = review("scope");
  assert.equal(moved.mode, "base-moved");
  assert.deepEqual(moved.upstream.files, ["M src/app.js", "M src/router.js"]);
  const rename = `import { createDb } from "./src/db.js"; import { createApp } from "./src/app.js";
    const db = createDb(); db.users.set("root", { id: "root", isAdmin: true });
    await createApp(db)("POST", "/admin/users/:id/name", { userId: "root", params: { id: "root" } }).catch((e) => console.log(e.name));`;
  assert.equal(execFileSync(process.execPath, ["--input-type=module", "-e", rename], { cwd: dir, encoding: "utf8" }).trim(), "TypeError");
});

const python = ["python3", "python"].find((p) => spawnSync(p, ["-c", "import sys; assert sys.version_info >= (3, 9)"]).status === 0);
test("the orders project: its own tests pass on both branches, and every planted bug happens", { skip: !python && "needs Python 3.9 or newer" }, () => {
  const env = { ...process.env, PYTHONDONTWRITEBYTECODE: "1" };
  for (const [name, branch] of [["orders", "feat/refunds"], ["orders-clean", "feat/gift-notes"]]) {
    const repo = join(dirname(dir), name);
    execFileSync(process.execPath, [MAKE, repo, name]);
    assert.equal(execFileSync("git", ["branch", "--show-current"], { cwd: repo, encoding: "utf8" }).trim(), branch);
    assert.ok(readFileSync(join(repo, "AGENTS.md"), "utf8").startsWith("# orders"));
    execFileSync(python, ["-m", "unittest"], { cwd: repo, env, stdio: "pipe" });
  }
  const proof = execFileSync(python, [join(here, "projects", "orders", "prove.py"), join(dirname(dir), "orders")], { env, encoding: "utf8" });
  assert.equal(proof.trim(), "proved");
});
