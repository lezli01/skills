#!/usr/bin/env node
// bug-buster helper: works out what a review covers and what changed since the last one, and checks the code quoted in
// a ledger. It runs once and exits. It never changes the working tree, the index, or a branch; its only writes are git
// objects, refs under refs/bug-buster/, and (forget) the ledger it is told to delete, whose totals it keeps in
// .bug-buster/history.jsonl. It never posts anything: comments only prints what could be posted.
//
//   node review.mjs scope [--uncommitted | --pr <n> | --range <a..b|commit> | --code] [--base <ref>] [--full] [-- <path>...]
//   node review.mjs record --ref <ref> --snapshot <sha>     remember a finished review
//   node review.mjs check --ledger <file> [--at <commit>]   is the code each decision quotes still there?
//   node review.mjs ledgers                                 which ledgers belong to merged or deleted branches?
//   node review.mjs forget --ledger <file>                  delete a ledger and its snapshots
//   node review.mjs stats                                   what became of the findings so far?
//   node review.mjs comments --ledger <file> --base <sha> --head <sha> [--ids B1,B2]   open findings as a PR review
//
// Every command prints JSON. Errors go to stderr with exit code 1.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, posix, relative, resolve } from "node:path";
import { parseArgs } from "node:util";

const DIR = ".bug-buster";
const HISTORY = "history.jsonl";
const REFS = "refs/bug-buster/";
const ALL_BUT_LEDGERS = [":(top)", `:(top,exclude)${DIR}`];

class UserError extends Error {}
const fail = (message) => { throw new UserError(message); };

let root = process.cwd();
function git(args, { env, input, encoding = "utf8" } = {}) {
  return execFileSync("git", args, {
    cwd: root, encoding, input, env: { ...process.env, ...env }, maxBuffer: 2 ** 30, stdio: ["pipe", "pipe", "pipe"],
  });
}
const line = (args, opts) => git(args, opts).trim();
const attempt = (args, opts) => { try { return line(args, opts); } catch { return null; } };
const commitOf = (rev) => attempt(["rev-parse", "--verify", "--quiet", `${rev}^{commit}`]);
const isAncestor = (a, b) => attempt(["merge-base", "--is-ancestor", a, b]) !== null;
const emptyTree = () => line(["hash-object", "-t", "tree", "--stdin"], { input: "" });

// ---------------------------------------------------------------- names

function ledgerKey(branch) {
  const key = branch.replace(/[^\p{L}\p{N}._-]+/gu, "-");
  return key.toLowerCase() === "rules" ? `${key}-branch` : key; // rules.md holds the project rules
}

