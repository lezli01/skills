#!/usr/bin/env node
// keepup inventory: read-only scan of ONE agent's setup (the agent running keepup), user level and current project.
// Prints JSON to stdout. Values are redacted unless recognised as harmless (see launch.mjs), so secrets stay out of it.
// Usage: node inventory.mjs --agent <id> [--project <dir>]   (default project: current directory)
// Agent ids: claude-code, codex, gemini-cli, antigravity-cli, cursor, copilot-cli, opencode, windsurf. Any other id gets a
// generic scan of the locations agents share.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { executablesIn, launchInfo, REDACTED, redactArgs, redactUrl, showCommand, stripCredentials, unwrap } from "./launch.mjs";
import { parseToml } from "./toml.mjs";

const HOME = homedir();
const arg = (name) => { const i = process.argv.indexOf(name); return i > -1 ? process.argv[i + 1] : undefined; };
const PROJECT = resolve(arg("--project") || process.cwd());
const XDG_CONFIG = process.env.XDG_CONFIG_HOME || join(HOME, ".config");
const XDG_STATE = process.env.XDG_STATE_HOME || join(HOME, ".local", "state");
const h = (...p) => join(HOME, ...p);
const p = (...x) => join(PROJECT, ...x);

// ---------------------------------------------------------------- agent table
// Edit here when an agent adds or moves a path. `mcp` entries: [file, format, key-path].
const AGENTS = [
  {
    id: "claude-code", bin: "claude", npm: "@anthropic-ai/claude-code",
    dirs: [h(".claude")],
    mcp: [[h(".claude.json"), "json", "mcpServers"], [h(".claude.json"), "claude-projects", null], [p(".mcp.json"), "json", "mcpServers"]],
    skills: [h(".claude", "skills"), p(".claude", "skills")],
    commands: [h(".claude", "commands"), p(".claude", "commands")],
    subagents: [h(".claude", "agents"), p(".claude", "agents")],
    settings: [h(".claude", "settings.json"), p(".claude", "settings.json"), p(".claude", "settings.local.json")],
    instructions: [h(".claude", "CLAUDE.md"), p("CLAUDE.md"), p(".claude", "CLAUDE.md"), p("CLAUDE.local.md"), p("AGENTS.md")],
    models: [[h(".claude", "settings.json"), "model"], [p(".claude", "settings.json"), "model"], [p(".claude", "settings.local.json"), "model"]],
    modelEnv: ["ANTHROPIC_MODEL", "ANTHROPIC_DEFAULT_OPUS_MODEL", "ANTHROPIC_DEFAULT_SONNET_MODEL", "ANTHROPIC_DEFAULT_HAIKU_MODEL", "ANTHROPIC_SMALL_FAST_MODEL"],
    plugins: "claude",
  },
  {
    id: "codex", bin: "codex", npm: "@openai/codex",
    dirs: [h(".codex")],
    mcp: [[h(".codex", "config.toml"), "toml", "mcp_servers"], [p(".codex", "config.toml"), "toml", "mcp_servers"]],
    // ~/.codex/skills is legacy; current Codex reads the shared .agents/skills dirs.
    skills: [h(".codex", "skills"), p(".codex", "skills")],
    readsShared: true,
    // Custom prompts are deprecated in favour of skills.
    commands: [h(".codex", "prompts")],
    settings: [h(".codex", "config.toml"), p(".codex", "config.toml"), h(".codex", "hooks.json"), p(".codex", "hooks.json")],
    instructions: [h(".codex", "AGENTS.md"), p("AGENTS.md")],
    models: [[h(".codex", "config.toml"), "model"], [p(".codex", "config.toml"), "model"]],
    modelEnv: ["OPENAI_MODEL"],
  },
  {
    id: "gemini-cli", bin: "gemini", npm: "@google/gemini-cli",
    dirs: [h(".gemini")],
    // Antigravity keeps its files under ~/.gemini too, so the dir alone does not prove Gemini CLI is installed.
    detect: h(".gemini", "settings.json"),
    // `url` means SSE here; streamable HTTP is `httpUrl`.
    urlTransport: "sse",
    mcp: [[h(".gemini", "settings.json"), "json", "mcpServers"], [p(".gemini", "settings.json"), "json", "mcpServers"]],
    skills: [h(".gemini", "skills"), p(".gemini", "skills")],
    readsShared: true,
    extensions: [h(".gemini", "extensions"), p(".gemini", "extensions")],
    commands: [h(".gemini", "commands"), p(".gemini", "commands")],
    settings: [h(".gemini", "settings.json"), p(".gemini", "settings.json")],
    instructions: [h(".gemini", "GEMINI.md"), p("GEMINI.md")],
    models: [[h(".gemini", "settings.json"), "model.name"], [p(".gemini", "settings.json"), "model.name"]],
    modelEnv: ["GEMINI_MODEL"],
  },
  {
    id: "cursor", bin: "cursor-agent", altBins: ["agent", "cursor"],
    dirs: [h(".cursor")],
    mcp: [[h(".cursor", "mcp.json"), "json", "mcpServers"], [p(".cursor", "mcp.json"), "json", "mcpServers"]],
    skills: [h(".cursor", "skills"), p(".cursor", "skills")],
    readsShared: true,
    // Cursor also loads skills from other agents' dirs.
    compatSkills: [h(".claude", "skills"), p(".claude", "skills"), h(".codex", "skills"), p(".codex", "skills")],
    commands: [h(".cursor", "commands"), p(".cursor", "commands")],
    settings: [h(".cursor", "cli-config.json"), h(".cursor", "hooks.json"), p(".cursor", "hooks.json")],
    instructions: [p(".cursorrules"), p(".cursor", "rules"), p("AGENTS.md")],
  },
  {
    id: "copilot-cli", bin: "copilot", npm: "@github/copilot",
    dirs: [h(".copilot")],
    mcp: [[h(".copilot", "mcp-config.json"), "json", "mcpServers"], [p(".mcp.json"), "json", "mcpServers"], [p(".github", "mcp.json"), "json", "mcpServers"]],
    skills: [h(".copilot", "skills"), p(".github", "skills")],
    readsShared: true,
    compatSkills: [p(".claude", "skills")],
    settings: [h(".copilot", "config.json"), h(".copilot", "settings.json"), p(".github", "copilot", "settings.json"), p(".github", "copilot", "settings.local.json")],
    hookDirs: [h(".copilot", "hooks"), p(".github", "hooks")],
    instructions: [h(".copilot", "copilot-instructions.md"), p(".github", "copilot-instructions.md"), p("AGENTS.md")],
  },
  {
    id: "opencode", bin: "opencode", npm: "opencode-ai",
    dirs: [join(XDG_CONFIG, "opencode")],
    mcp: [
      [join(XDG_CONFIG, "opencode", "opencode.json"), "json", "mcp"], [join(XDG_CONFIG, "opencode", "opencode.jsonc"), "json", "mcp"],
      [p("opencode.json"), "json", "mcp"], [p("opencode.jsonc"), "json", "mcp"],
      [p(".opencode", "opencode.json"), "json", "mcp"], [p(".opencode", "opencode.jsonc"), "json", "mcp"],
    ],
    skills: [join(XDG_CONFIG, "opencode", "skills"), p(".opencode", "skills")],
    readsShared: true,
    compatSkills: [h(".claude", "skills"), p(".claude", "skills")],
    commands: [join(XDG_CONFIG, "opencode", "commands"), p(".opencode", "commands")],
    subagents: [join(XDG_CONFIG, "opencode", "agents"), p(".opencode", "agents")],
    settings: [join(XDG_CONFIG, "opencode", "opencode.json"), join(XDG_CONFIG, "opencode", "opencode.jsonc"), p("opencode.json"), p("opencode.jsonc")],
    instructions: [join(XDG_CONFIG, "opencode", "AGENTS.md"), p("AGENTS.md")],
    models: [[join(XDG_CONFIG, "opencode", "opencode.json"), "model"], [join(XDG_CONFIG, "opencode", "opencode.json"), "small_model"],
      [join(XDG_CONFIG, "opencode", "opencode.jsonc"), "model"], [join(XDG_CONFIG, "opencode", "opencode.jsonc"), "small_model"],
      [p("opencode.json"), "model"], [p("opencode.jsonc"), "model"]],
  },
  {
    // Antigravity CLI replaced Gemini CLI for unpaid-tier users (2026-06).
    id: "antigravity-cli", bin: "agy",
    dirs: [h(".gemini", "antigravity-cli"), h(".gemini", "config")],
    mcp: [[h(".gemini", "config", "mcp_config.json"), "json", "mcpServers"], [p(".agents", "mcp_config.json"), "json", "mcpServers"]],
    // Google's docs name the first two; the `skills` CLI installs into the third.
    skills: [h(".gemini", "skills"), h(".gemini", "antigravity-cli", "skills"), h(".gemini", "config", "skills"), p(".agents", "skills")],
    extensions: [h(".gemini", "config", "plugins"), p(".agents", "plugins")],
    settings: [h(".gemini", "antigravity-cli", "settings.json"), h(".gemini", "config", "hooks.json"), p(".agents", "hooks.json")],
    instructions: [h(".gemini", "GEMINI.md"), p("GEMINI.md"), p("AGENTS.md")],
    models: [[h(".gemini", "antigravity-cli", "settings.json"), "model"]],
  },
  {
    // Renamed Devin Desktop in 2026; the config dirs kept their names.
    id: "windsurf", bin: "windsurf",
    dirs: [h(".codeium", "windsurf")],
    mcp: [[h(".codeium", "windsurf", "mcp_config.json"), "json", "mcpServers"]],
    skills: [h(".codeium", "windsurf", "skills"), p(".windsurf", "skills")],
    readsShared: true,
    commands: [p(".windsurf", "workflows")],
    settings: [h(".codeium", "windsurf", "hooks.json"), p(".windsurf", "hooks.json")],
    instructions: [h(".codeium", "windsurf", "memories", "global_rules.md"), h(".devin", "global_rules.md"), h(".devin", "rules"), p(".windsurfrules"), p(".windsurf", "rules"), p("AGENTS.md")],
  },
];
// Any other agent: only the locations that agents share. The agent adds the rest by hand.
const genericAgent = (id) => ({
  id, generic: true, readsShared: true,
  mcp: [[p(".mcp.json"), "json", "mcpServers"]],
  instructions: [p("AGENTS.md")],
});
// Shared skill directories used by the `skills` CLI and several agents (`readsShared`).
const SHARED_SKILL_DIRS = [h(".agents", "skills"), p(".agents", "skills")];
const SKILL_LOCKS = [join(XDG_STATE, "skills", ".skill-lock.json"), h(".agents", ".skill-lock.json"), p("skills-lock.json")];
const LEFTOVER_RE = /(\.bak[^/]*|\.old|\.orig|\.save|~|\.tmp|\.swp)$|\.json\.\d+\.[0-9a-f-]+\.tmp$/i;

