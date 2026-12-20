// Runs review.mjs against throwaway git repositories.
// Run from the repo root with `node --test`. Works on Windows, macOS, and Linux.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { locate, parseDecisions } from "./review.mjs";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "review.mjs");
const made = [];
after(() => made.forEach((d) => rmSync(d, { recursive: true, force: true, maxRetries: 5 })));

// No user or system git config, so the tests see the same git everywhere.
const env = { ...process.env, GIT_CONFIG_GLOBAL: join(tmpdir(), "bug-buster-no-config"), GIT_CONFIG_NOSYSTEM: "1" };
for (const k of ["GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE"]) delete env[k];

const BODY = "function a() {\n  return 1;\n}\n\n\n\n\n\nfunction b() {\n  return 2;\n}\n";

function repo() {
  const dir = mkdtempSync(join(tmpdir(), "bug-buster-test-"));
  made.push(dir);
  const git = (...args) => execFileSync("git", args, { cwd: dir, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const write = (path, text) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text); };
  const commit = (message) => { git("add", "-A"); git("commit", "-qm", message); return git("rev-parse", "HEAD"); };
  const run = (...args) => JSON.parse(execFileSync(process.execPath, [SCRIPT, ...args], { cwd: dir, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
  const reviewed = (...args) => { const s = run("scope", ...args); run("record", "--ref", s.ref, "--snapshot", s.snapshot); return s; };
  const fails = (pattern, ...args) => assert.throws(() => run(...args), (e) => e.status === 1 && pattern.test(e.stderr));
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.com");
  git("config", "core.autocrlf", "false");
  write("app.js", BODY);
  write("old.js", "old\n");
  commit("base");
  return { dir, git, write, commit, run, reviewed, fails };
}

function branchRepo() {
  const r = repo();
  r.git("checkout", "-qb", "feat/x");
  r.write("feature.js", "one\ntwo\nthree\n");
  r.commit("feature");
  return r;
}

test("branch scope covers commits, unstaged edits, and untracked files, and leaves the index alone", () => {
  const r = branchRepo();
  r.write(".gitignore", "secret.txt\n");
  r.write("secret.txt", "x\n");
  r.write("app.js", BODY.replace("return 1", "return 10"));
  r.write("dir/new file.js", "new\n");
  r.write(".bug-buster/feat-x.md", "# bug-buster ledger: feat/x\n");
  const before = r.git("status", "--porcelain");
  const s = r.run("scope");
  assert.deepEqual(s.files, ["A .gitignore", "M app.js", "A dir/new file.js", "A feature.js"]);
  assert.equal(s.mode, "full");
  assert.equal(s.reviewedBefore, false);
  assert.equal(s.uncommitted, true);
  assert.equal(s.ledger, ".bug-buster/feat-x.md");
  assert.equal(s.base, r.git("rev-parse", "main"));
  assert.equal(s.mainBranch, "main");
  assert.equal(r.git("status", "--porcelain"), before);
});

test("after a review, unchanged code is not reviewed again, even when it was uncommitted and is now committed", () => {
  const r = branchRepo();
  r.write("app.js", BODY.replace("return 1", "return 10"));
  r.reviewed();
  assert.equal(r.run("scope").mode, "unchanged");
  r.commit("commit what was reviewed");
  assert.equal(r.run("scope").mode, "unchanged");
  assert.equal(r.run("scope", "--full").mode, "full");
  assert.equal(r.run("scope", "--full").reviewedBefore, true);
});

test("the delta names only what changed since the last review", () => {
  const r = branchRepo();
  r.reviewed();
  r.write("extra.js", "extra\n");
  const s = r.run("scope");
  assert.equal(s.mode, "delta");
  assert.deepEqual(s.deltaFiles, ["extra.js"]);
  assert.equal(s.files.length, 2);
});

test("undoing a reviewed change is part of the delta", () => {
  const r = branchRepo();
  r.write("app.js", BODY.replace("return 1", "return 10"));
  r.reviewed();
  r.write("app.js", BODY);
  assert.deepEqual(r.run("scope").deltaFiles, ["app.js"]);
});

test("a rebase, or merging main, does not bring reviewed code back", () => {
  for (const command of [["rebase", "-q", "main"], ["merge", "-q", "--no-edit", "main"]]) {
    const r = branchRepo();
    r.write("app.js", BODY.replace("return 2", "return 20"));
    r.commit("edit b");
    r.reviewed();
    r.git("checkout", "-q", "main");
    r.write("app.js", `// header\n${BODY}`);
    r.write("main-only.js", "main\n");
    r.commit("main moves on");
    r.git("checkout", "-q", "feat/x");
    r.git(...command);
    const s = r.run("scope");
    assert.equal(s.mode, "base-moved", command[0]);
    assert.equal(s.deltaFiles, undefined);
    assert.ok(!s.files.some((f) => f.includes("main-only")));
    // What main changed is offered once, to check it against the reviewed code.
    assert.deepEqual(s.upstream.files, ["M app.js", "A main-only.js"]);
    r.reviewed();
    assert.equal(r.run("scope").mode, "unchanged");
  }
});

test("uncommitted, range, commit, and existing-code targets, limited by paths", () => {
  const r = branchRepo();
  const first = r.git("rev-parse", "HEAD");
  r.write("second.js", "2\n");
  r.commit("second");
  r.write("src/wip.js", "wip\n");
  assert.deepEqual(r.run("scope", "--uncommitted").files, ["A src/wip.js"]);
  const range = r.run("scope", "--range", `${first}..HEAD`);
  assert.deepEqual(range.files, ["A second.js"]);
  assert.equal(range.codeAt, r.git("rev-parse", "HEAD"));
  assert.deepEqual(r.run("scope", "--range", first).files, ["A feature.js"]);
  assert.deepEqual(r.run("scope", "--code", "--", "old.js", "src").files, ["A old.js", "A src/wip.js"]);
  assert.deepEqual(r.run("scope", "--", "src").files, ["A src/wip.js"]);
});

test("reviewing only uncommitted work does not mark the branch as reviewed", () => {
  const r = branchRepo();
  r.write("wip.js", "wip\n");
  r.reviewed("--uncommitted");
  assert.equal(r.run("scope", "--uncommitted").mode, "unchanged");
  assert.equal(r.run("scope").mode, "full");
  assert.equal(r.run("scope").reviewedBefore, false);
});

test("paths are relative to the current folder", () => {
  const r = branchRepo();
  r.write("src/wip.js", "wip\n");
  const out = execFileSync(process.execPath, [SCRIPT, "scope", "--", "wip.js"], { cwd: join(r.dir, "src"), env, encoding: "utf8" });
  assert.deepEqual(JSON.parse(out).files, ["A src/wip.js"]);
});

test("a ledger without a local snapshot falls back to the commit it names", () => {
  const r = branchRepo();
  const sha = r.git("rev-parse", "--short", "HEAD");
  r.write(".bug-buster/feat-x.md", `# bug-buster ledger: feat/x\n\n## Runs\n\n### Run 1 · 2026-12-11 · HEAD ${sha} (+ uncommitted)\n`);
  assert.equal(r.run("scope").mode, "unchanged");
  r.write("extra.js", "extra\n");
  assert.deepEqual(r.run("scope").deltaFiles, ["extra.js"]);
  r.write(".bug-buster/feat-x.md", "# bug-buster ledger: feat/x\n\n## Runs\n\n### Run 1 · 2026-12-11 · branch · HEAD deadbeef\n");
  const lost = r.run("scope");
  assert.equal(lost.mode, "full");
  assert.equal(lost.reviewedBefore, true);
});

test("the fork point follows whichever copy of main is newer, and main itself compares with its remote", () => {
  const r = repo();
  const remote = mkdtempSync(join(tmpdir(), "bug-buster-remote-"));
  made.push(remote);
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", remote], { env });
  r.git("remote", "add", "origin", remote);
  r.git("push", "-q", "origin", "main");
  r.write("local.js", "local\n");
  const ahead = r.commit("main is ahead of origin");
  assert.deepEqual(r.run("scope").files, ["A local.js"]);
  r.git("checkout", "-qb", "feat/y");
  r.write("y.js", "y\n");
  r.commit("y");
  assert.equal(r.run("scope").base, ahead);

  // A pull request that is not checked out is read at its own commit.
  const head = r.git("rev-parse", "HEAD");
  r.git("push", "-q", "origin", "HEAD:refs/pull/7/head");
  r.git("checkout", "-q", "main");
  r.git("push", "-q", "origin", "main");
  r.git("branch", "-qD", "feat/y");
  r.write("unrelated.js", "not part of the PR\n");
  const pr = r.run("scope", "--pr", "7", "--base", "main");
  assert.deepEqual(pr.files, ["A y.js"]);
  assert.equal(pr.codeAt, head);
  assert.equal(pr.ledger, ".bug-buster/pr-7.md");
  assert.equal(pr.uncommitted, false);
});

test("evidence survives edits elsewhere in the file and uncommitted work", () => {
  const r = branchRepo();
  const ledger = ".bug-buster/feat-x.md";
  const entry = (id, status, path, code) => `### ${id} · ${status} · Major\n- Where: \`${path}\`\n- Evidence: \`${path}\`\n  \`\`\`js\n  ${code}\n  \`\`\`\n- Reason: because\n\n`;
  r.write(ledger, "# bug-buster ledger: feat/x\n\n## Decisions\n\n"
    + entry("B1", "rejected", "app.js", "return 1;") + entry("B2", "accepted", "app.js", "}")
    + entry("B3", "open", "gone.js", "x") + "### B4 · rejected · Major\n- Depends on: `app.js`\n\n## Runs\n");
  const results = () => Object.fromEntries(r.run("check", "--ledger", ledger).map((d) => [d.id, d.result]));
  const expected = { B1: "holds", B2: "ambiguous", B3: "changed", B4: "no-evidence" };
  assert.deepEqual(results(), expected);
  r.write("app.js", BODY.replace("return 2", "return 20").replace("  return 1", "\t\treturn 1"));
  assert.deepEqual(results(), expected);
  r.write("app.js", BODY.replace("return 1", "return 3"));
  assert.equal(results().B1, "changed");
  assert.equal(r.run("check", "--ledger", ledger, "--at", "HEAD")[0].result, "holds");
});

test("evidence parsing handles several quotes, CRLF, and multi-line code", () => {
  const text = "### B1 · rejected · Major\r\n- Evidence: `a.js`\r\n  ```\r\n  one\r\n\r\n  two\r\n  ```\r\n- Evidence: `b.js`\r\n  ~~~\r\n  ## Runs\r\n  ~~~\r\n### B2 · open · Critical\r\n";
  const [b1, b2] = parseDecisions(text);
  assert.deepEqual(b1.evidence.map((e) => e.path), ["a.js", "b.js"]);
  assert.deepEqual(b1.evidence[1].code, ["  ## Runs"]);
  assert.equal(b2.status, "open");
  assert.deepEqual(locate(b1.evidence[0].code, "zero\none\n  two\n"), [2]);
  assert.deepEqual(locate(b1.evidence[0].code, "one\nthree\ntwo\n"), []);
});

test("ledgers tells new, merged, squash-merged, and deleted branches apart, and forget removes one", () => {
  const r = repo();
  const ledger = (branch) => r.write(`.bug-buster/${branch}.md`, `# bug-buster ledger: ${branch}\n`);
  r.write(".git/info/exclude", ".bug-buster/\n");
  for (const b of ["merged", "squashed", "active"]) {
    r.git("checkout", "-qb", b, "main");
    r.write(`${b}.js`, `${b}\n`);
    r.commit(b);
    r.reviewed();
    ledger(b);
  }
  r.git("checkout", "-q", "main");
  r.git("merge", "-q", "--no-ff", "--no-edit", "merged");
  r.git("merge", "-q", "--squash", "squashed");
  r.git("commit", "-qm", "squash");
  r.git("branch", "fresh");
  for (const b of ["fresh", "gone", "pr-9"]) ledger(b);
  r.write(".bug-buster/rules.md", "# rules\n");
  const states = Object.fromEntries(r.run("ledgers").map((l) => [l.branch, l.state]));
  assert.deepEqual(states, { active: "active", fresh: "active", gone: "deleted", merged: "merged", "pr-9": "unknown", squashed: "merged" });
  r.run("forget", "--ledger", ".bug-buster/merged.md");
  assert.ok(!existsSync(join(r.dir, ".bug-buster", "merged.md")));
  assert.equal(r.git("for-each-ref", "refs/bug-buster/merged/"), "");
  assert.notEqual(r.git("for-each-ref", "refs/bug-buster/active/"), "");
  r.fails(/branch ledger/, "forget", "--ledger", ".bug-buster/rules.md");
});

test("main moving is reported next to new changes, but not for uncommitted reviews", () => {
  const r = branchRepo();
  r.reviewed();
  r.git("checkout", "-q", "main");
  r.write("main-only.js", "main\n");
  r.commit("main moves on");
  r.git("checkout", "-q", "feat/x");
  assert.equal(r.run("scope").mode, "unchanged"); // not merged yet: the branch still runs on the old base
  r.git("merge", "-q", "--no-edit", "main");
  r.write("extra.js", "extra\n");
  const s = r.run("scope");
  assert.equal(s.mode, "delta");
  assert.deepEqual(s.deltaFiles, ["extra.js"]);
  assert.deepEqual(s.upstream.files, ["A main-only.js"]);
  r.reviewed("--uncommitted");
  r.commit("extra");
  r.write("more.js", "more\n");
  assert.equal(r.run("scope", "--uncommitted").upstream, undefined);
});

const LEDGER = (branch, entries) => `# bug-buster ledger: ${branch}\n\n## Decisions\n\n${entries.join("\n")}\n## Runs\n\n### Run 1 · 2026-12-20 · branch · HEAD abc1234\n`;

test("stats add up the ledgers, and keep the totals of forgotten ones", () => {
  const r = branchRepo();
  r.write(".bug-buster/feat-x.md", LEDGER("feat/x", ["### B1 · fixed · Critical", "### B2 · fixed · Major", "### B3 · open · Major"]));
  r.write(".bug-buster/old.md", LEDGER("old", ["### B1 · rejected · Major\n- Where: `a.js` › `f()`\n- Reason: cancelled\n  server-side.", "### B2 · accepted · Major"]));
  r.write(".bug-buster/empty.md", LEDGER("empty", []));
  const before = r.run("stats");
  assert.deepEqual(before.totals, { runs: 3, reported: 5, fixed: 2, accepted: 1, rejected: 1, open: 1 });
  assert.equal(before.fixedPercent, 50);
  assert.equal(before.rejectedPercent, 25);
  assert.deepEqual(before.branches.flatMap((b) => b.rejections), [{ id: "B1", where: "`a.js` › `f()`", reason: "cancelled server-side." }]);
  r.run("forget", "--ledger", ".bug-buster/old.md");
  assert.deepEqual(r.run("stats").totals, before.totals);
  assert.equal(repo().run("stats").fixedPercent, null);
});

test("comments go on lines the PR shows, into the summary otherwise, and skip code the PR lacks", () => {
  const r = branchRepo();
  r.write("app.js", BODY.replace("return 2", "return 20"));
  const head = r.commit("edit b");
  r.write("wip.js", "wip();\n");
  const base = r.git("rev-parse", "main");
  const entry = (id, status, path, code) => `### ${id} · ${status} · Major\n- Scenario: x → ${id} breaks.\n- Fix: change ${id}.\n- Evidence: \`${path}\`\n  \`\`\`js\n  ${code}\n  \`\`\`\n`;
  r.write(".bug-buster/feat-x.md", LEDGER("feat/x", [entry("B1", "open", "app.js", "return 20;"), entry("B2", "open", "app.js", "return 1;"),
    entry("B3", "open", "wip.js", "wip();"), entry("B4", "rejected", "feature.js", "two")]));
  const args = ["comments", "--ledger", ".bug-buster/feat-x.md", "--base", base, "--head", head];
  const out = r.run(...args);
  assert.deepEqual(out.review.comments, [{ path: "app.js", line: 10, side: "RIGHT", body: "**Major**: x → B1 breaks.\n\nSuggested fix: change B1." }]);
  assert.match(out.review.body, /^Review found 2 bugs\.\n- `app\.js:2` \*\*Major\*\*: x → B2 breaks/);
  assert.equal(out.review.event, "COMMENT");
  assert.equal(out.review.commit_id, head);
  assert.deepEqual(out.skipped, ["B3"]);
  assert.deepEqual(r.run(...args, "--ids", "B4").review.comments.map((c) => [c.path, c.line]), [["feature.js", 2]]);
  r.fails(/Not in the ledger: B9/, ...args, "--ids", "B9");
});

test("bad input fails with a clear message", () => {
  const r = branchRepo();
  r.fails(/Pick one target/, "scope", "--code", "--uncommitted");
  r.fails(/does not exist/, "scope", "--base", "nope");
  r.fails(/Unknown commit/, "scope", "--range", "nope..HEAD");
  r.fails(/must start with refs\/bug-buster/, "record", "--ref", "refs/heads/main", "--snapshot", "HEAD");
  r.fails(/Usage/, "wat");
});
