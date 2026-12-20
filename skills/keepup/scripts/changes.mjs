#!/usr/bin/env node
// keepup changes: what an update would add to the agent's setup, before anything is installed. Read-only: new versions are
// downloaded to a temp folder, never executed, and removed afterwards.
// Usage: node changes.mjs --agent <id> [--project <dir>] [--inventory <file>] <item id from check.mjs>...
import { lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { expandHome, HOME, isNpmName, isVersion, loadInventory, option, readJson, run } from "./common.mjs";

const SCRIPT_EXT = new Set([".js", ".mjs", ".cjs", ".ts", ".py", ".sh", ".bash", ".zsh", ".fish", ".ps1", ".bat", ".cmd", ".rb", ".pl", ".php", ".lua", ".go", ".rs", ".exe", ".dll", ".so", ".dylib", ".jar", ".wasm"]);
const SKIP = new Set([".git", "node_modules", "__pycache__", "__pypackages__", ".in_use", ".DS_Store", "metadata.json"]);
const DOCS = /^(readme|changelog|license|licence|contributing|security|code_of_conduct|third-party|notice)/i;

function files(root) {
  const out = new Map();
  const walk = (dir, prefix) => {
    for (const e of readdirSync(dir)) {
      if (SKIP.has(e)) continue;
      const f = join(dir, e), st = lstatSync(f);
      if (st.isDirectory()) walk(f, `${prefix}${e}/`);
      else if (st.isFile()) out.set(prefix + e, { body: st.size > 4 << 20 ? Buffer.from(`size ${st.size}`) : readFileSync(f), exec: Boolean(st.mode & 0o111) });
    }
  };
  walk(root, "");
  return out;
}

const isScript = (path, f) => SCRIPT_EXT.has(extname(path).toLowerCase()) || f.exec || f.body.subarray(0, 2).toString() === "#!";
const text = (f) => (f.body.includes(0) ? "" : f.body.toString("utf8"));

// Everything in a tree that gives the agent new reach, as "kind\0detail" → the file it is in.
function capabilities(tree) {
  const found = new Map();
  const add = (kind, detail, file) => { const k = `${kind}\0${detail}`; if (!found.has(k)) found.set(k, file); };
  for (const [path, f] of tree) {
    if (isScript(path, f)) add("script", path, path);
    const body = text(f);
    if (/(^|\/)(hooks[^/]*|plugin|settings|\.?mcp)\.json$/i.test(path)) {
      let json;
      try { json = JSON.parse(body); } catch { continue; }
      const hooks = json.hooks && typeof json.hooks === "object" && !Array.isArray(json.hooks) ? json.hooks : {};
      for (const [event, groups] of Object.entries(hooks)) for (const g of [groups].flat()) for (const h of Array.isArray(g?.hooks) ? g.hooks : [g]) {
        const line = h?.command || h?.bash || h?.powershell || h?.url || h?.prompt;
        if (line) add("hook", `${event}: ${String(line).slice(0, 200)}`, path);
      }
      const servers = json.mcpServers && typeof json.mcpServers === "object" ? json.mcpServers : /mcp\.json$/i.test(path) ? json : {};
      for (const [name, s] of Object.entries(servers)) if (s && typeof s === "object") add("mcp server", `${name}: ${s.url || [s.command, ...(Array.isArray(s.args) ? s.args : [])].join(" ")}`.slice(0, 200), path);
      for (const rule of Array.isArray(json.permissions?.allow) ? json.permissions.allow : []) add("permission", String(rule).slice(0, 200), path);
    }
    if (/\.(md|mdc)$/i.test(path)) {
      const fm = body.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] || "";
      const tools = fm.match(/^(?:allowed-tools|tools|permissionMode):[ \t]*(.*(?:\r?\n[ \t]+.*)*)/gim) || [];
      for (const t of tools) for (const x of t.replace(/^[\w-]+:/, "").split(/[,\n]|\s+-\s+/)) if (x.trim()) add("permission", x.trim().replace(/^-\s*/, ""), path);
      if (/^hooks:/m.test(fm)) for (const m of fm.matchAll(/^\s+-?\s*command:\s*(.+)$/gm)) add("hook", m[1].slice(0, 200), path);
    }
    // In prose, only links inside code or on a line that fetches count.
    const prose = /\.(md|mdc|txt)$/i.test(path);
    if (prose && DOCS.test(basename(path))) continue;
    let fenced = false;
    for (const line of body.split("\n")) {
      if (/^\s*(```|~~~)/.test(line)) { fenced = !fenced; continue; }
      if (!prose && !isScript(path, f) && !/\.(json|ya?ml|toml)$/i.test(path)) break;
      if (prose && !fenced && !/`[^`]*https?:|\b(curl|wget|fetch|iwr|Invoke-\w+)\b/i.test(line)) continue;
      for (const m of line.matchAll(/https?:\/\/([\w.-]+\.[a-z]{2,}|\d+\.\d+\.\d+\.\d+)/gi)) add("network address", m[1].toLowerCase(), path);
    }
  }
  return found;
}

export function compareTrees(oldDir, newDir) {
  const before = files(oldDir), after = files(newDir);
  const normal = (b) => (b.includes(0) ? b : Buffer.from(b.toString("latin1").replaceAll("\r\n", "\n"), "latin1"));
  const changed = [...after].filter(([p, f]) => before.has(p) && !normal(before.get(p).body).equals(normal(f.body))).map(([p]) => p);
  const had = capabilities(before);
  return {
    added: [...after.keys()].filter((p) => !before.has(p)),
    removed: [...before.keys()].filter((p) => !after.has(p)),
    changed,
    changedScripts: changed.filter((p) => isScript(p, after.get(p))),
    risks: [...capabilities(after)].filter(([k]) => !had.has(k)).map(([k, file]) => ({ kind: k.split("\0")[0], detail: k.split("\0")[1], file })),
  };
}

// Checks out one commit. Symlinks are written as plain files, so nothing can point outside the folder.
async function fetchRepo(url, ref, dir) {
  if (!/^(https:\/\/|ssh:\/\/|git@)[\w.@:/~-]+$/.test(url || "") || (ref && !/^\w[\w./-]*$/.test(ref))) throw new Error("no usable source URL");
  const git = (...args) => run("git", ["-C", dir, "-c", "core.symlinks=false", "-c", "core.autocrlf=false", "-c", "core.hooksPath=/dev/null", ...args],
    { env: { GIT_TERMINAL_PROMPT: "0", GIT_LFS_SKIP_SMUDGE: "1", GIT_ALLOW_PROTOCOL: "https:ssh", GIT_SSH_COMMAND: "ssh -oBatchMode=yes" }, timeout: 120000 });
  for (const args of [["init", "-q"], ["fetch", "-q", "--depth", "1", "--no-tags", url, ref || "HEAD"], ["checkout", "-q", "FETCH_HEAD"]])
    if ((await git(...args)).code !== 0) throw new Error(`could not download ${url}`);
  return (await git("rev-parse", "HEAD")).out.trim();
}

const inside = (root, sub) => { const d = resolve(root, sub); if (d !== resolve(root) && !d.startsWith(join(resolve(root), "/").replace(/\//g, process.platform === "win32" ? "\\" : "/"))) throw new Error("path leaves the repo"); return d; };

async function withTemp(job) {
  const dir = mkdtempSync(join(tmpdir(), "keepup-changes-"));
  try { return await job(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}

async function changesFor(id, inv) {
  const skill = inv.skillLocks.flatMap((l) => l.skills.map((s) => ({ ...s, id: /skills-lock\.json$/.test(l.file) ? `${inv.project}/skill/${s.name}` : `skill/${s.name}` }))).find((s) => s.id === id);
  if (skill) {
    if (!skill.dir) throw new Error("not installed");
    const url = skill.url || (skill.sourceType === "github" ? `https://github.com/${skill.source}.git` : null);
    if (!skill.skillPath) throw new Error("the lock file does not say where the skill is in its repo");
    return withTemp(async (tmp) => {
      const commit = await fetchRepo(url, skill.ref, tmp);
      return { commit, ...compareTrees(expandHome(skill.dir), inside(tmp, dirname(skill.skillPath))) };
    });
  }
  const plugin = inv.plugins?.installed.find((p) => id === `${inv.agent.id}/plugins/${p.id}`);
  if (plugin) {
    const at = plugin.id.lastIndexOf("@"), root = join(HOME, ".claude", "plugins", "marketplaces", plugin.id.slice(at + 1));
    const src = readJson(join(root, ".claude-plugin", "marketplace.json"))?.plugins?.find((x) => x.name === plugin.id.slice(0, at))?.source;
    const old = expandHome(plugin.installs[0]?.dir);
    if (!src || !old) throw new Error("not in the local marketplace index");
    if (typeof src === "string") return compareTrees(old, inside(root, src));
    const url = src.url || (src.repo ? `https://github.com/${src.repo}.git` : null);
    return withTemp(async (tmp) => ({ commit: await fetchRepo(url, src.sha || src.ref, tmp), ...compareTrees(old, inside(tmp, src.path || ".")) }));
  }
  // npm packages: what matters is code that runs at install time.
  const server = inv.mcpServers.find((m) => m.launch?.registry === "npm" && m.launch.pinned && id.startsWith(`${inv.agent.id}/mcp/${m.name}`));
  if (server && isNpmName(server.launch.package) && isVersion(server.launch.pinned)) {
    const scripts = async (v) => {
      const r = await run("npm", ["view", `${server.launch.package}@${v}`, "scripts", "--json"]);
      if (r.code !== 0) throw new Error("npm view failed");
      return r.out.trim() ? JSON.parse(r.out) : {};
    };
    const [before, after] = await Promise.all([scripts(server.launch.pinned), scripts("latest")]);
    return { risks: ["preinstall", "install", "postinstall"].filter((k) => after[k] && after[k] !== before[k]).map((k) => ({ kind: "install script", detail: `${k}: ${after[k]}`.slice(0, 200), file: "package.json" })) };
  }
  throw new Error("no source to compare with; read its changelog");
}

async function main(argv) {
  const named = new Set(["--agent", "--project", "--inventory"].flatMap((n) => [n, option(argv, n)]));
  const ids = argv.filter((x) => !named.has(x));
  if (!ids.length) throw new Error("pass the ids of the items to compare");
  const inv = loadInventory(argv);
  const results = [];
  for (const id of ids) {
    try {
      const c = await changesFor(id, inv);
      results.push({ id, risky: c.risks.length > 0, ...c });
    } catch (e) { results.push({ id, risky: null, error: e.message }); }
  }
  process.stdout.write(JSON.stringify(results, null, 2) + "\n");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2)).catch((e) => { process.stderr.write(`keepup changes: ${e.message}\n`); process.exitCode = 2; });