// ---------------------------------------------------------------- helpers
const exists = (f) => { try { return existsSync(f); } catch { return false; } };
const isDir = (f) => { try { return statSync(f).isDirectory(); } catch { return false; } };
const tilde = (f) => (f && typeof f === "string" && f.toLowerCase().startsWith(HOME.toLowerCase()) ? "~" + f.slice(HOME.length) : f);

const WIN = process.platform === "win32";

// On Windows, npm-installed CLIs are .cmd shims that only run through a shell. Only fixed, known command names and
// flags reach this function, so running them through the shell is safe.
function run(cmd, args, timeout = 8000) {
  try {
    return execFileSync(cmd, args, { encoding: "utf8", timeout, stdio: ["ignore", "pipe", "pipe"], shell: WIN, windowsHide: true }).trim();
  } catch {
    return null;
  }
}
// Names come from config files, some of them shipped by a repo or plugin, so they never pass through a shell.
const which = (bin) => {
  if (!/^[\w@.+-]+$/.test(bin) || bin.startsWith("-")) return [];
  try {
    const out = execFileSync(WIN ? "where.exe" : "which", WIN ? [bin] : ["-a", bin], { encoding: "utf8", timeout: 8000, stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    return [...new Set(out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean))];
  } catch { return []; }
};

function stripJsonc(text) {
  let out = "", inStr = false, esc = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i], n = text[i + 1];
    if (inStr) { out += c; if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') { inStr = true; out += c; continue; }
    if (c === "/" && n === "/") { while (i < text.length && text[i] !== "\n") i++; out += "\n"; continue; }
    if (c === "/" && n === "*") { i += 2; while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++; i++; continue; }
    out += c;
  }
  return out.replace(/,(\s*[}\]])/g, "$1");
}
function readJson(f) {
  try { return JSON.parse(stripJsonc(readFileSync(f, "utf8"))); } catch { return undefined; }
}

