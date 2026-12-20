// Helpers shared by keepup's scripts.
import { execFile, execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const HOME = homedir();
export const WIN = process.platform === "win32";
export const expandHome = (f) => (typeof f === "string" ? f.replace(/^~(?=[\\/]|$)/, () => HOME) : f);
export const tilde = (f) => (typeof f === "string" && f.toLowerCase().startsWith(HOME.toLowerCase()) ? "~" + f.slice(HOME.length) : f);
export const readJson = (f) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return undefined; } };

export const isNpmName = (s) => /^(@[\w.-]+\/)?[\w.-]+$/.test(s) && !s.startsWith("-");
export const isVersion = (s) => /^\d[\w.+-]*$/.test(s);

// Resolves to { code, out, err } and never rejects. On Windows npm and npx are .cmd shims that need a shell, so every
// argument passed here must be fixed text or validated with isNpmName / isVersion.
export function run(cmd, args, { cwd, env, timeout = 60000 } = {}) {
  return new Promise((done) => {
    execFile(cmd, args, { cwd, env: { ...process.env, ...env }, timeout, encoding: "utf8", maxBuffer: 32 << 20, windowsHide: true, shell: WIN && /^(npm|npx)$/.test(cmd) },
      (e, out, err) => done({ code: e ? (typeof e.code === "number" ? e.code : -1) : 0, out: out || "", err: err || "" }));
  });
}

// Runs at most `size` jobs at a time.
export function pool(size) {
  let active = 0;
  const waiting = [];
  const next = () => { while (active < size && waiting.length) { active++; waiting.shift()(); } };
  return (job) => new Promise((resolve, reject) => {
    waiting.push(() => Promise.resolve().then(job).then(resolve, reject).finally(() => { active--; next(); }));
    next();
  });
}

// Negative, zero, or positive; null when the versions cannot be ordered.
export function compareVersions(a, b) {
  const parse = (v) => {
    const m = String(v).replace(/^v/, "").split("+")[0].match(/^(\d+(?:\.\d+)*)(?:[-.]?([a-z].*|\d.*))?$/i);
    return m && { nums: m[1].split(".").map(Number), pre: m[2] || "" };
  };
  const x = parse(a), y = parse(b);
  if (!x || !y) return null;
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const d = (x.nums[i] || 0) - (y.nums[i] || 0);
    if (d) return d;
  }
  if (x.pre === y.pre) return 0;
  if (!x.pre || !y.pre) return x.pre ? -1 : 1; // 1.0.0-beta comes before 1.0.0
  return x.pre.localeCompare(y.pre, "en", { numeric: true });
}

// Value of `--name value`, or undefined.
export const option = (argv, name) => { const i = argv.indexOf(name); return i > -1 ? argv[i + 1] : undefined; };

export function loadInventory(argv) {
  const file = option(argv, "--inventory");
  if (file) return JSON.parse(readFileSync(file, "utf8"));
  const pass = ["--agent", "--project"].flatMap((n) => (option(argv, n) ? [n, option(argv, n)] : []));
  const script = join(dirname(fileURLToPath(import.meta.url)), "inventory.mjs");
  return JSON.parse(execFileSync(process.execPath, [script, ...pass], { encoding: "utf8", maxBuffer: 32 << 20, stdio: ["ignore", "pipe", "inherit"] }));
}