// The file name is lossy (feat/a and feat-a collide); the title keeps the real branch name.
const ledgerTitle = (text) => text.match(/^# bug-buster ledger:\s*(.+?)\s*$/m)?.[1] ?? null;

// ---------------------------------------------------------------- base

function findMain() {
  const remotes = line(["remote"]).split(/\r?\n/).filter(Boolean);
  const remote = remotes.includes("origin") ? "origin" : remotes[0];
  const head = remote && attempt(["symbolic-ref", "--quiet", "--short", `refs/remotes/${remote}/HEAD`]);
  const names = [head?.slice(remote.length + 1), "main", "master", attempt(["config", "init.defaultBranch"])].filter(Boolean);
  const name = names.find((n) => (remote && commitOf(`refs/remotes/${remote}/${n}`)) || commitOf(`refs/heads/${n}`));
  return { name: name ?? null, remote: remote ?? null };
}

// The newest point that `head` shares with the base branch. The local and the remote copy can each be out of date.
function forkPoint(head, name, remote, branch) {
  const refs = [remote && `refs/remotes/${remote}/${name}`, name !== branch && `refs/heads/${name}`, name !== branch && name];
  const points = refs.filter((r) => r && commitOf(r)).map((r) => attempt(["merge-base", head, r])).filter(Boolean);
  return points.reduce((best, p) => (!best || isAncestor(best, p) ? p : best), null);
}

// ---------------------------------------------------------------- snapshots

// The working tree as a git tree: staged, unstaged, and untracked files, minus ignored ones. Built in a copy of the
// index, so the user's staging area is untouched.
function worktreeTree() {
  const dir = mkdtempSync(join(tmpdir(), "bug-buster-"));
  try {
    const index = join(dir, "index");
    const real = resolve(root, line(["rev-parse", "--git-path", "index"]));
    if (existsSync(real)) {
      copyFileSync(real, index);
      // Git uses the index's own timestamp to spot files edited right after it was written.
      const { atime, mtime } = statSync(real);
      utimesSync(index, atime, mtime);
    }
    const env = { GIT_INDEX_FILE: index };
    git(["add", "--all", "--", "."], { env });
    return line(["write-tree"], { env });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Fixed author and date: the same code on the same base always gives the same snapshot.
function snapshotCommit(tree, head, base, baseIsCommit) {
  const who = { NAME: "bug-buster", EMAIL: "bug-buster@localhost", DATE: "2000-01-01T00:00:00Z" };
  const env = Object.fromEntries(Object.entries(who).flatMap(([k, v]) => [[`GIT_AUTHOR_${k}`, v], [`GIT_COMMITTER_${k}`, v]]));
  const parents = [...new Set([head, baseIsCommit ? base : head])].flatMap((p) => ["-p", p]);
  return line(["commit-tree", tree, ...parents, "-m", `base ${base}`], { env });
}

const snapshotBase = (snapshot) => attempt(["log", "-1", "--format=%B", snapshot])?.match(/^base ([0-9a-f]{40,64})$/m)?.[1] ?? null;

// Map of path -> { status, signature }. The signature covers the added and removed lines but not their position, so a
// rebase, or a merge of the main branch, leaves it alone unless it alters what this change does to the file.
function changes(base, to, paths, wholeFiles) {
  const opts = ["--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--submodule=short"];
  const raw = git(["diff", "--raw", "--abbrev=64", "-z", ...opts, base, to, "--", ...paths]).split("\0");
  const entries = [];
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const [, mode, , oid, status] = raw[i].split(" ");
    entries.push({ path: raw[i + 1], mode, oid, status: status[0] });
  }
  const result = new Map();
  if (wholeFiles) {
    for (const e of entries) result.set(e.path, { status: e.status, signature: e.oid });
    return result;
  }
  const patch = entries.length ? git(["diff", "--unified=0", ...opts, base, to, "--", ...paths], { encoding: "latin1" }) : "";
  const sections = patch.split(/^(?=diff --git )/m).filter(Boolean);
  for (const e of entries) {
    const text = sections.splice(0, e.status === "T" ? 2 : 1).join(""); // a type change prints as delete + create
    const hash = createHash("sha256").update(`${e.status} ${e.mode}\n`);
    const firstHunk = text.search(/^@@ /m);
    if (firstHunk === -1) hash.update(e.oid);
    else hash.update(text.slice(firstHunk).split("\n").filter((l) => /^[+-]/.test(l)).join("\n"));
    result.set(e.path, { status: e.status, signature: hash.digest("hex") });
  }
  return result;
}

// ---------------------------------------------------------------- pull requests

function pullRequest(value, baseName) {
  const number = String(value).match(/(\d+)\/?$/)?.[1] ?? fail(`Not a pull request number: ${value}`);
  let info = null;
  try {
    const fields = "baseRefName,baseRefOid,headRefName,isCrossRepository,url";
    info = JSON.parse(execFileSync("gh", ["pr", "view", String(value), "--json", fields], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
  } catch {
    if (!baseName) fail(`Could not read PR ${number} with gh. Sign in with gh, or pass the branch it merges into: --base <branch>`);
  }
  const repo = info?.url.match(/^https?:\/\/[^/]+\/([^/]+\/[^/]+)\/pull\//)?.[1].toLowerCase();
  const remotes = line(["remote"]).split(/\r?\n/).filter(Boolean);
  const matches = (r) => line(["remote", "get-url", r]).toLowerCase().replace(/\.git$/, "").endsWith(repo);
  const remote = (repo && remotes.find(matches)) ?? (repo ? info.url.replace(/\/pull\/.*$/, "") : remotes.includes("origin") ? "origin" : remotes[0]);
  if (!remote) fail("This repository has no remote to fetch the pull request from.");
  const fetched = (ref) => {
    try { git(["fetch", "--quiet", "--no-tags", remote, ref]); } catch (e) { fail(`Could not fetch ${ref} from ${remote}: ${e.stderr || e.message}`); }
    return commitOf("FETCH_HEAD");
  };
  const head = fetched(`refs/pull/${number}/head`);
  const tip = fetched(`refs/heads/${baseName ?? info.baseRefName}`);
  const baseTip = (!baseName && info?.baseRefOid && commitOf(info.baseRefOid)) || tip;
  const base = attempt(["merge-base", head, baseTip]) ?? fail(`PR ${number} shares no history with its base branch.`);
  return { number, head, base, into: baseName ?? info.baseRefName, branch: info && !info.isCrossRepository ? info.headRefName : null };
}

// ---------------------------------------------------------------- commands

function scope(values, paths) {
  const kinds = ["uncommitted", "pr", "range", "code"].filter((k) => values[k]);
  if (kinds.length > 1) fail(`Pick one target, not ${kinds.map((k) => `--${k}`).join(" and ")}.`);
  let target = kinds[0] ?? "branch";
  const HEAD = commitOf("HEAD") ?? fail("This repository has no commits yet. Make a first commit, then review.");
  const current = attempt(["symbolic-ref", "--quiet", "--short", "HEAD"]);
  const notes = [];

  let head = HEAD;
  let base;
  let name = current ?? `detached-${HEAD.slice(0, 7)}`;
  let fromWorktree = true;
  let mainBranch = values.base ?? findMain().name;

  if (target === "pr") {
    const pr = pullRequest(values.pr, values.base);
    ({ head, base } = pr);
    mainBranch = pr.into;
    name = pr.branch ?? `pr-${pr.number}`;
    // The PR's own branch, checked out at the PR's head: review it with the uncommitted work on top.
    fromWorktree = head === HEAD && (pr.branch === null || pr.branch === current);
    if (!fromWorktree) notes.push("The pull request is not checked out: read its code at codeAt, not from the working tree.");
  } else if (target === "range") {
    const [, from, dots, to] = values.range.match(/^(.*?)(\.{2,3})(.*)$/) ?? [null, null, null, values.range];
    head = commitOf(to || "HEAD") ?? fail(`Unknown commit: ${to}`);
    if (!dots) base = commitOf(`${head}^`) ?? emptyTree();
    else {
      base = commitOf(from || "HEAD") ?? fail(`Unknown commit: ${from}`);
      if (dots === "...") base = attempt(["merge-base", base, head]) ?? fail(`${values.range}: the two sides share no history.`);
    }
    fromWorktree = false;
  } else if (target === "uncommitted") base = HEAD;
  else if (target === "code") base = emptyTree();
  else {
    const main = findMain();
    const wanted = values.base ?? main.name;
    base = wanted && forkPoint(HEAD, wanted, main.remote, current);
    if (!base && values.base) fail(`No shared history with ${values.base}, or it does not exist.`);
    if (!base && wanted !== current) fail("Could not find the main branch. Pass it with --base <branch>.");
    if (!base) { base = HEAD; notes.push(`On ${current} with no remote copy to compare with: only uncommitted changes are reviewed.`); }
  }

  const tree = fromWorktree ? worktreeTree() : line(["rev-parse", `${head}^{tree}`]);
  const snapshot = snapshotCommit(tree, head, base, commitOf(base) !== null);
  const limits = paths.map((p) => p.replace(/\/$/, "")).filter((p) => p !== ".");
  const spec = limits.length ? [...limits.map((p) => `:(top,literal)${p}`), ALL_BUT_LEDGERS[1]] : ALL_BUT_LEDGERS;
  const whole = target === "code";
  const now = changes(base, snapshot, spec, whole);

  const key = ledgerKey(name);
  const ledger = `${DIR}/${key}.md`;
  const ledgerText = existsSync(join(root, ledger)) ? readFileSync(join(root, ledger), "utf8") : "";
  const kind = target === "pr" ? "branch" : target;
  const id = kind === "range" || limits.length ? `-${createHash("sha256").update(JSON.stringify([values.range ?? "", limits])).digest("hex").slice(0, 12)}` : "";
  const ref = `${REFS}${key}/${kind}${id}`;

  // What was reviewed last time: our own snapshot, or the commit a ledger from another clone names.
  let since = commitOf(ref);
  let sinceBase = since && snapshotBase(since);
  const runs = [...ledgerText.matchAll(/^### Run \d+ · \S+ · (?:(.+?) · )?HEAD ([0-9a-f]{7,64})/gm)].filter((m) => (m[1] ?? "branch") === "branch");
  let reviewedBefore = Boolean(since);
  if (!since && kind === "branch" && !limits.length && runs.length) {
    reviewedBefore = true;
    since = commitOf(runs.at(-1)[2]);
    sinceBase = since && attempt(["merge-base", since, base]);
    notes.push(since
      ? `No local snapshot of the last run: comparing with the commit in the ledger (${runs.at(-1)[2]}). Work that was uncommitted then shows as new.`
      : "The last run's commit is gone from this clone, so the whole change counts as unreviewed.");
  }
  let delta = null;
  if (since && sinceBase) {
    const before = changes(sinceBase, since, spec, whole);
    delta = [...new Set([...now.keys(), ...before.keys()])].filter((p) => now.get(p)?.signature !== before.get(p)?.signature);
  }
  // The base branch moved under code that itself stayed the same: what it changed can still break that code.
  let upstream = null;
  if (delta && kind === "branch" && sinceBase !== base) {
    const files = [...changes(sinceBase, base, ALL_BUT_LEDGERS, true)].map(([path, { status }]) => `${status} ${path}`);
    if (files.length) upstream = { files, diff: `git diff ${sinceBase} ${base} -- ${ALL_BUT_LEDGERS.map((s) => `"${s}"`).join(" ")}` };
  }
  const mode = values.full || !delta ? "full" : delta.length ? "delta" : upstream ? "base-moved" : "unchanged";

  const quote = (specs) => specs.map((s) => `"${s}"`).join(" ");
  const deltaSpec = delta && delta.length <= 30 ? delta.map((p) => `:(top,literal)${p}`) : spec;
  return {
    target, branch: name, mainBranch, base, head, snapshot, ref, ledger, ledgerExists: Boolean(ledgerText),
    uncommitted: fromWorktree && changes(head, snapshot, spec, true).size > 0,
    codeAt: fromWorktree ? "working tree" : head,
    mode, reviewedBefore,
    files: [...now].map(([path, { status }]) => `${status} ${path}`),
    diff: `git diff ${base} ${snapshot} -- ${quote(spec)}`,
    ...(mode === "delta" && { since, deltaFiles: delta, deltaDiff: `git diff ${since} ${snapshot} -- ${quote(deltaSpec)}` }),
    ...((mode === "delta" || mode === "base-moved") && upstream && { upstream }),
    notes,
  };
}

function record({ ref, snapshot }) {
  if (!ref?.startsWith(REFS)) fail(`--ref must start with ${REFS}`);
  if (!snapshot || !snapshotBase(snapshot)) fail("--snapshot must be the snapshot that scope printed.");
  git(["update-ref", ref, snapshot]);
  return { recorded: ref, snapshot };
}

// Every "### B1 · status · severity" entry, with the code quoted under its Evidence lines.
export function parseDecisions(text) {
  const decisions = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (/^## Runs\b/.test(lines[i])) break;
    const heading = lines[i].match(/^### (B\d+) · (\S+)(?: · (\S+))?/);
    if (heading) { decisions.push({ id: heading[1], status: heading[2], severity: heading[3] ?? null, evidence: [] }); continue; }
    if (!decisions.length) continue;
    const field = lines[i].match(/^- (Where|Scenario|Requirement|Fix|Reason): (.+)/);
    if (field) {
      const text = [field[2].trim()];
      while (/^ {2,}\S/.test(lines[i + 1] ?? "")) text.push(lines[++i].trim()); // a wrapped line
      decisions.at(-1)[field[1].toLowerCase()] = text.join(" ");
      continue;
    }
    const path = lines[i].match(/^\s*- Evidence: `([^`]+)`/)?.[1];
    if (!path) continue;
    while (lines[i + 1] !== undefined && !lines[i + 1].trim()) i++;
    const fence = lines[i + 1]?.match(/^\s*(`{3,}|~{3,})/)?.[1];
    const code = [];
    if (fence) for (i += 2; i < lines.length && !lines[i].trim().startsWith(fence); i++) code.push(lines[i]);
    decisions.at(-1).evidence.push({ path, code });
  }
  return decisions;
}

// Indentation and blank lines do not count, so a reformat does not reopen a decision.
const solid = (lines) => lines.map((text, i) => ({ text: text.trim().replace(/\s+/g, " "), number: i + 1 })).filter((l) => l.text);

export function locate(code, content) {
  const wanted = solid(code);
  const have = solid(content.split(/\r?\n/));
  if (!wanted.length) return [];
  return have.filter((_, i) => wanted.every((w, j) => have[i + j]?.text === w.text)).map((l) => l.number);
}

function readLedger(ledger) {
  if (!ledger) fail("Pass the ledger: --ledger <file>");
  const file = resolve(root, ledger);
  if (!existsSync(file)) fail(`No such ledger: ${ledger}`);
  return readFileSync(file, "utf8");
}

function check({ ledger, at }) {
  const text = readLedger(ledger);
  const read = (path) => {
    if (at) { try { return git(["show", `${at}:${path}`]); } catch { return null; } }
    const full = resolve(root, path);
    return !relative(root, full).startsWith("..") && existsSync(full) && statSync(full).isFile() ? readFileSync(full, "utf8") : null;
  };
  return parseDecisions(text).map(({ id, status, evidence }) => {
    const found = evidence.map(({ path, code }) => {
      const at = locate(code, read(path) ?? "");
      return { path, result: at.length === 1 ? "holds" : at.length ? "ambiguous" : "changed", lines: at };
    });
    const result = !found.length ? "no-evidence" : ["changed", "ambiguous"].find((r) => found.some((f) => f.result === r)) ?? "holds";
    return { id, status, result, evidence: found };
  });
}

// "merged" includes squash merges: one commit on main carries the same patch as the whole branch.
function branchState(branch, key) {
  if (branch === attempt(["symbolic-ref", "--quiet", "--short", "HEAD"])) return "current";
  if (/^(pr-\d+|detached-[0-9a-f]+)$/.test(branch)) return "unknown";
  const main = findMain();
  const tip = commitOf(`refs/heads/${branch}`) ?? (main.remote && commitOf(`refs/remotes/${main.remote}/${branch}`));
  if (!tip) return "deleted";
  const trunk = [main.remote && `refs/remotes/${main.remote}/${main.name}`, `refs/heads/${main.name}`].filter((r) => r && commitOf(r));
  const reviewed = commitOf(`${REFS}${key}/branch`);
  for (const t of branch === main.name ? [] : trunk) {
    // A branch with no commits of its own is contained in main too, but it is new, not merged.
    if (isAncestor(tip, t)) { if (reviewed && snapshotBase(reviewed) !== commitOf(`${reviewed}^1`)) return "merged"; continue; }
    const fork = attempt(["merge-base", tip, t]);
    if (!fork) continue;
    const squashed = snapshotCommit(line(["rev-parse", `${tip}^{tree}`]), fork, fork, true);
    if (line(["cherry", t, squashed]).startsWith("-")) return "merged";
  }
  return "active";
}

function summarize(text) {
  const decisions = parseDecisions(text);
  const count = (status) => decisions.filter((d) => d.status === status).length;
  return {
    branch: ledgerTitle(text), runs: (text.match(/^### Run \d+ /gm) ?? []).length, reported: decisions.length,
    fixed: count("fixed"), accepted: count("accepted"), rejected: count("rejected"), open: count("open"),
    rejections: decisions.filter((d) => d.status === "rejected").map((d) => ({ id: d.id, where: d.where ?? null, reason: d.reason ?? null })),
  };
}

function stats() {
  const dir = join(root, DIR);
  const history = join(dir, HISTORY);
  const past = existsSync(history) ? readFileSync(history, "utf8").split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l)) : [];
  const branches = [...past, ...ledgers().map((l) => summarize(readFileSync(join(root, l.ledger), "utf8")))];
  const sum = (key) => branches.reduce((total, b) => total + b[key], 0);
  const totals = Object.fromEntries(["runs", "reported", "fixed", "accepted", "rejected", "open"].map((k) => [k, sum(k)]));
  const decided = totals.fixed + totals.accepted + totals.rejected;
  const percent = (n) => (decided ? Math.round((100 * n) / decided) : null);
  return { branches, totals, decided, fixedPercent: percent(totals.fixed), rejectedPercent: percent(totals.rejected) };
}

// The lines of each file that GitHub accepts a comment on: those the PR's diff shows on its new side.
function commentable(base, head, path) {
  const patch = git(["diff", "--unified=3", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", base, head, "--", `:(top,literal)${path}`]);
  return [...patch.matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm)].map((m) => [Number(m[1]), Number(m[1]) + Number(m[2] ?? 1) - 1]);
}

// Open findings as the body of GitHub's "create a review" request. A finding whose line the diff does not show goes
// into the summary; one whose code is not in the PR yet is left out.
function comments({ ledger, base, head, ids }) {
  const text = readLedger(ledger);
  if (!commitOf(base ?? "") || !commitOf(head ?? "")) fail("Pass the PR's --base and --head commits from scope.");
  const wanted = ids?.split(",").map((id) => id.trim()).filter(Boolean);
  const open = parseDecisions(text).filter((d) => (wanted ? wanted.includes(d.id) : d.status === "open"));
  const unknown = (wanted ?? []).filter((id) => !open.some((d) => d.id === id));
  if (unknown.length) fail(`Not in the ledger: ${unknown.join(", ")}`);
  const review = { commit_id: commitOf(head), event: "COMMENT", body: "", comments: [] };
  const inSummary = [];
  const skipped = [];
  for (const d of open) {
    const body = [`**${d.severity ?? "Bug"}**: ${d.scenario ?? ""}`, d.requirement && `Requirement: ${d.requirement}`, d.fix && `Suggested fix: ${d.fix}`].filter(Boolean).join("\n\n");
    const places = d.evidence.map(({ path, code }) => {
      const content = attempt(["show", `${head}:${path}`]) === null ? "" : git(["show", `${head}:${path}`]);
      return { path, found: locate(code, content) };
    });
    if (!places.length || places.some((p) => p.found.length !== 1)) { skipped.push(d.id); continue; }
    const place = places.find((p) => commentable(base, head, p.path).some(([from, to]) => p.found[0] >= from && p.found[0] <= to));
    if (place) review.comments.push({ path: place.path, line: place.found[0], side: "RIGHT", body });
    else inSummary.push(`- \`${places[0].path}:${places[0].found[0]}\` ${body.replace(/\n\n/g, " ")}`);
  }
  const total = review.comments.length + inSummary.length;
  review.body = [`Review found ${total} ${total === 1 ? "bug" : "bugs"}.`, ...inSummary].join("\n");
  return { review, inSummary: inSummary.length, skipped };
}

function ledgers() {
  const dir = join(root, DIR);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith(".md") && f !== "rules.md").sort().map((f) => {
    const branch = ledgerTitle(readFileSync(join(dir, f), "utf8"));
    return { ledger: `${DIR}/${f}`, branch, state: branch ? branchState(branch, basename(f, ".md")) : "unknown" };
  });
}

function forget({ ledger }) {
  const name = ledger && basename(ledger);
  if (!name?.endsWith(".md") || name === "rules.md") fail("Pass a branch ledger: --ledger .bug-buster/<branch>.md");
  const refs = line(["for-each-ref", "--format=%(refname)", `${REFS}${basename(name, ".md")}/`]).split(/\r?\n/).filter(Boolean);
  const file = join(root, DIR, name);
  if (existsSync(file)) {
    const summary = summarize(readFileSync(file, "utf8"));
    if (summary.reported) appendFileSync(join(root, DIR, HISTORY), `${JSON.stringify(summary)}\n`);
  }
  for (const ref of refs) git(["update-ref", "-d", ref]);
  rmSync(file, { force: true });
  return { deleted: `${DIR}/${name}`, refs };
}

function main() {
  const { values, positionals: [command, ...paths] } = parseArgs({
    allowPositionals: true,
    options: {
      uncommitted: { type: "boolean" }, code: { type: "boolean" }, full: { type: "boolean" },
      pr: { type: "string" }, range: { type: "string" }, base: { type: "string" },
      ref: { type: "string" }, snapshot: { type: "string" }, ledger: { type: "string" }, at: { type: "string" },
      head: { type: "string" }, ids: { type: "string" },
    },
  });
  const commands = { scope, record, check, ledgers, forget, stats, comments };
  if (!Object.hasOwn(commands, command ?? "")) fail(`Usage: review.mjs <${Object.keys(commands).join("|")}> [options]`);
  const prefix = attempt(["rev-parse", "--show-prefix"]) ?? fail("Not inside a git working tree.");
  const top = line(["rev-parse", "--show-toplevel"]);
  const fromRoot = paths.map((p) => posix.join(prefix, p.replace(/\\/g, "/")));
  root = top;
  return commands[command](values, fromRoot);
}

if (import.meta.main ?? basename(process.argv[1] ?? "") === "review.mjs") {
  try {
    console.log(JSON.stringify(main(), null, 2));
  } catch (e) {
    console.error(e instanceof UserError || e.code?.startsWith?.("ERR_PARSE_ARGS") ? e.message : `${e.message}\n${e.stderr ?? ""}`);
    process.exitCode = 1;
  }
}
