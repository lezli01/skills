#!/usr/bin/env node
// keepup check: gives every inventory item a status with its evidence. Read-only.
// Usage: node check.mjs --agent <id> [--project <dir>] [--only agent,mcp,skills,plugins,helpers,config] [--inventory <file>]
// Sends package names to the npm registry you configured, PyPI, osv.dev (known vulnerabilities), and GitHub, except names
// matching a `private` pattern in ~/.keepup.json. Never contacts the MCP servers themselves.
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { compareVersions, expandHome, HOME, isNpmName, isVersion, loadInventory, option, pool, readJson, run } from "./common.mjs";
import { coveredBy, isPrivate, loadDecisions } from "./decisions.mjs";

export const CATEGORIES = ["agent", "mcp", "skills", "plugins", "helpers", "config"];
const daysOld = (date) => (Date.now() - new Date(date)) / 864e5;

// ---------------------------------------------------------------- lookups
export function networkLookups(project) {
  const limit = pool(8), memo = new Map();
  const once = (key, job) => { if (!memo.has(key)) memo.set(key, limit(job)); return memo.get(key); };
  const request = async (url, init = {}) => {
    const r = await fetch(url, { ...init, headers: { "user-agent": "keepup", ...init.headers }, signal: AbortSignal.timeout(20000) });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  };
  const guard = (job) => async () => { try { return await job(); } catch (e) { return { error: e.name === "TimeoutError" ? "timed out" : String(e.message).slice(0, 120) }; } };

  return {
    npm: (name) => once(`npm ${name}`, async () => {
      // `name` is always set: with a single non-empty field npm prints its bare value instead of an object.
      const r = await run("npm", ["view", name, "name", "dist-tags", "deprecated", "repository.url", "--json"], { cwd: project });
      let d;
      try { d = JSON.parse(r.out); } catch { return { error: "npm view failed" }; }
      if (d.error) return d.error.code === "E404" ? { missing: true } : { error: `npm ${d.error.code || "error"}` };
      return { tags: d["dist-tags"] || {}, deprecated: d.deprecated || null, repo: d["repository.url"] || null };
    }),
    pypi: (name) => once(`pypi ${name}`, guard(async () => {
      const [meta, simple] = await Promise.all([
        request(`https://pypi.org/pypi/${encodeURIComponent(name)}/json`),
        request(`https://pypi.org/simple/${encodeURIComponent(name)}/`, { headers: { accept: "application/vnd.pypi.simple.v1+json" } }),
      ]);
      if (!meta) return { missing: true };
      const status = simple?.["project-status"]?.status;
      const repo = Object.values(meta.info.project_urls || {}).find((u) => githubRepo(u));
      return { tags: { latest: meta.info.version }, deprecated: status && status !== "active" ? `PyPI marks the project ${status}` : null, repo };
    })),
    archived: (repo) => once(`gh ${repo}`, guard(async () => {
      const gh = await run("gh", ["api", `repos/${repo}`, "--jq", ".archived"], { timeout: 20000 });
      if (gh.code === 0) return { archived: gh.out.trim() === "true" };
      return { archived: Boolean((await request(`https://api.github.com/repos/${repo}`))?.archived) };
    })),
    advisories: (ecosystem, name, version) => once(`osv ${ecosystem} ${name} ${version}`, guard(async () => {
      const r = await request("https://api.osv.dev/v1/query", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ package: { ecosystem, name }, version }) });
      return { ids: (r?.vulns || []).map((v) => v.id) };
    })),
    brew: () => once("brew", async () => {
      const r = await run("brew", ["outdated", "--json=v2", "--greedy-auto-updates"], { env: { HOMEBREW_NO_AUTO_UPDATE: "1" }, timeout: 120000 });
      try { const d = JSON.parse(r.out); return { outdated: new Map([...d.formulae, ...d.casks].map((x) => [x.name, x.current_version])) }; } catch { return { error: "brew outdated failed" }; }
    }),
    skills: (scope) => once(`skills ${scope}`, async () => {
      const r = await run("npx", ["--yes", "skills", "check", scope === "global" ? "-g" : "-p"], { cwd: project, env: { DISABLE_TELEMETRY: "1", NO_COLOR: "1" }, timeout: 180000 });
      return parseSkillsCheck(r.out);
    }),
    gitHead: (dir) => once(`head ${dir}`, async () => { const r = await run("git", ["-C", dir, "rev-parse", "HEAD"]); return r.code === 0 ? r.out.trim() : null; }),
  };
}