const readToml = (f) => { try { return parseToml(readFileSync(f, "utf8")); } catch { return undefined; } };
const readConfig = (f) => (f.endsWith(".toml") ? readToml(f) : readJson(f));

// Replaces ~, $HOME, and the agent's own directory variables; unknown variables stay as they are.
function expandVars(s, vars = {}) {
  const all = { HOME, USERPROFILE: HOME, CLAUDE_PROJECT_DIR: PROJECT, ...vars };
  return String(s).replace(/^~(?=[\\/]|$)/, () => HOME)
    .replace(/\$\{(\w+)\}|\$env:(\w+)|\$(\w+)|%(\w+)%/gi, (m, a, b, c, d) => all[(a || b || c || d).toUpperCase()] ?? m);
}
// true, false, or why it cannot be checked from here.
function resolveBin(bin) {
  if (/^\.\.?[\\/]/.test(bin)) return { onPath: "relative-path", path: null };
  if (/[$%]/.test(bin)) return { onPath: "unresolved-variable", path: null };
  const path = /[\\/]/.test(bin) ? (exists(bin) ? bin : null) : which(bin)[0] || null;
  return { onPath: Boolean(path), path };
}

// One malformed entry is reported as an error, with no detail that could hold a secret, and never ends the run.
function normalizeServer(name, def, source, opts = {}) {
  const at = { name, source: tilde(source), plugin: opts.plugin };
  try { return { ...at, ...describeServer(def, opts) }; } catch { return { ...at, error: "unreadable entry" }; }
}
function describeServer(def, { vars, urlTransport }) {
  if (!def || typeof def !== "object" || Array.isArray(def)) throw new Error();
  // OpenCode: { type: "local", command: [bin, ...args] } | { type: "remote", url }
  let command = def.command, args = def.args ?? [];
  if (Array.isArray(command)) { args = command.slice(1); command = command[0]; }
  if (!Array.isArray(args) || (command != null && typeof command !== "string")) throw new Error();
  args = args.map((x) => expandVars(x, vars));
  if (command) command = expandVars(command, vars);
  const url = def.url || def.httpUrl || def.serverUrl;
  const declared = def.type || def.transport;
  const inferred = !url ? "stdio" : def.url && urlTransport ? urlTransport : /\/sse\/?$/.test(url) ? "sse?" : "http";
  // `env A=b npx ...` and `cmd /c npx ...` run npx: report and check that.
  const inner = command ? unwrap(command, args) : null;
  const { index, ...launch } = inner ? launchInfo(inner.command, inner.args) : {};
  const printed = redactArgs(args, inner && inner.offset !== null && index > -1 ? inner.offset + index : -1);
  return {
    transport: typeof declared === "string" && /^[\w-]{1,20}$/.test(declared) ? declared : inferred,
    command: command ? showCommand(command) : null,
    args: printed.args.map(tilde),
    secretInArgs: printed.secret || undefined,
    url: url ? redactUrl(String(url)) : null,
    launch: inner ? launch : null,
    runs: inner && inner.command !== command ? showCommand(inner.command) : undefined,
    // Relative commands resolve against the agent's working directory, so they cannot be checked from here.
    commandOnPath: inner ? resolveBin(inner.command).onPath : null,
    disabled: def.disabled === true || def.enabled === false || undefined,
    envKeys: keysOf(def.env || def.environment),
    headerKeys: keysOf(def.headers || def.http_headers),
  };
}
const keysOf = (o) => (o && typeof o === "object" && !Array.isArray(o) ? Object.keys(o) : []);

