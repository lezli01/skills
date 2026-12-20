#!/usr/bin/env node
// keepup backup: copies files and folders before keepup changes them, and puts them back.
// Usage:
//   node backup.mjs create                       make a backup folder, readable only by you, and print its path
//   node backup.mjs add <backup> <path>...       copy files or folders into it
//   node backup.mjs move <backup> <path>...      copy them, then remove the originals
//   node backup.mjs note <backup> --package <name> --before <version> --reinstall "<command>"
//   node backup.mjs list
//   node backup.mjs restore <backup> [--only <path>] [--yes]     without --yes it only prints what it would do
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { expandHome, HOME, option, readJson, tilde } from "./common.mjs";

const ROOT = join(HOME, ".keepup-backups");
const present = (f) => { try { lstatSync(f); return true; } catch { return false; } };
const within = (dir, f) => { const r = relative(dir, f); return r !== "" && !r.startsWith("..") && !isAbsolute(r); };

function open(name) {
  const dir = resolve(expandHome(String(name)));
  const manifest = readJson(join(dir, "manifest.json"));
  if (dirname(dir) !== ROOT || !Array.isArray(manifest?.files)) throw new Error(`${name} is not a keepup backup with a manifest`);
  return { dir, manifest };
}
const save = ({ dir, manifest }) => writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", { mode: 0o600 });

function create() {
  mkdirSync(ROOT, { recursive: true });
  chmodSync(ROOT, 0o700);
  const stamp = new Date().toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
  for (let n = 0; ; n++) {
    const dir = join(ROOT, n ? `${stamp}-${n}` : stamp);
    if (existsSync(dir)) continue;
    mkdirSync(dir, { mode: 0o700 });
    save({ dir, manifest: { version: 1, created: new Date().toISOString(), files: [], packages: [] } });
    return dir;
  }
}

function add(backup, path, move) {
  const asked = resolve(expandHome(path));
  if (!present(asked)) throw new Error(`${path} does not exist`);
  const isLink = lstatSync(asked).isSymbolicLink();
  // Removing a symlink removes only the link. Changing something through one changes the real file, so copy that.
  const original = isLink && !move ? realpathSync(asked) : asked;
  if (original === HOME || within(original, HOME) || original === ROOT || within(ROOT, original) || within(original, ROOT)) throw new Error(`refusing to back up ${path}`);
  if (!backup.manifest.files.some((f) => f.original === original)) {
    if (isLink && move) backup.manifest.files.push({ original, link: readlinkSync(asked) });
    else {
      const copy = within(HOME, original) ? join("home", relative(HOME, original)) : join("root", original.replace(/^([A-Za-z]):/, "$1").replace(/^[\\/]+/, ""));
      cpSync(original, join(backup.dir, copy), { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });
      backup.manifest.files.push({ original, copy: copy.split(sep).join("/") });
    }
    save(backup);
  }
  if (move) rmSync(asked, { recursive: true });
  return tilde(original);
}

function restore(backup, only, yes) {
  const target = only && resolve(expandHome(only));
  const files = backup.manifest.files.filter((f) => !target || f.original === target);
  if (!files.length) throw new Error("nothing in this backup matches");
  for (const f of files) {
    if (!isAbsolute(f.original) || (f.link === undefined && !present(join(backup.dir, f.copy)))) throw new Error(`the backup of ${f.original} is incomplete; nothing was restored`);
  }
  const result = { restored: yes ? files.map((f) => tilde(f.original)) : undefined, wouldRestore: yes ? undefined : files.map((f) => ({ path: tilde(f.original), now: present(f.original) ? "will be replaced" : "missing, will be put back" })) };
  if (yes) {
    // Keep what is there now, so a restore can be undone too.
    const undo = open(create());
    for (const f of files) if (present(f.original)) add(undo, f.original, true);
    for (const f of files) {
      mkdirSync(dirname(f.original), { recursive: true });
      if (f.link !== undefined) symlinkSync(f.link, f.original);
      else cpSync(join(backup.dir, f.copy), f.original, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });
    }
    result.undo = tilde(undo.dir);
  }
  // Package versions are not files: hand over the commands instead.
  if (!target && backup.manifest.packages.length) result.reinstallByHand = backup.manifest.packages;
  return result;
}

function main([action, name, ...rest]) {
  const print = (x) => process.stdout.write((typeof x === "string" ? x : JSON.stringify(x, null, 2)) + "\n");
  if (action === "create") return print(create());
  if (action === "list") return print((existsSync(ROOT) ? readdirSync(ROOT) : []).sort().map((d) => {
    const m = readJson(join(ROOT, d, "manifest.json"));
    return { dir: tilde(join(ROOT, d)), restorable: Boolean(m?.files), files: m?.files?.map((f) => tilde(f.original)), packages: m?.packages };
  }));
  if (!name) throw new Error("usage: backup.mjs create | list | add|move <backup> <path>... | note <backup> ... | restore <backup> [--only <path>] [--yes]");
  const backup = open(name);
  if (action === "add" || action === "move") {
    if (!rest.length) throw new Error("no paths given");
    return print(rest.map((p) => `${action === "move" ? "moved" : "copied"} ${add(backup, p, action === "move")}`).join("\n"));
  }
  if (action === "note") {
    const entry = { package: option(rest, "--package"), before: option(rest, "--before"), reinstall: option(rest, "--reinstall") };
    if (!entry.package || !entry.before) throw new Error("note needs --package and --before");
    backup.manifest.packages.push(entry);
    save(backup);
    return print(`noted ${entry.package} ${entry.before}`);
  }
  if (action === "restore") return print(restore(backup, option(rest, "--only"), rest.includes("--yes")));
  throw new Error(`unknown action ${action}`);
}
try { main(process.argv.slice(2)); } catch (e) { process.stderr.write(`keepup backup: ${e.message}\n`); process.exitCode = 2; }
