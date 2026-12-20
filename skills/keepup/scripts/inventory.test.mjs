// Runs inventory.mjs against a fake home directory and checks scoping, parsing, and redaction.
// Run from the repo root with `node --test`. Works on Windows, macOS, and Linux.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "inventory.mjs");
const SECRET = "ctx7sk-00000000-test-secret-value-0000";
let home, project, env;
const runs = {};

function write(path, content) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof content === "string" ? content : JSON.stringify(content, null, 2));
}

before(() => {
  home = mkdtempSync(join(tmpdir(), "keepup-home-"));
  project = join(home, "proj");
  mkdirSync(project, { recursive: true });

  write(join(home, ".claude.json"), {
    mcpServers: {
      secretArgs: { type: "stdio", command: "npx", args: ["-y", "@upstash/context7-mcp", "--api-key", SECRET] },
      winWrapped: { command: "cmd", args: ["/c", "npx", "-y", "@scope/pinned-mcp@1.2.3"] },
      pyPinned: { command: "uvx", args: ["mcp-server-git==0.6.0"] },
      legacySse: { type: "sse", url: `https://example.com/sse?token=${SECRET}`, headers: { Authorization: `Bearer ${SECRET}` } },
      missingBin: { command: "definitely-not-installed-keepup-bin", args: [], env: { API_TOKEN: SECRET } },
    },
    projects: { [project]: { mcpServers: { local: { type: "http", url: "https://example.com/mcp" } } } },
  });
  write(join(home, ".claude", "settings.json"), {
    model: "claude-old-model-1",
    hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: `definitely-not-installed-hook --key ${SECRET}` }] }] },
  });
  write(join(home, ".claude", "settings.json.bak"), "{}");
  write(join(home, ".agents", "skills", "demo", "SKILL.md"), "---\nname: demo\ndescription: Demo skill.\n---\n# Demo\n");
  write(join(home, ".agents", ".skill-lock.json"), { version: 3, skills: { demo: { source: "owner/repo", sourceType: "github" } } });
  write(join(home, ".codex", "config.toml"), 'model = "gpt-test"\n\n[mcp_servers.docs]\ncommand = "npx"\nargs = ["-y", "docs-mcp"]\n');
  write(join(home, ".config", "opencode", "opencode.jsonc"), `{
    // comment, and a trailing comma below
    "mcp": { "fs": { "type": "local", "command": ["npx", "-y", "@modelcontextprotocol/server-filesystem"], "enabled": true }, },
  }`);
  write(join(project, ".mcp.json"), { mcpServers: { proj: { command: "node", args: ["server.js"] } } });
  // Symlinks need extra privileges on Windows; cover broken links on macOS and Linux only.
  if (process.platform !== "win32") symlinkSync(join(home, "nowhere"), join(home, ".agents", "skills", "broken"));

  env = { ...process.env, HOME: home, USERPROFILE: home };
  for (const k of ["XDG_CONFIG_HOME", "XDG_STATE_HOME", "CLAUDECODE"]) delete env[k];
  for (const id of ["claude-code", "codex", "opencode"]) {
    const raw = execFileSync(process.execPath, [SCRIPT, "--agent", id, "--project", project], { env, encoding: "utf8" });
    runs[id] = { raw, inv: JSON.parse(raw) };
  }
});

after(() => rmSync(home, { recursive: true, force: true }));

const inv = (id = "claude-code") => runs[id].inv;
const server = (name, id = "claude-code") => inv(id).mcpServers.find((s) => s.name === name);

test("requires an agent unless running inside Claude Code", () => {
  assert.throws(() => execFileSync(process.execPath, [SCRIPT], { env, stdio: "pipe" }), (e) => e.status === 2);
  const viaEnv = JSON.parse(execFileSync(process.execPath, [SCRIPT, "--project", project], { env: { ...env, CLAUDECODE: "1" }, encoding: "utf8" }));
  assert.equal(viaEnv.agent.id, "claude-code");
});

test("scopes everything to the selected agent", () => {
  const names = (id) => inv(id).mcpServers.map((s) => s.name).sort();
  assert.deepEqual(names("claude-code"), ["legacySse", "local", "missingBin", "proj", "pyPinned", "secretArgs", "winWrapped"]);
  assert.deepEqual(names("codex"), ["docs"]);
  assert.deepEqual(names("opencode"), ["fs"]);
  assert.deepEqual(inv("codex").agent.models.map((m) => m.model), ["gpt-test"]);
  assert.deepEqual(inv("claude-code").agent.models.map((m) => m.model), ["claude-old-model-1"]);
  assert.equal(inv("codex").plugins, null);
  assert.ok(inv("codex").otherAgents.includes("claude-code"));
});