function collectMcp(agent) {
  const out = [];
  for (const [file, format, key] of agent.mcp || []) {
    if (!exists(file)) continue;
    if (format === "toml") {
      const data = readToml(file);
      if (data === undefined) { out.push({ source: tilde(file), error: "unparseable" }); continue; }
      for (const [n, d] of Object.entries(data[key] || {})) out.push(normalizeServer(n, d, file));
    } else if (format === "claude-projects") {
      const projects = readJson(file)?.projects || {};
      for (const [dir, cfg] of Object.entries(projects)) {
        for (const [n, d] of Object.entries(cfg?.mcpServers || {}))
          out.push({ ...normalizeServer(n, d, file), scope: `project ${tilde(dir)}`, projectExists: isDir(dir) });
      }
    } else {
      const data = readJson(file);
      if (data === undefined) { out.push({ source: tilde(file), error: "unparseable" }); continue; }
      let servers = data?.[key] || {};
      // OpenCode 2 nests servers: { "mcp": { "servers": { ... } } }
      if (servers.servers && typeof servers.servers === "object" && !servers.servers.command && !servers.servers.url) servers = servers.servers;
      for (const [n, d] of Object.entries(servers)) out.push(normalizeServer(n, d, file, { urlTransport: agent.urlTransport }));
    }
  }
  return out;
}