export function parseSkillsCheck(text) {
  const out = text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
  const names = (re) => new Set([...out.matchAll(re)].map((m) => m[1].trim()));
  if (!/Checking for skill updates/.test(out)) return { error: "`skills check` did not run" };
  return { outdated: names(/^\s*↑ (.+) has an update\s*$/gm), modified: names(/^\s*✎ (.+) has local changes\s*$/gm), failed: Number(out.match(/Failed to check (\d+)/)?.[1] || 0), text: out };
}

export function githubRepo(url) {
  const m = String(url || "").match(/github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[/#?].*)?$/);
  return m && m[1] !== "sponsors" ? `${m[1]}/${m[2]}` : null;
}

// Registries set in .npmrc: their packages are not public, so their names stay away from osv.dev.
function customRegistries(project) {
  const own = { scopes: new Set(), all: false };
  for (const f of [join(HOME, ".npmrc"), join(project, ".npmrc")]) {
    let text = "";
    try { text = readFileSync(f, "utf8"); } catch { continue; }
    for (const m of text.matchAll(/^\s*(?:(@[\w.-]+):)?registry\s*=\s*(\S+)/gm)) {
      if (/^["']?https:\/\/registry\.npmjs\.org/.test(m[2])) continue;
      if (m[1]) own.scopes.add(m[1]); else own.all = true;
    }
  }
  return own;
}

// Who installed a binary, from its real path.
export function installedBy(path) {
  let real = path;
  try { real = realpathSync(path); } catch {}
  const p = real.replace(/\\/g, "/");
  let m = p.match(/\/(?:Cellar|Caskroom)\/([^/]+)\/([^/]+)\//);
  if (m) return { manager: "brew", name: m[1], version: m[2] };
  m = p.match(/^(.*?\/node_modules\/((?:@[^/]+\/)?[^/]+))\//);
  if (m) return { manager: "npm", name: m[2], version: readJson(join(m[1], "package.json"))?.version };
  m = p.match(/^(.*\/(?:uv\/tools|pipx\/venvs)\/([^/]+))\//);
  if (m) return { manager: "pypi", name: m[2], version: distVersion(m[1], m[2]) };
  if (/^\/(usr\/)?s?bin\/|^\/System\/|^[A-Z]:\/Windows\//i.test(p)) return { manager: "os" };
  return { manager: null };
}
function distVersion(venv, name) {
  const norm = (s) => s.toLowerCase().replace(/[-_.]+/g, "-");
  const list = (d) => { try { return readdirSync(d); } catch { return []; } };
  for (const site of [...list(join(venv, "lib")).map((x) => join(venv, "lib", x, "site-packages")), join(venv, "Lib", "site-packages")]) {
    for (const e of list(site)) { const m = e.match(/^(.+)-([^-]+)\.dist-info$/); if (m && norm(m[1]) === norm(name)) return m[2]; }
  }
}

// ---------------------------------------------------------------- checks
export async function check(inv, look, { only = CATEGORIES, privateNames = [], registries = { scopes: new Set(), all: false } } = {}) {
  const agent = inv.agent.id, items = [];
  const want = (c) => only.includes(c);
  const add = (category, name, fields) => items.push({ id: `${agent}/${category}/${name}`, category, name, ...fields });
  const hidden = (name) => isPrivate(name, privateNames);

  // Status of a registry package. `current` is null when the newest version is fetched at each launch.
  async function packageStatus(ecosystem, name, current, channel = "latest") {
    const where = ecosystem === "npm" ? "npm" : "PyPI";
    if (hidden(name)) return { status: "unknown", why: "matches a private pattern, so it was not looked up", review: "check it against its own registry" };
    const info = await (ecosystem === "npm" ? look.npm(name) : look.pypi(name));
    if (info.missing) return { status: "stale", why: `${where} has no package ${name}`, review: "confirm it is not a private package before proposing removal" };
    if (info.error) return { status: "unknown", why: `${where}: ${info.error}` };
    const latest = info.tags[channel] ?? info.tags.latest;
    const repo = githubRepo(info.repo);
    const scope = name.startsWith("@") ? name.split("/")[0] : null;
    const isPublic = ecosystem !== "npm" || !(scope ? registries.scopes.has(scope) || registries.all : registries.all);
    const exact = current && isVersion(current) ? current : null;
    const effective = exact || (!current && isVersion(latest || "") ? latest : null);
    const [source, advisories] = await Promise.all([
      repo && isPublic ? look.archived(repo) : {},
      isPublic && effective ? look.advisories(ecosystem === "npm" ? "npm" : "PyPI", name, effective) : { ids: [] },
    ]);
    const base = { current: current || undefined, latest, security: advisories.ids?.length ? advisories.ids : undefined, securityUnchecked: advisories.error || !isPublic || undefined };
    const evidence = ecosystem === "npm" ? `https://www.npmjs.com/package/${name}` : `https://pypi.org/project/${name}/`;
    if (info.deprecated) return { ...base, status: "deprecated", why: `${where}: ${String(info.deprecated).slice(0, 300)}`, evidence, review: "find the replacement" };
    if (source.archived) return { ...base, status: "deprecated", why: `source repo ${repo} is archived`, evidence: `https://github.com/${repo}`, review: "find the replacement" };
    const order = exact ? compareVersions(exact, latest) : null;
    if (order !== null && order < 0) return { ...base, status: "update", why: base.security ? `${exact} has known vulnerabilities` : `${where} ${channel} is ${latest}`, evidence };
    if (base.security) return { ...base, status: "stale", why: "known vulnerabilities and no newer release on this channel", evidence: `https://osv.dev/vulnerability/${base.security[0]}` };
    if (exact && order === null) return { ...base, status: "unknown", why: `cannot order ${exact} and ${latest}`, evidence };
    return { ...base, status: "ok", why: exact ? `${where} ${channel} is ${latest}` : "resolves the newest version at launch", evidence };
  }
  async function brewStatus(name, version) {
    const b = await look.brew();
    if (b.error) return { status: "unknown", current: version, why: b.error };
    return b.outdated.has(name) ? { status: "update", current: version, latest: b.outdated.get(name), why: "brew outdated", evidence: `brew info ${name}` }
      : { status: "ok", current: version, why: "not in brew outdated (index as of the last brew update)" };
  }

  const jobs = [];
  const job = (category, fn) => { if (want(category)) jobs.push(fn()); };

  job("agent", async () => {
    const a = inv.agent, current = a.version?.match(/\d+\.\d+[\w.+-]*/)?.[0];
    const by = a.binaries?.[0] ? installedBy(expandHome(a.binaries[0])) : {};
    if (a.duplicateInstalls) add("agent", "duplicate-installs", { status: "stale", why: `several installs on PATH: ${a.binaries.join(", ")}`, review: "confirm they are separate installs, then choose one", needsUser: "choose" });
    if (!current) return add("agent", agent, { status: "unknown", why: "version not found", review: "use the agent's own version and update commands" });
    const s = by.manager === "brew" ? await brewStatus(by.name, by.version)
      : a.npmPackage ? await packageStatus("npm", a.npmPackage, current, a.updateChannel || "latest")
      : { status: "unknown", current, why: "no public version feed", review: "use the agent's own update command" };
    add("agent", agent, { ...s, needsUser: s.status === "update" ? "restart" : undefined });
  });

  for (const m of want("mcp") ? inv.mcpServers : []) job("mcp", async () => {
    const place = m.scope || (/^~/.test(m.source) && !m.source.startsWith(`${inv.project}/`) ? "" : "project");
    const name = `${m.name ?? m.source}${m.plugin ? ` (${m.plugin})` : place ? ` (${place})` : ""}`;
    const put = (fields) => add("mcp", name, { source: m.source, plugin: m.plugin, ...fields });
    if (m.error) return put({ status: "unknown", why: m.error, review: `read ${m.source} by hand` });
    if (m.secretInArgs) add("mcp", `${name}#secret`, { source: m.source, status: "stale", why: "a literal secret in its args", review: "move it to an env var or the agent's secret store", needsUser: "secret" });
    if (m.projectExists === false) return put({ status: "stale", why: "configured for a project folder that no longer exists" });
    if (m.commandOnPath === false) return put({ status: "stale", why: `${m.runs || m.command} not found` });
    if (m.url) {
      if (/^sse/.test(m.transport)) return put({ status: "deprecated", why: "HTTP+SSE transport", review: "confirm the provider offers streamable HTTP; if it does not, report OK" });
      return put({ status: "unknown", why: "remote server", review: "confirm it connects with the agent's MCP list command, and that the provider still publishes this endpoint" });
    }
    const l = m.launch || {};
    if (!l.package) return put({ status: "unknown", why: "could not work out what it launches", review: `read ${m.source} by hand` });
    if (l.registry === "npm" || l.registry === "pypi") {
      const tag = l.registry === "npm" && l.pinned && !isVersion(l.pinned);
      const s = await packageStatus(l.registry, l.package, tag || !l.pinned ? null : l.pinned, tag && l.pinned !== "<redacted>" ? l.pinned : "latest");
      return put({ package: l.package, constraint: l.constraint, ...s });
    }
    if (l.registry === "binary") return put(m.commandOnPath === true ? { status: "ok", why: "checked as a helper CLI", seeHelper: m.runs || m.command } : { status: "unknown", why: m.commandOnPath, review: "resolve the path by hand" });
    if (l.registry === "container") return put({ status: "unknown", package: l.package, current: l.pinned, why: "container image", review: "compare the tag or digest with the image's registry" });
    return put({ status: "unknown", package: l.package, why: `${l.registry} source`, review: "check the script or repo it runs" });
  });

  job("skills", async () => {
    const locked = new Map();
    for (const lock of inv.skillLocks) {
      const scope = /skills-lock\.json$/.test(lock.file) ? "project" : "global";
      const r = await look.skills(scope);
      for (const s of lock.skills) {
        if (s.dir) locked.set(s.dir, true);
        const modified = s.locallyModified === true || Boolean(r.modified?.has(s.name));
        const extra = { scope, source: s.source, ...(modified ? { locallyModified: true, needsUser: "choose" } : s.locallyModified === null ? { locallyModified: null } : {}) };
        const repo = s.sourceType === "github" && /^[\w.-]+\/[\w.-]+$/.test(s.source || "") && !hidden(s.source) ? s.source : null;
        const source = repo ? await look.archived(repo) : {};
        const put = (f) => items.push({ id: scope === "global" ? `skill/${s.name}` : `${inv.project}/skill/${s.name}`, category: "skills", name: s.name, ...extra, ...f });
        if (!s.dir) put({ status: "stale", why: "in the lock file but not installed" });
        else if (source.archived) put({ status: "deprecated", why: `source repo ${repo} is archived`, evidence: `https://github.com/${repo}`, review: "find the replacement" });
        else if (r.error) put({ status: "unknown", why: r.error });
        else if (r.outdated.has(s.name)) put({ status: "update", latest: "newer commit", why: modified ? "has an update, which would overwrite local edits" : "skills check reports an update" });
        else if (r.failed || r.text.includes(`• ${s.name}`)) put({ status: "unknown", why: "skills check could not check every skill", review: "read the output of `npx skills check`" });
        else put({ status: "ok", why: modified ? "no update; has local edits" : "skills check" });
      }
    }
    const byName = new Map();
    for (const s of inv.skills) {
      const real = (() => { try { return realpathSync(expandHome(s.dir)); } catch { return s.dir; } })();
      if (s.name) byName.set(s.name, (byName.get(s.name) || new Map()).set(real, s.dir));
      const put = (f) => items.push({ id: `skill-dir/${s.dir}`, category: "skills", name: s.name || s.dir, source: s.dir, ...f });
      if (s.brokenSymlink) put({ status: "stale", why: `broken symlink to ${s.symlinkTo}` });
      else if (s.nested?.length) put({ status: "ok", why: `folder of ${s.nested.length} synced skills` });
      else if (!s.hasSkillMd) put({ status: "stale", why: "no SKILL.md" });
      else if (!s.name || !s.descriptionChars) put({ status: "stale", why: "frontmatter lacks name or description" });
      else if (!locked.has(s.dir) && !locked.has(s.symlinkTo)) put({ status: "unknown", current: s.version, why: "not managed by the skills CLI", review: "compare with its source, or judge its content" });
    }
    for (const [name, dirs] of byName) if (dirs.size > 1) items.push({ id: `${agent}/skill-duplicate/${name}`, category: "skills", name, status: "stale", why: `installed separately in ${[...dirs.values()].join(" and ")}`, review: "choose which copy to keep", needsUser: "choose" });
  });

  for (const p of want("plugins") ? inv.plugins?.installed || [] : []) job("plugins", async () => {
    const at = p.id.lastIndexOf("@"), name = p.id.slice(0, at), market = p.id.slice(at + 1);
    const put = (f) => add("plugins", p.id, { enabled: p.enabled, ...f });
    const install = p.installs[0] || {}, current = install.version;
    if (p.installs.some((i) => i.filesMissing)) return put({ status: "stale", current, why: "its files are missing" });
    const dir = join(HOME, ".claude", "plugins", "marketplaces", market);
    const manifest = /^[\w.-]+$/.test(market) ? readJson(join(dir, ".claude-plugin", "marketplace.json")) : null;
    if (!manifest) return put({ status: "unknown", current, why: `marketplace ${market} has no local index`, review: "look for it in `claude plugin marketplace list`; stale only when absent there too" });
    const entry = manifest.plugins?.find((x) => x.name === name);
    if (!entry) return put({ status: "deprecated", current, why: manifest.renames?.[name] ? `renamed to ${manifest.renames[name]}` : `no longer listed in ${market}` });
    const src = entry.source, same = (sha) => sha.startsWith(install.gitCommitSha || "-");
    if (src?.sha) return put(same(src.sha) ? { status: "ok", current, why: "same commit as the marketplace" } : { status: "update", current, latest: src.sha.slice(0, 12), why: "the marketplace points to a newer commit" });
    const latest = entry.version || (typeof src === "string" ? readJson(join(dir, src, ".claude-plugin", "plugin.json"))?.version : null);
    if (latest) {
      const order = compareVersions(current, latest);
      return put({ current, latest, ...(order === null ? { status: "unknown", why: "cannot order the versions" } : order < 0 ? { status: "update", why: "newer in the marketplace" } : { status: "ok", why: "same as the marketplace" }) });
    }
    const head = typeof src === "string" ? await look.gitHead(dir) : null;
    if (!head || !install.gitCommitSha) return put({ status: "unknown", current, why: "the marketplace gives no version", review: "run the agent's plugin update command" });
    return put(same(head) ? { status: "ok", current, why: "same commit as the marketplace" } : { status: "update", current, latest: head.slice(0, 12), why: "the marketplace has newer commits" });
  });
  if (want("plugins")) {
    for (const id of inv.plugins?.enabledButNotInstalled || []) add("plugins", id, { status: "stale", why: "enabled in settings but not installed" });
    for (const m of inv.plugins?.marketplaces || []) {
      if (!inv.plugins.installed.some((p) => p.id.endsWith(`@${m.name}`))) add("plugins", `marketplace ${m.name}`, { status: "stale", why: "no installed plugins" });
      else if (daysOld(m.lastUpdated) > 1) add("plugins", `marketplace ${m.name}`, { status: "unknown", why: `index last refreshed ${String(m.lastUpdated).slice(0, 10)}`, review: "refresh it, then run this check again" });
    }
  }

  for (const x of want("helpers") ? inv.helperCommands : []) job("helpers", async () => {
    const put = (f) => items.push({ id: `helper/${x.bin || x.script}`, category: "helpers", name: x.bin || x.script, usedBy: x.usedBy, ...f });
    const found = x.bin ? x.onPath : x.exists;
    if (found === false) return put({ status: "stale", why: x.bin ? "not found, so whatever calls it fails" : "script does not exist" });
    if (found !== true) return put({ status: "unknown", why: found, review: "resolve the path by hand" });
    if (x.script) return put({ status: "ok", why: "script exists" });
    const by = installedBy(expandHome(x.path));
    if (by.manager === "os") return put({ status: "ok", why: "part of the operating system" });
    if (by.manager === "brew") return put({ installedBy: "brew", package: by.name, ...(await brewStatus(by.name, by.version)) });
    if ((by.manager === "npm" || by.manager === "pypi") && by.version && isNpmName(by.name)) return put({ installedBy: by.manager, package: by.name, ...(await packageStatus(by.manager, by.name, by.version)) });
    put({ status: "unknown", why: `unknown installer (${x.path})`, review: "use the tool's own version and update check" });
  });

  job("config", async () => {
    for (const f of inv.agent.settingsFiles) if (!f.parses) add("config", f.file, { status: "stale", why: "does not parse" });
    for (const m of inv.agent.models) add("config", `model ${m.model} (${m.source})`, { status: "unknown", why: "model setting", review: "compare with the provider's current model list; an alias such as `opus` is OK" });
    for (const f of inv.agent.instructionFiles) add("config", f, { status: "unknown", why: "instruction file", review: "read it for tools, paths, and commands that no longer exist" });
    for (const f of inv.leftoverFiles) {
      const date = f.modified || f.newest;
      add("config", f.file, daysOld(date) > 7 ? { status: "stale", why: `leftover file${f.count ? `s (${f.count})` : ""}, last changed ${date}` } : { status: "ok", why: "changed in the last 7 days" });
    }
    const old = (inv.keepupBackups || []).filter((b) => daysOld(b.modified) > 30);
    if (old.length) items.push({ id: "backups/old", category: "config", name: "old keepup backups", status: "stale", why: `older than 30 days: ${old.map((b) => b.dir).join(", ")}`, review: "delete for good once approved; they can hold credentials" });
  });

  await Promise.all(jobs);
  for (const x of items) {
    const major = (v) => String(v).match(/^(\d+)\./)?.[1];
    if (x.status === "update" && x.category !== "agent" && major(x.current) && major(x.latest) && major(x.current) !== major(x.latest)) x.review ??= "major version: read the changelog for breaking changes";
  }
  return items.sort((a, b) => CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(b.category) || a.id.localeCompare(b.id));
}

export function report(inv, items, decisions) {
  const counts = { deprecated: 0, stale: 0, update: 0, ok: 0, unknown: 0, decided: 0 };
  const out = { agent: inv.agent.id, project: inv.project, checked: items.length, counts, findings: [], unknown: [], decided: [], ok: [] };
  for (const item of items) {
    const decision = Object.hasOwn(decisions, item.id) ? decisions[item.id] : null;
    const covered = item.status !== "ok" && coveredBy(item, decision);
    if (covered) { counts.decided++; out.decided.push({ id: item.id, decision: covered, reason: decision.reason }); continue; }
    counts[item.status]++;
    if (item.status === "ok") out.ok.push(`${item.id}${item.current ? ` ${item.current}` : ""}`);
    else (item.status === "unknown" ? out.unknown : out.findings).push(decision ? { ...item, earlierDecision: decision.action } : item);
  }
  return out;
}

async function main(argv) {
  const only = option(argv, "--only")?.split(",").map((x) => x.trim()) || CATEGORIES;
  const bad = only.filter((x) => !CATEGORIES.includes(x));
  if (bad.length) throw new Error(`unknown --only value: ${bad.join(", ")}; use ${CATEGORIES.join(",")}`);
  const saved = loadDecisions();
  const inv = loadInventory(argv);
  const project = expandHome(inv.project);
  const items = await check(inv, networkLookups(existsSync(project) ? project : HOME), { only, privateNames: saved.private, registries: customRegistries(project) });
  process.stdout.write(JSON.stringify(report(inv, items, saved.decisions), null, 2) + "\n");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2)).catch((e) => { process.stderr.write(`keepup check: ${e.message}\n`); process.exitCode = 2; });