test("never prints secrets", () => {
  const raw = runs["claude-code"].raw;
  assert.equal(raw.includes(SECRET), false);
  assert.equal(raw.includes("Bearer"), false);
  assert.equal(server("secretArgs").secretInArgs, true);
  assert.deepEqual(server("secretArgs").args.slice(-2), ["--api-key", "<redacted>"]);
  assert.match(server("legacySse").url, /\?<redacted>$/);
  assert.deepEqual(server("legacySse").headerKeys, ["Authorization"]);
  assert.deepEqual(server("missingBin").envKeys, ["API_TOKEN"]);
});

test("reads MCP servers from JSON, project scope, TOML, and JSONC", () => {
  assert.equal(server("local").projectExists, true);
  assert.deepEqual(server("docs", "codex").launch, { registry: "npm", package: "docs-mcp", pinned: null });
});

test("identifies packages behind launchers", () => {
  assert.deepEqual(server("secretArgs").launch, { registry: "npm", package: "@upstash/context7-mcp", pinned: null });
  assert.deepEqual(server("winWrapped").launch, { registry: "npm", package: "@scope/pinned-mcp", pinned: "1.2.3" });
  assert.deepEqual(server("pyPinned").launch, { registry: "pypi", package: "mcp-server-git", pinned: "0.6.0" });
  assert.deepEqual(server("fs", "opencode").launch, { registry: "npm", package: "@modelcontextprotocol/server-filesystem", pinned: null });
  assert.equal(server("legacySse").transport, "sse");
  assert.equal(server("missingBin").commandOnPath, false);
});

test("includes shared skills only for agents that read them", () => {
  const codex = inv("codex");
  assert.ok(codex.skills.some((s) => s.owner === "shared" && s.name === "demo" && s.hasSkillMd));
  if (process.platform !== "win32") assert.ok(codex.skills.some((s) => s.brokenSymlink));
  assert.equal(codex.skillLocks[0].skills[0].name, "demo");
  // Claude Code does not read ~/.agents/skills, and has no skill symlinked into it here.
  assert.equal(inv("claude-code").skills.some((s) => s.owner === "shared"), false);
  assert.deepEqual(inv("claude-code").skillLocks, []);
});

test("finds hooks, helper CLIs, and leftovers of the selected agent only", () => {
  const claude = inv("claude-code");
  assert.equal(claude.helperCommands.find((x) => x.bin === "definitely-not-installed-hook")?.onPath, false);
  assert.ok(claude.leftoverFiles.some((f) => f.file.replace(/\\/g, "/").endsWith(".claude/settings.json.bak")));
  assert.equal(inv("codex").leftoverFiles.length, 0);
});