// The top-level fields of a SKILL.md, including block (`>`, `|`) and wrapped values, plus metadata.version.
function frontmatter(file) {
  try {
    const m = readFileSync(file, "utf8").match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!m) return null;
    const fm = {};
    let field = null;
    for (const line of m[1].split(/\r?\n/)) {
      const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
      if (kv) fm[field = kv[1]] = /^[|>][+-]?\d?[+-]?\s*(#.*)?$/.test(kv[2]) ? "" : kv[2].trim();
      else if (field === "metadata") { const v = line.match(/^\s+version:\s*(.+)$/); if (v) fm.metadataVersion = v[1].trim(); }
      else if (field && /^\s+\S/.test(line)) fm[field] = `${fm[field]} ${line.trim()}`.trim();
    }
    for (const k of Object.keys(fm)) fm[k] = fm[k].replace(/^(["'])([\s\S]*)\1$/, "$2");
    return fm;
  } catch { return null; }
}

// Skills below a folder that has no SKILL.md of its own, as relative paths.
function nestedSkills(dir, prefix = "", depth = 3) {
  let entries = [];
  try { entries = readdirSync(dir); } catch { return []; }
  return entries.filter((e) => !e.startsWith(".") && e !== "node_modules" && isDir(join(dir, e))).flatMap((e) => {
    const full = join(dir, e);
    if (exists(join(full, "SKILL.md"))) return [prefix + e];
    return depth > 1 ? nestedSkills(full, `${prefix}${e}/`, depth - 1) : [];
  });
}

// Compares an installed skill with the hash the `skills` CLI locked: a git tree hash (40 hex) or its own SHA-256 over the
// files (64 hex). true = edited since install, false = untouched, null = cannot tell.
function editedSinceInstall(dir, entry) {
  const locked = entry.computedHash || entry.skillFolderHash || "";
  try {
    if (/^[0-9a-f]{40}$/.test(locked)) {
      if (gitTree(dir).toString("hex") === locked) return false;
      return WIN ? null : true; // Windows has no executable bit, so a mismatch there proves nothing.
    }
    if (/^[0-9a-f]{64}$/.test(locked) && !entry.computedHashScope) return filesHash(dir) !== locked;
  } catch {}
  return null;
}
const SKIP_DIRS = new Set([".git", "__pycache__", "__pypackages__"]);
const skillEntries = (dir) => readdirSync(dir).filter((e) => e !== ".DS_Store" && e !== "metadata.json" && !(SKIP_DIRS.has(e) && isDir(join(dir, e))));
function gitTree(dir) {
  const object = (type, body) => createHash("sha1").update(`${type} ${body.length}\0`).update(body).digest();
  const rows = skillEntries(dir).map((name) => {
    const f = join(dir, name), st = statSync(f);
    return st.isDirectory() ? { sort: `${name}/`, name, mode: "40000", hash: gitTree(f) }
      : { sort: name, name, mode: st.mode & 0o111 ? "100755" : "100644", hash: object("blob", readFileSync(f)) };
  }).sort((a, b) => Buffer.compare(Buffer.from(a.sort), Buffer.from(b.sort)));
  return object("tree", Buffer.concat(rows.map((r) => Buffer.concat([Buffer.from(`${r.mode} ${r.name}\0`), r.hash]))));
}
function filesHash(dir) {
  const files = [];
  const walk = (d, prefix) => { for (const e of skillEntries(d)) isDir(join(d, e)) ? walk(join(d, e), `${prefix}${e}/`) : files.push([Buffer.from(prefix + e), join(d, e)]); };
  walk(dir, "");
  const hash = createHash("sha256");
  for (const [path, f] of files.sort((a, b) => Buffer.compare(a[0], b[0]))) {
    let body = readFileSync(f);
    if (!body.includes(0)) body = Buffer.from(body.toString("latin1").replaceAll("\r\n", "\n"), "latin1");
    hash.update(path).update("\0").update(String(body.length)).update("\0").update(body);
  }
  return hash.digest("hex");
}

function collectSkills(dirs, owner) {
  const out = [];
  for (const dir of dirs) {
    if (!isDir(dir)) continue;
    for (const entry of readdirSync(dir)) {
      if (entry.startsWith(".")) continue;
      const full = join(dir, entry);
      let link = null, broken = false;
      try {
        if (lstatSync(full).isSymbolicLink()) { link = readlinkSync(full); try { realpathSync(full); } catch { broken = true; } }
      } catch { continue; }
      if (!broken && !isDir(full)) continue;
      const skillMd = join(full, "SKILL.md");
      const fm = broken ? null : frontmatter(skillMd);
      out.push({
        dir: tilde(full), owner,
        symlinkTo: link ? tilde(resolve(dir, link)) : undefined,
        brokenSymlink: broken || undefined,
        hasSkillMd: broken ? false : exists(skillMd),
        name: fm?.name, descriptionChars: fm?.description?.length,
        version: fm?.version || fm?.metadataVersion, isGitCheckout: exists(join(full, ".git")) || undefined,
        // A folder of skills rather than a skill: not a skill with a missing SKILL.md.
        nested: !broken && !exists(skillMd) ? nestedSkills(full) : undefined,
      });
    }
  }
  return out;
}

function listDir(dirs) {
  const out = [];
  for (const d of dirs || []) if (isDir(d)) for (const e of readdirSync(d)) if (!e.startsWith(".")) out.push(tilde(join(d, e)));
  return out;
}

// Handlers are { command } or, in Copilot and Windsurf, { bash, powershell }.
const handlerLine = (x) => [x?.command, ...(WIN ? [x?.powershell, x?.bash] : [x?.bash, x?.powershell])].find((v) => typeof v === "string" && v);
function hookCommands(config, source, extra = {}) {
  const out = [];
  for (const [event, groups] of Object.entries(config?.hooks || {})) {
    for (const g of Array.isArray(groups) ? groups : [groups]) {
      for (const hk of Array.isArray(g?.hooks) ? g.hooks : [g]) if (handlerLine(hk)) out.push({ event, line: handlerLine(hk) });
    }
  }
  if (typeof config?.statusLine?.command === "string") out.push({ event: "statusLine", line: config.statusLine.command });
  return out.map(({ event, line }) => ({
    event, source: tilde(source), plugin: extra.plugin,
    executables: executablesIn(line).map((x) => ({ bin: expandVars(x.bin, extra.vars), script: x.script && expandVars(x.script, extra.vars) })),
  }));
}

// Hooks, MCP servers, and skills that installed Claude Code plugins bring along.
function pluginContents(root, id) {
  const vars = { CLAUDE_PLUGIN_ROOT: root }, opts = { vars, plugin: id };
  const manifestFile = join(root, ".claude-plugin", "plugin.json");
  const manifest = readJson(manifestFile) || {};
  // Manifest fields hold a path, the config itself, or a list of either.
  const configs = (field, standard) => {
    const found = new Map([[join(root, standard), readJson(join(root, standard))]]);
    for (const x of [manifest[field] ?? []].flat()) {
      if (typeof x === "string") found.set(resolve(root, x), readJson(resolve(root, x)));
      else found.set(manifestFile, x);
    }
    return [...found].filter(([, v]) => v && typeof v === "object");
  };
  const skillDirs = [join(root, "skills"), ...[manifest.skills ?? []].flat().filter((x) => typeof x === "string").map((x) => resolve(root, x))];
  return {
    hooks: configs("hooks", join("hooks", "hooks.json")).flatMap(([f, c]) => hookCommands(c.hooks ? c : { hooks: c }, f, opts)),
    mcp: configs("mcpServers", ".mcp.json").flatMap(([f, c]) => Object.entries(c.mcpServers || c).map(([n, d]) => normalizeServer(n, d, f, opts))),
    skills: [...new Set(skillDirs.flatMap((d) => (exists(join(d, "SKILL.md")) ? [basename(d)] : nestedSkills(d, "", 1))))],
  };
}

function modelSettings(agent) {
  const out = [];
  const add = (source, model) => model && typeof model !== "object" && out.push({ source: tilde(source), model: String(model) });
  for (const [f, key] of agent.models || []) {
    if (!exists(f)) continue;
    add(f, key.split(".").reduce((o, k) => (o == null ? o : o[k]), readConfig(f)));
  }
  for (const k of agent.modelEnv || []) if (process.env[k]) out.push({ source: `env ${k}`, model: process.env[k] });
  return out;
}

// Leftover backup/temp files. Many files sharing one pattern (e.g. crashed atomic writes) collapse into one entry.
function leftovers(dirs) {
  const groups = new Map();
  for (const d of new Set(dirs)) {
    if (!isDir(d)) continue;
    for (const e of readdirSync(d)) {
      if (!LEFTOVER_RE.test(e)) continue;
      const f = join(d, e);
      let st;
      try { st = statSync(f); } catch { continue; }
      if (!st.isFile()) continue;
      const pattern = join(d, e.replace(/\.\d+\.[0-9a-f-]{8,}\.tmp$/i, ".*.tmp"));
      const g = groups.get(pattern) || { file: tilde(pattern), count: 0, bytes: 0, oldest: null, newest: null };
      const day = st.mtime.toISOString().slice(0, 10);
      g.count++; g.bytes += st.size;
      g.oldest = !g.oldest || day < g.oldest ? day : g.oldest;
      g.newest = !g.newest || day > g.newest ? day : g.newest;
      groups.set(pattern, g);
    }
  }
  return [...groups.values()].map((g) => (g.count === 1 ? { file: g.file, modified: g.newest, bytes: g.bytes } : g));
}

// Earlier keepup runs: their copies of config files can hold credentials, so they should not pile up.
function oldBackups(dir) {
  if (!isDir(dir)) return [];
  return readdirSync(dir).filter((e) => isDir(join(dir, e))).map((e) => ({ dir: tilde(join(dir, e)), modified: statSync(join(dir, e)).mtime.toISOString().slice(0, 10) }));
}

// ---------------------------------------------------------------- scan
// Scope: the agent running keepup. Claude Code marks its child processes with CLAUDECODE=1; other agents pass --agent.
const agentId = arg("--agent") || (process.env.CLAUDECODE ? "claude-code" : null);
const agent = AGENTS.find((a) => a.id === agentId) || (/^[a-z0-9][a-z0-9-]{0,40}$/.test(agentId || "") ? genericAgent(agentId) : null);
if (!agent) {
  process.stderr.write(`keepup inventory: ${agentId ? "invalid agent id" : "missing --agent"}. ` +
    `Pass the agent running keepup: --agent ${AGENTS.map((a) => a.id).join("|")}, or your own id for a generic scan\n`);
  process.exit(2);
}
if (agent.generic) process.stderr.write(`keepup inventory: no layout for "${agent.id}"; scanned only the shared locations. Known ids: ${AGENTS.map((a) => a.id).join(", ")}\n`);

let bin = agent.bin;
let paths = bin ? which(bin) : [];
for (const alt of agent.altBins || []) { if (paths.length) break; paths = which(alt); bin = alt; }
const version = paths.length ? run(bin, ["--version"], 10000) : null;

// Skills this agent loads: its own dirs, the shared .agents/skills dirs when it reads them, and other agents' dirs it
// also loads. A skill reached through several dirs is listed under each; that is itself a finding (duplicate load).
const ownSkills = collectSkills(agent.skills || [], "own");
const sharedSkills = agent.readsShared ? collectSkills(SHARED_SKILL_DIRS, "shared") : [];
const compatSkills = collectSkills(agent.compatSkills || [], "compat");
const skills = [...ownSkills, ...sharedSkills, ...compatSkills];
const visibleNames = new Set(skills.map((x) => x.name || basename(x.dir)));
// Skills symlinked into the shared dir are managed through it even when the agent does not read it directly.
const linksShared = ownSkills.some((x) => x.symlinkTo && /[\\/]\.agents[\\/]skills[\\/]/.test(x.symlinkTo));

const hookFiles = [...(agent.settings || []), ...(agent.hookDirs || []).filter(isDir).flatMap((d) => readdirSync(d).filter((f) => f.endsWith(".json")).map((f) => join(d, f)))];
const hooks = hookFiles.filter(exists).flatMap((f) => hookCommands(readConfig(f), f));
const mcpServers = collectMcp(agent);

const result = {
  generatedAt: new Date().toISOString(),
  platform: `${process.platform} ${process.arch}`,
  project: tilde(PROJECT),
  agent: {
    id: agent.id,
    layoutKnown: !agent.generic,
    detectedFrom: arg("--agent") ? "--agent" : "env CLAUDECODE",
    binaries: paths.map(tilde),
    duplicateInstalls: paths.length > 1 || undefined,
    version: version ? version.split("\n")[0] : null,
    npmPackage: agent.npm,
    updateChannel: agent.id === "claude-code" ? readJson(h(".claude", "settings.json"))?.autoUpdatesChannel : undefined,
    configDirs: (agent.dirs || []).filter(isDir).map(tilde),
    settingsFiles: hookFiles.filter(exists).map((f) => ({ file: tilde(f), parses: readConfig(f) !== undefined })),
    instructionFiles: [...new Set((agent.instructions || []).filter(exists).map(tilde))],
    models: modelSettings(agent),
  },
  mcpServers,
  skills,
  skillLocks: [],
  plugins: null,
  extensions: listDir(agent.extensions),
  commands: listDir(agent.commands),
  subagents: listDir(agent.subagents),
  hooks: [],
  helperCommands: [],
  runtimes: {},
  leftoverFiles: [],
  keepupBackups: oldBackups(h(".keepup-backups")),
  // Other agents found on the machine are out of scope; keepup runs inside each one separately.
  otherAgents: AGENTS.filter((a) => a !== agent && (which(a.bin).length || (a.detect ? exists(a.detect) : (a.dirs || []).some(isDir)))).map((a) => a.id),
};

for (const [name, args] of [["node", ["--version"]], ["npm", ["--version"]], ["uv", ["--version"]], ["pipx", ["--version"]], ["docker", ["--version"]], ["brew", ["--version"]], ["gh", ["--version"]], ["git", ["--version"]]]) {
  const v = run(name, args, 5000);
  result.runtimes[name] = v ? v.split("\n")[0] : null;
}

// Lock entries only for skills this agent can see.
if (agent.readsShared || linksShared) {
  for (const f of SKILL_LOCKS) {
    const lock = readJson(f);
    if (!lock) continue;
    const entries = Object.entries(lock.skills || {}).filter(([n]) => visibleNames.has(n));
    if (entries.length) result.skillLocks.push({
      file: tilde(f), version: lock.version,
      skills: entries.map(([n, s]) => {
        const dir = join(f.startsWith(PROJECT) && basename(f) === "skills-lock.json" ? p(".agents", "skills") : h(".agents", "skills"), n);
        return { name: n, source: stripCredentials(s.source), sourceType: s.sourceType, url: stripCredentials(s.sourceUrl), ref: s.ref, skillPath: s.skillPath, updatedAt: s.updatedAt, dir: isDir(dir) ? tilde(dir) : null, locallyModified: isDir(dir) ? editedSinceInstall(dir, s) : null };
      }),
    });
  }
}

const cpDir = h(".claude", "plugins");
if (agent.plugins === "claude" && isDir(cpDir)) {
  const installed = readJson(join(cpDir, "installed_plugins.json"));
  const markets = readJson(join(cpDir, "known_marketplaces.json"));
  const enabled = Object.assign({}, ...agent.settings.map((f) => readJson(f)?.enabledPlugins || {}));
  const applies = (e) => !e.projectPath || PROJECT === e.projectPath || PROJECT.startsWith(join(e.projectPath, "/"));
  result.plugins = {
    installed: Object.entries(installed?.plugins || {}).map(([id, entries]) => {
      const installs = [entries].flat().filter(Boolean);
      const root = installs.find((e) => applies(e) && e.installPath && isDir(e.installPath))?.installPath;
      const contents = root ? pluginContents(root, id) : null;
      // A disabled plugin's hooks and servers do not run.
      if (contents && enabled[id] !== false) { hooks.push(...contents.hooks); mcpServers.push(...contents.mcp); }
      return {
        id,
        enabled: enabled[id],
        // Built-in marketplaces are not in the file, so false means "confirm", not "orphaned".
        marketplaceInFile: Boolean(markets?.[id.slice(id.lastIndexOf("@") + 1)]),
        installs: installs.map((e) => ({ scope: e.scope, version: e.version, gitCommitSha: e.gitCommitSha?.slice(0, 12), lastUpdated: e.lastUpdated, projectPath: tilde(e.projectPath), dir: tilde(e.installPath), filesMissing: (e.installPath && !isDir(e.installPath)) || undefined })),
        provides: contents && { skills: contents.skills, hooks: contents.hooks.length, mcpServers: contents.mcp.map((m) => m.name) },
      };
    }),
    enabledButNotInstalled: Object.keys(enabled).filter((id) => enabled[id] && !(installed?.plugins || {})[id]),
    marketplaces: Object.entries(markets || {}).map(([n, m]) => ({ name: n, source: stripCredentials(m?.source?.repo || m?.source?.url || m?.source?.path || m?.source?.source), lastUpdated: m?.lastUpdated })),
  };
}

// Helper executables called by this agent's hooks, status line, and stdio MCP servers.
const helpers = new Map();
const addHelper = (bin, usedBy) => {
  if (!bin) return;
  const { onPath, path } = resolveBin(bin);
  const entry = helpers.get(bin) || { bin: tilde(showCommand(bin)), path: tilde(path), onPath, usedBy: [] };
  if (!entry.usedBy.includes(usedBy)) entry.usedBy.push(usedBy);
  helpers.set(bin, entry);
};
const scripts = new Map();
for (const hk of hooks) {
  const usedBy = `${hk.event} hook (${hk.source})`;
  for (const { bin, script } of hk.executables) {
    addHelper(bin, usedBy);
    if (!script || !/[\\/]/.test(script)) continue;
    const { onPath } = resolveBin(script);
    const entry = scripts.get(script) || { script: tilde(showCommand(script)), exists: onPath, usedBy: [] };
    if (!entry.usedBy.includes(usedBy)) entry.usedBy.push(usedBy);
    scripts.set(script, entry);
  }
}
for (const s of mcpServers) {
  const bin = s.runs || s.command;
  if (bin && bin !== REDACTED) addHelper(bin, `MCP ${s.name} (${s.source})`);
}
result.helperCommands = [...helpers.values(), ...scripts.values()];
// Hook commands can carry secrets inline; keep only the event, source, and executables.
result.hooks = hooks.map(({ executables, ...hk }) => ({ ...hk, executables: executables.map((x) => tilde(showCommand(x.bin))) }));

// Leftover files in this agent's own config dirs (and its project dirs).
const projectDirs = [...(agent.settings || []), ...(agent.hookDirs || []).map((d) => join(d, "x")), ...(agent.mcp || []).map((m) => m[0])]
  .filter((f) => f.startsWith(PROJECT)).map(dirname);
result.leftoverFiles = leftovers([
  ...(agent.dirs || []).flatMap((d) => [d, join(d, "skills"), join(d, "plugins")]),
  ...(agent.readsShared || linksShared ? [h(".agents")] : []),
  ...projectDirs.filter((d) => d !== PROJECT),
]);

process.stdout.write(JSON.stringify(result, (k, v) => (v === undefined ? undefined : v), 2) + "\n");