// ---------------------------------------------------------------- a second home for the awkward configs
function scan(files, agent) {
  const root = mkdtempSync(join(tmpdir(), "keepup-case-"));
  try {
    mkdirSync(join(root, "proj"), { recursive: true });
    for (const [path, content] of Object.entries(typeof files === "function" ? files(root) : files)) write(join(root, path), content);
    const raw = execFileSync(process.execPath, [SCRIPT, "--agent", agent, "--project", join(root, "proj")],
      { env: { ...env, HOME: root, USERPROFILE: root }, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    const inv = JSON.parse(raw);
    return { raw, inv, server: (n) => inv.mcpServers.find((s) => s.name === n) };
  } finally { rmSync(root, { recursive: true, force: true }); }
}
const claude = (mcpServers) => ({ ".claude.json": { mcpServers } });

test("redacts secrets wherever they sit in a command", () => {
  const { raw, server: s } = scan({
    ...claude({
      dockerEnv: { command: "docker", args: ["run", "-e", "API_KEY=SEKRET1", "--env=FOO_TOKEN=SEKRET2", "--mount", "type=bind,src=/a,dst=/b", "ghcr.io/x/y:1.0"] },
      urlPath: { type: "http", url: "https://mcp.example.com/s/SEKRET3abc/mcp" },
      userinfo: { command: "npx", args: ["-y", "pg-mcp", "postgresql://user:SEKRET4@db/prod"] },
      header: { command: "npx", args: ["-y", "mcp-remote", "https://x.dev/sse", "--header", "X-Custom: SEKRET5"] },
      envPrefix: { command: "env", args: ["GITHUB_TOKEN=SEKRET6", "npx", "-y", "foo-mcp@1.0.0"] },
      secretFlags: { command: "npx", args: ["--apiKey", "SEKRET7", "--access_token_v2", "SEKRET8", "bar-mcp"] },
      unknownFlag: { command: "npx", args: ["--surprise", "baz-mcp", "SEKRET9"] },
      shell: { command: "sh", args: ["-c", "TOKEN=SEKRET10 npx -y qux-mcp --pw SEKRET11"] },
      oneString: { command: "npx -y quux-mcp --pw SEKRET12" },
      reference: { command: "npx", args: ["-y", "ref-mcp", "--api-key", "${API_KEY}"] },
      positional: { command: "some-server", args: ["SEKRET13"] },
    }),
    ".claude/settings.json": { hooks: { Stop: [{ hooks: [
      { type: "command", command: "GH_TOKEN=SEKRET14 mytool run" },
      { type: "command", command: "bash -c \"curl -H 'X: SEKRET15' https://u:SEKRET16@h.example/x\"" },
    ] }] } },
  }, "claude-code");
  assert.deepEqual(raw.match(/SEKRET\d+/g), null);
  assert.equal(s("dockerEnv").launch.package, "ghcr.io/x/y");
  assert.equal(s("envPrefix").launch.package, "foo-mcp");
  assert.equal(s("secretFlags").launch.package, "bar-mcp");
  // Naming a package after an unknown flag would be a guess, and could print a flag's value.
  assert.equal(s("unknownFlag").launch.package, null);
  assert.equal(s("shell").launch.package, "qux-mcp");
  assert.equal(s("oneString").launch.package, "quux-mcp");
  for (const n of ["dockerEnv", "userinfo", "header", "envPrefix", "secretFlags"]) assert.equal(s(n).secretInArgs, true, n);
  assert.equal(s("reference").secretInArgs, undefined);
  assert.equal(s("reference").args.at(-1), "${API_KEY}");
});

test("reads real-world Codex TOML, including hooks", () => {
  const { raw, inv: r, server: s } = scan({ ".codex/config.toml": `model = "gpt-a" # comment
[mcp_servers.multi]
command = "npx"
args = [
  "-y", # yes
  "multi-mcp@1.0.0",
]
env = { API_KEY = "SEKRET1", "odd.key" = 'SEKRET2' }
[mcp_servers."a.b"]
command = "uvx"
args = ["x-mcp"]
[mcp_servers.bad]
command = "npx"
args = "not-a-list SEKRET3"
[[hooks.PreToolUse]]
matcher = "Bash"
[[hooks.PreToolUse.hooks]]
type = "command"
command = "keepup-missing-hook --x"
` }, "codex");
  assert.equal(raw.includes("SEKRET"), false);
  assert.deepEqual(s("multi").launch, { registry: "npm", package: "multi-mcp", pinned: "1.0.0" });
  assert.deepEqual(s("multi").envKeys, ["API_KEY", "odd.key"]);
  assert.equal(s("a.b").launch.package, "x-mcp");
  assert.equal(s("bad").error, "unreadable entry");
  assert.deepEqual(r.hooks.map((x) => [x.event, x.executables]), [["PreToolUse", ["keepup-missing-hook"]]]);
});

test("reports a broken config file instead of failing", () => {
  const { inv: r } = scan({ ".codex/config.toml": 'model = "unterminated\n' }, "codex");
  assert.equal(r.mcpServers[0].error, "unparseable");
  assert.equal(r.agent.settingsFiles[0].parses, false);
});

test("resolves uv, docker, and version-range launchers", () => {
  const { server: s } = scan(claude({
    uvTool: { command: "uv", args: ["tool", "run", "mcp-server-git@0.6.0"] },
    uvRun: { command: "uv", args: ["--directory", "/srv/x", "run", "--with", "mcp", "server.py"] },
    range: { command: "uvx", args: ["mcp-server-x>=1.0"] },
    from: { command: "uvx", args: ["--from", "pkg[cli]==2.0", "tool"] },
    digest: { command: "docker", args: ["run", "-i", "--rm", "img:2@sha256:abc"] },
    packageFlag: { command: "npx", args: ["-y", "--package", "@s/p@3.0.0", "bin"] },
  }), "claude-code");
  assert.deepEqual(s("uvTool").launch, { registry: "pypi", package: "mcp-server-git", pinned: "0.6.0" });
  assert.deepEqual(s("uvRun").launch, { registry: "script", package: "server.py", pinned: null });
  assert.deepEqual(s("range").launch, { registry: "pypi", package: "mcp-server-x", pinned: null, constraint: ">=1.0" });
  assert.deepEqual(s("from").launch, { registry: "pypi", package: "pkg", pinned: "2.0" });
  assert.deepEqual(s("digest").launch, { registry: "container", package: "img", pinned: "sha256:abc", tag: "2" });
  assert.deepEqual(s("packageFlag").launch, { registry: "npm", package: "@s/p", pinned: "3.0.0" });
});

test("finds the real executable of a hook", () => {
  const { inv: r } = scan({
    "proj/.claude/hooks/x.sh": "",
    ".claude/settings.json": { hooks: { Stop: [{ hooks: [
      { type: "command", command: '"$CLAUDE_PROJECT_DIR"/.claude/hooks/x.sh' },
      { type: "command", command: "cd /tmp && keepup-missing-tool 2>&1 | keepup-missing-filter" },
      { type: "command", command: "$SOME_UNKNOWN_DIR/run" },
    ] }] } },
  }, "claude-code");
  const on = (end) => r.helperCommands.find((x) => x.bin?.replace(/\\/g, "/").endsWith(end))?.onPath;
  assert.equal(on(".claude/hooks/x.sh"), true);
  assert.equal(on("keepup-missing-tool"), false);
  assert.equal(on("keepup-missing-filter"), false);
  assert.equal(on("/run"), "unresolved-variable");
  assert.equal(r.helperCommands.some((x) => x.bin === "cd"), false);
});

test("lists what enabled plugins bring along, and flags unlisted marketplaces for confirmation", () => {
  const plugin = (root, name) => [{ scope: "user", version: "1.0.0", installPath: join(root, "cache", name) }];
  const { inv: r } = scan((root) => ({
    ".claude/settings.json": { enabledPlugins: { "on@known": true, "off@known": false, "other@elsewhere": true } },
    ".claude/plugins/known_marketplaces.json": { known: { source: { repo: "o/r" } } },
    ".claude/plugins/installed_plugins.json": { plugins: { "on@known": plugin(root, "on"), "off@known": plugin(root, "off"), "other@elsewhere": plugin(root, "gone") } },
    "cache/on/.claude-plugin/plugin.json": { name: "on", skills: ["./more/extra"], mcpServers: { inManifest: { type: "http", url: "https://example.com/mcp" } } },
    "cache/on/.mcp.json": { flat: { command: "${CLAUDE_PLUGIN_ROOT}/bin/server" } },
    "cache/on/bin/server": "",
    "cache/on/hooks/hooks.json": { hooks: { Stop: [{ hooks: [{ type: "command", command: 'bash "${CLAUDE_PLUGIN_ROOT}/hooks/gone.sh" --x' }] }] } },
    "cache/on/skills/one/SKILL.md": "---\nname: one\n---\n",
    "cache/on/more/extra/SKILL.md": "---\nname: extra\n---\n",
    "cache/off/hooks/hooks.json": { hooks: { Stop: [{ hooks: [{ type: "command", command: "keepup-disabled-hook" }] }] } },
  }), "claude-code");
  const get = (id) => r.plugins.installed.find((x) => x.id === id);
  assert.deepEqual(r.mcpServers.map((m) => [m.name, m.plugin, m.commandOnPath]).sort(), [["flat", "on@known", true], ["inManifest", "on@known", null]]);
  assert.deepEqual(r.hooks.map((x) => x.plugin), ["on@known"]);
  assert.equal(r.helperCommands.find((x) => x.script)?.exists, false);
  assert.deepEqual(get("on@known").provides, { skills: ["one", "extra"], hooks: 1, mcpServers: ["flat", "inManifest"] });
  assert.equal(get("on@known").marketplaceInFile, true);
  assert.equal(get("other@elsewhere").marketplaceInFile, false);
  assert.equal(get("other@elsewhere").installs[0].filesMissing, true);
});

test("treats a folder of skills as a container", () => {
  const { inv: r } = scan({ ".claude/skills/synced/bucket/pdf/SKILL.md": "---\nname: pdf\n---\n" }, "claude-code");
  assert.deepEqual(r.skills[0].nested, ["bucket/pdf"]);
});

test("detects skills edited since install", () => {
  const body = "---\nname: s\ndescription: d\n---\n";
  const sha = (type, b) => createHash("sha1").update(`${type} ${b.length}\0`).update(b).digest();
  const tree = sha("tree", Buffer.concat([Buffer.from("100644 SKILL.md\0"), sha("blob", Buffer.from(body))])).toString("hex");
  const sha256 = createHash("sha256").update("SKILL.md").update("\0").update(String(body.length)).update("\0").update(body).digest("hex");
  const run = (edit) => scan({
    ".agents/skills/s/SKILL.md": body + edit,
    ".agents/.skill-lock.json": { version: 3, skills: { s: { source: "https://u:SEKRET@host.example/r", skillFolderHash: tree } } },
    "proj/.agents/skills/s/SKILL.md": body + edit,
    "proj/skills-lock.json": { version: 2, skills: { s: { source: "o/r", computedHash: sha256 } } },
  }, "codex");
  const states = (x) => x.inv.skillLocks.map((l) => l.skills[0].locallyModified);
  assert.deepEqual(states(run("")), [false, false]);
  // Windows has no executable bit, so the git-tree comparison cannot prove an edit there.
  assert.deepEqual(states(run("my edit")), [process.platform === "win32" ? null : true, true]);
  assert.equal(run("").raw.includes("SEKRET"), false);
});

test("reads every location agents.md lists for Gemini, Copilot, Antigravity, and Windsurf", () => {
  const gemini = scan({ ".gemini/settings.json": { mcpServers: { a: { url: "https://x.dev/mcp" }, b: { httpUrl: "https://x.dev/mcp" } } } }, "gemini-cli");
  assert.deepEqual([gemini.server("a").transport, gemini.server("b").transport], ["sse", "http"]);

  const copilot = scan({
    "proj/.mcp.json": { mcpServers: { shared: { command: "npx", args: ["a"] } } },
    "proj/.github/hooks/h.json": { version: 1, hooks: { preToolUse: [{ type: "command", bash: "./x.sh", powershell: "./x.ps1" }] } },
  }, "copilot-cli");
  assert.ok(copilot.server("shared"));
  assert.deepEqual(copilot.inv.hooks.map((x) => x.executables), [[process.platform === "win32" ? "./x.ps1" : "./x.sh"]]);

  const agy = scan({
    ".gemini/config/mcp_config.json": { mcpServers: { g: { serverUrl: "https://x.dev/mcp" } } },
    "proj/.agents/mcp_config.json": { mcpServers: { w: { command: "npx", args: ["a"] } } },
    ".gemini/antigravity-cli/skills/s/SKILL.md": "---\nname: s\n---\n",
    "proj/AGENTS.md": "",
  }, "antigravity-cli");
  assert.deepEqual(agy.inv.mcpServers.map((m) => m.name), ["g", "w"]);
  assert.equal(agy.inv.skills[0].name, "s");

  const windsurf = scan({ ".codeium/windsurf/hooks.json": { hooks: { pre_run_command: [{ command: "keepup-missing-ws" }] } }, ".agents/skills/s/SKILL.md": "" }, "windsurf");
  assert.deepEqual(windsurf.inv.hooks[0].executables, ["keepup-missing-ws"]);
  assert.equal(windsurf.inv.skills.length, 1);
});

test("scans the shared locations for an agent it has no layout for", () => {
  const { inv: r } = scan({ ".agents/skills/s/SKILL.md": "", "proj/.mcp.json": { mcpServers: { x: { command: "npx", args: ["a"] } } } }, "goose");
  assert.equal(r.agent.layoutKnown, false);
  assert.equal(r.skills.length, 1);
  assert.equal(r.mcpServers.length, 1);
  assert.throws(() => execFileSync(process.execPath, [SCRIPT, "--agent", "x & calc"], { env, stdio: "pipe" }), (e) => e.status === 2);
});

test("reads multi-line descriptions and metadata.version, and lists old backups", () => {
  const { inv: r } = scan({
    ".claude/skills/folded/SKILL.md": '---\nname: folded\ndescription: >-\n  First line\n  second line.\nmetadata:\n  author: me\n  version: "1.2.3"\n---\n',
    ".claude/skills/wrapped/SKILL.md": '---\nname: "wrapped"\ndescription: First line\n  second line.\nversion: 2.0.0\n---\n',
    ".keepup-backups/2026-01-01/x.json": "{}",
  }, "claude-code");
  const chars = "First line second line.".length;
  assert.deepEqual(r.skills.map((s) => [s.name, s.descriptionChars, s.version]), [["folded", chars, "1.2.3"], ["wrapped", chars, "2.0.0"]]);
  assert.equal(r.keepupBackups.length, 1);
  assert.match(r.keepupBackups[0].modified, /^\d{4}-\d\d-\d\d$/);
});
