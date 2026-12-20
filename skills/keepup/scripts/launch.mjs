// Reads command lines from agent config: what they launch, and what of them is safe to print.
// Printing is default-deny: a value is shown only when it is recognised as harmless, everything else is <redacted>.
import { existsSync } from "node:fs";
import { basename } from "node:path";

export const REDACTED = "<redacted>";
const SECRET_NAME = /key|token|secret|passw|passphrase|pwd|auth|bearer|cred|cookie|session|signature|(^|[-_])(pat|pass|pin|dsn)$/i;
const TOKEN_PREFIX = /^(sk-|ctx7sk-|gh[opsu]_|github_pat_|glpat-|xox[abpr]-|AKIA|AIza|ya29\.|eyJ)/;
// A reference to a variable is not the secret itself.
const REF = /^(\$\{(env:)?[A-Za-z_]\w*\}|\$env:[A-Za-z_]\w*|\$[A-Z_][A-Z0-9_]*|\{env:[A-Za-z_]\w*\}|%[A-Za-z_]\w*%)$/;
const REFS = /\$\{(env:)?[A-Za-z_]\w*\}|\$env:[A-Za-z_]\w*|\$[A-Z_][A-Z0-9_]*|\{env:[A-Za-z_]\w*\}|%[A-Za-z_]\w*%/g;
const ASSIGN = /^([A-Za-z_]\w*)=([\s\S]*)$/;
const SAFE_WORDS = new Set(["run", "exec", "x", "dlx", "tool", "serve", "server", "start", "mcp", "stdio", "http", "sse", "gateway", "npx", "bunx", "uvx", "uv", "node", "docker", "/c", "/d", "/s", "--", "true", "false"]);
const NPM_NAME = /^(@[\w.-]+\/)?[\w.-]+$/;

// "npx.cmd" → "npx", "C:\\...\\uvx.exe" → "uvx"
export const cmdName = (c) => basename(String(c).replace(/\\/g, "/")).replace(/\.(cmd|exe|bat|ps1)$/i, "").toLowerCase();

const opaque = (s) => TOKEN_PREFIX.test(s) || /^[A-Za-z0-9+/=]{32,}$/.test(s) ||
  s.split(/[-_.:@\\/]/).some((x) => x.length >= 16 && /\d/.test(x) && /[a-z]/i.test(x));
const isFlag = (s) => /^--?[A-Za-z]/.test(s);

// ---------------------------------------------------------------- printing
export function redactUrl(u) {
  if (REF.test(u)) return u;
  let url;
  try { url = new URL(u); } catch { return REDACTED; }
  if (!/^https?:$/.test(url.protocol)) return `${url.protocol}//${REDACTED}`;
  const host = url.hostname.split(".").map((l) => (opaque(l) ? REDACTED : l)).join(".");
  // Some providers put the token in the path, so only plain lowercase words and version numbers are shown.
  const plain = (x) => x === "" || /^v\d+(\.\d+)?$/.test(x) || (/^[a-z]+([-_.][a-z]+)*$/.test(x) && x.split(/[-_.]/).every((w) => w.length <= 16));
  const path = url.pathname.split("/").map((x) => (plain(x) ? x : REDACTED)).join("/");
  return `${url.protocol}//${host}${url.port ? `:${url.port}` : ""}${path}${url.search ? `?${REDACTED}` : ""}`;
}

// For source repositories: the path is the evidence, so drop only credentials and the query.
export const stripCredentials = (u) => (typeof u === "string" ? u.replace(/\/\/[^/@]*@/, `//${REDACTED}@`).replace(/[?#].*$/s, "") : u);

const pathShaped = (s) => /^((~|\.{1,2})?[\\/]|[A-Za-z]:[\\/])/.test(s) && !/[=@\n]|:\/\//.test(s) && !s.split(/[\\/]/).some(opaque);

// An executable or script path, as printed.
export function showCommand(c) {
  const s = String(c);
  if (/:\/\//.test(s)) return redactUrl(s);
  if (existsSync(s)) return s;
  return !s.includes("=") && !opaque(s) && /^[\w@.+~:\\/${}%-]+$/.test(s) ? s : REDACTED;
}

// Returns the printable args, and whether any of them carries a literal secret. `visible` holds the index of the package.
export function redactArgs(args, visible = -1) {
  let secret = false;
  const literal = (v) => { if (v.replace(REFS, "").replace(/\b(bearer|basic|token)\b/gi, "").trim()) secret = true; };
  const out = args.map((x, i) => {
    const prev = i > 0 && isFlag(args[i - 1]) && !args[i - 1].includes("=") ? args[i - 1] : "";
    if (i === visible) return /:\/\//.test(x) ? stripCredentials(x) : x;
    if (REF.test(x)) return x;
    if (/^(-H|--headers?)$/.test(prev)) {
      const m = x.match(/^([A-Za-z][\w-]{0,40})\s*[:=]([\s\S]*)$/);
      literal(m ? m[2] : x);
      return m && !opaque(m[1]) ? `${m[1]}: ${REDACTED}` : REDACTED;
    }
    if (prev && SECRET_NAME.test(prev)) { literal(x); return REDACTED; }
    const flag = x.match(/^(--?[A-Za-z][\w.-]*)=([\s\S]*)$/);
    if (flag) {
      const inner = flag[2].match(ASSIGN);
      if (SECRET_NAME.test(flag[1]) || opaque(flag[2])) literal(flag[2]);
      else if (inner && SECRET_NAME.test(inner[1])) literal(inner[2]);
      return `${opaque(flag[1]) ? REDACTED : flag[1]}=${REF.test(flag[2]) || SAFE_WORDS.has(flag[2]) ? flag[2] : REDACTED}`;
    }
    if (SAFE_WORDS.has(x) || /^-[A-Za-z]{1,3}$/.test(x) || (/^--[A-Za-z][\w.-]*$/.test(x) && !opaque(x.slice(2)))) return x;
    const env = x.match(ASSIGN);
    // Padding in base64 looks like an assignment; require an env-style name and a real value.
    if (env && !/^=?$/.test(env[2]) && !opaque(env[1]) && (/^(-e|--env)$/.test(prev) || /^[A-Z][A-Z0-9_]*$/.test(env[1]))) {
      if (SECRET_NAME.test(env[1]) || opaque(env[2])) literal(env[2]);
      return `${env[1]}=${REF.test(env[2]) ? env[2] : REDACTED}`;
    }
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(x)) { if (/\/\/[^/]*@/.test(x)) secret = true; return redactUrl(x); }
    if (pathShaped(x)) return x;
    if (opaque(x) || /^Bearer\s/i.test(x)) literal(x);
    return REDACTED;
  });
  return { args: out, secret };
}

// ---------------------------------------------------------------- command lines
const PREFIX_WORDS = new Set(["if", "elif", "while", "until", "then", "do", "else", "!", "{", "exec", "nohup", "time", "command", "builtin", "sudo"]);
const BUILTINS = new Set(["cd", "pushd", "popd", "export", "set", "unset", "source", ".", "echo", "printf", "test", "[", "[[", "true", "false", "exit", "return", "read", "for", "case", "fi", "done", "esac", "}", ":", "trap", "shift", "eval", "local", "wait", "sleep"]);

// The commands a shell line runs, as [{ command, args }]; assignments, builtins, and redirects are dropped.
export function commandsIn(line) {
  let text = String(line), before;
  do { before = text; text = text.replace(/\$\([^()]*\)|`[^`]*`/g, () => "$SUBSTITUTION"); } while (text !== before);
  const segments = [[]];
  let word = null, quote = "";
  const endWord = () => { if (word !== null) segments.at(-1).push(word); word = null; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i], n = text[i + 1];
    if (quote) {
      if (c === "\\" && quote === '"' && n === '"') { word += n; i++; } else if (c === quote) quote = ""; else word += c;
    } else if (c === '"' || c === "'") { quote = c; word ??= ""; }
    else if (c === "\\" && n === " ") { word = (word ?? "") + " "; i++; }
    else if (c === ";" || c === "|" || c === "\n" || (c === "&" && text[i - 1] !== ">" && n !== ">")) { endWord(); segments.push([]); }
    else if (/\s/.test(c)) endWord();
    else if (word === null && c === "(") continue;
    else word = (word ?? "") + c;
  }
  endWord();
  return segments.flatMap((words) => {
    let w = words;
    while (w.length && (PREFIX_WORDS.has(w[0]) || ASSIGN.test(w[0]) || /^\d*[<>]/.test(w[0]))) w = w.slice(1);
    return w.length && w[0] && !BUILTINS.has(w[0]) && !w[0].endsWith(")") ? [{ command: w[0], args: w.slice(1) }] : [];
  });
}

// The shell line passed to `sh -c "..."` or `cmd /c "..."`, or null.
function innerLine(command, args) {
  const name = cmdName(command);
  if (["sh", "bash", "zsh", "dash"].includes(name)) {
    const i = args.findIndex((x) => /^-[a-z]*c$/.test(x));
    return i > -1 ? args[i + 1] ?? null : null;
  }
  if (name === "cmd") {
    const i = args.findIndex((x) => /^\/[ck]$/i.test(x));
    return i > -1 && args.length === i + 2 && /\s/.test(args[i + 1]) ? args[i + 1] : null;
  }
  return null;
}

// Peels `env A=b`, `cmd /c`, and `sh -c` off a command. `offset` is where its args start in the original args, or null
// when they came out of a shell line.
export function unwrap(command, args = []) {
  let cmd = String(command), a = args.map(String), offset = 0;
  for (let depth = 0; depth < 5; depth++) {
    const line = depth === 0 && !a.length && /\s/.test(cmd) && !existsSync(cmd) ? cmd : innerLine(cmd, a);
    if (line !== null) {
      const first = commandsIn(line)[0];
      if (!first) break;
      cmd = first.command; a = first.args; offset = null;
      continue;
    }
    let i = 0;
    if (cmdName(cmd) === "env") {
      while (i < a.length && (ASSIGN.test(a[i]) || a[i].startsWith("-"))) i += /^(-u|--unset|-C|--chdir)$/.test(a[i]) ? 2 : 1;
    } else if (cmdName(cmd) === "cmd") {
      while (i < a.length && /^\/[a-z]$/i.test(a[i])) i++;
    } else break;
    if (i >= a.length) break;
    cmd = a[i]; a = a.slice(i + 1);
    if (offset !== null) offset += i + 1;
  }
  return { command: cmd, args: a, offset };
}

const INTERPRETERS = new Set(["bash", "sh", "zsh", "dash", "node", "python", "python3", "py", "bun", "deno", "powershell", "pwsh"]);

// Every executable a hook or status line calls, as [{ bin, script }], unprinted.
export function executablesIn(line, depth = 0) {
  return commandsIn(line).flatMap(({ command, args }) => {
    const inner = innerLine(command, args);
    if (inner !== null && depth < 5) return executablesIn(inner, depth + 1);
    const u = unwrap(command, args);
    const nested = innerLine(u.command, u.args);
    if (nested !== null && depth < 5) return executablesIn(nested, depth + 1);
    return [{ bin: u.command, script: INTERPRETERS.has(cmdName(u.command)) ? scriptOf(u.command, u.args)?.value ?? null : null }];
  });
}

// The script an interpreter runs: { index, value }, or null for inline code and modules.
function scriptOf(command, args) {
  const name = cmdName(command);
  for (let i = 0; i < args.length; i++) {
    const x = args[i];
    if (/^(-e|-p|-c|-m|--eval|--print|-command|-encodedcommand)$/i.test(x)) return null;
    if (/^(-r|--require|--import|--loader|--experimental-loader|--env-file|-W|-X|-executionpolicy)$/i.test(x)) { i++; continue; }
    if (x.startsWith("-")) continue;
    if ((name === "bun" || name === "deno") && x === "run") continue;
    return { index: i, value: x };
  }
  return null;
}

// ---------------------------------------------------------------- packages
const NPX_BOOL = new Set(["-y", "--yes", "-q", "--quiet", "--no", "--no-install", "--bun", "--silent", "-s", "--verbose", "--prefer-offline", "--prefer-online", "--offline", "--ignore-scripts", "--ignore-existing"]);
const NPX_VALUE = new Set(["--registry", "--cache", "--userconfig", "--prefix", "-w", "--workspace", "--loglevel", "--node-arg", "-n", "--allow-build"]);
const UV_BOOL = new Set(["-q", "--quiet", "-v", "--verbose", "--offline", "-n", "--no-cache", "--isolated", "--refresh", "-U", "--upgrade", "--native-tls", "--system-certs", "--no-config", "--no-progress", "--no-python-downloads", "--managed-python", "--no-managed-python", "--reinstall", "--no-build", "--no-binary", "--frozen", "--locked", "--no-project", "--no-sync", "--no-dev", "--active", "--all-extras", "--exact", "--no-env-file", "--no-index"]);
const UV_VALUE = new Set(["--with", "--with-editable", "--with-requirements", "-w", "-p", "--python", "--directory", "--project", "--cache-dir", "--config-file", "--index", "--default-index", "-i", "--index-url", "--extra-index-url", "-f", "--find-links", "--refresh-package", "-P", "--upgrade-package", "--env-file", "--extra", "--group", "--prerelease", "--resolution", "--link-mode", "--color", "-c", "--constraints", "--constraint", "--overrides", "--override", "--exclude-newer", "--allow-insecure-host", "--python-preference", "--index-strategy", "--keyring-provider"]);
const DOCKER_BOOL = /^(-[itdPq]+|--(rm|init|privileged|read-only|interactive|tty|detach|publish-all|quiet|no-healthcheck|oom-kill-disable|sig-proxy|disable-content-trust|debug|tls|tlsverify|replace))$/;

// Index of the first positional arg, or -1 when there is none or an unknown flag makes it a guess: guessing could name
// (and print) a flag's value as the package.
function positional(args, from, bool, value) {
  for (let i = from; i < args.length; i++) {
    const x = args[i];
    if (x === "--") return i + 1 < args.length ? i + 1 : -1;
    if (!x.startsWith("-")) return i;
    if (x.includes("=") || bool(x)) continue;
    if (value(x) || SECRET_NAME.test(x)) { i++; continue; }
    return -1;
  }
  return -1;
}

const isGit = (s) => /^(git\+|git:|https?:|ssh:|github:|gitlab:|bitbucket:)/.test(s);
const safeVersion = (v) => (/^[\w.+~^*!-]+$/.test(v) && !opaque(v) ? v : REDACTED);

function npmSpec(spec) {
  if (isGit(spec)) return { registry: "git", package: stripCredentials(spec), pinned: null };
  const at = spec.lastIndexOf("@");
  const name = at > 0 ? spec.slice(0, at) : spec;
  if (/^[./~]/.test(spec) || !NPM_NAME.test(name) || opaque(name)) return null;
  const version = at > 0 ? spec.slice(at + 1) : null;
  if (version && /^[<>=]/.test(version)) return { registry: "npm", package: name, pinned: null, constraint: /^[\w.<>=| -]+$/.test(version) ? version : REDACTED };
  return { registry: "npm", package: name, pinned: version ? safeVersion(version) : null };
}

function pypiSpec(spec) {
  const git = spec.match(/^(?:[\w.-]+\s*@\s*)?((?:git\+|https?:).*)$/);
  if (git) return { registry: "git", package: stripCredentials(git[1]), pinned: null };
  const m = spec.match(/^([A-Za-z0-9][\w.-]*)(?:\[[\w.,\s-]*\])?\s*(.*)$/);
  if (!m || opaque(m[1])) return null;
  const pin = m[2].match(/^(?:===?|@)\s*([\w.+!*-]+)$/);
  if (pin) return { registry: "pypi", package: m[1], pinned: safeVersion(pin[1]) };
  if (!m[2]) return { registry: "pypi", package: m[1], pinned: null };
  return /^[<>~!=][\w.,<>=!~*+ -]*$/.test(m[2]) ? { registry: "pypi", package: m[1], pinned: null, constraint: m[2] } : null;
}

function imageSpec(image) {
  if (!/^[\w./:@-]+$/.test(image)) return null;
  const [ref, digest] = image.split("@");
  const [name, tag] = ref.split(/:(?=[^/]+$)/);
  return { registry: "container", package: name, pinned: digest || tag || "latest", tag: digest ? tag : undefined };
}

// What an unwrapped command launches: { registry, package, pinned, constraint?, index }, `index` being the package's
// place in `args`. `package: null` means it could not be worked out; read the config by hand.
export function launchInfo(command, args) {
  const cmd = cmdName(command);
  const found = (registry, index, parse) => {
    const info = index > -1 && args[index] !== undefined ? parse(args[index]) : null;
    return info ? { ...info, index } : { registry, package: null, pinned: null, index: -1 };
  };
  const flagged = (names, from, to) => {
    for (let i = from; i < to; i++) if (names.includes(args[i])) return i + 1;
    return -1;
  };

  const npmFrom = ["npx", "bunx", "pnpx"].includes(cmd) ? 0
    : ["pnpm", "yarn"].includes(cmd) && args[0] === "dlx" ? 1
    : cmd === "npm" && ["exec", "x"].includes(args[0]) ? 1
    : cmd === "bun" && args[0] === "x" ? 1 : -1;
  if (npmFrom > -1) {
    const pkgFlag = (x) => x === "-p" || x === "--package";
    const first = positional(args, npmFrom, (x) => NPX_BOOL.has(x), (x) => NPX_VALUE.has(x) || pkgFlag(x));
    const named = flagged(["-p", "--package"], npmFrom, first > -1 ? first : args.length);
    if (named > -1) return found("npm", named, npmSpec);
    const inline = args.findIndex((x, i) => i >= npmFrom && (first < 0 || i < first) && x.startsWith("--package="));
    if (inline > -1) return { registry: "npm", package: null, pinned: null, ...npmSpec(args[inline].slice(10)), index: -1 };
    return found("npm", first, npmSpec);
  }

  if (cmd === "uvx" || cmd === "uv") {
    const bool = (x) => UV_BOOL.has(x), value = (x) => UV_VALUE.has(x) || x === "--from";
    let from = 0;
    if (cmd === "uv") {
      const sub = positional(args, 0, bool, value);
      if (args[sub] === "run") {
        const module = flagged(["-m", "--module"], sub, args.length);
        const target = positional(args, sub + 1, bool, value);
        return module > -1 && (target < 0 || module <= target) ? { registry: "script", package: null, pinned: null, index: -1 } : script(target);
      }
      if (args[sub] !== "tool") return { registry: "binary", package: "uv", pinned: null, index: -1 };
      from = positional(args, sub + 1, bool, value) + 1;
      if (args[from - 1] !== "run") return { registry: "binary", package: "uv", pinned: null, index: -1 };
    }
    const first = positional(args, from, bool, value);
    const named = flagged(["--from"], from, first > -1 ? first : args.length);
    return found("pypi", named > -1 ? named : first, pypiSpec);
  }

  if (cmd === "pipx" && args[0] === "run") {
    const first = positional(args, 1, (x) => ["--no-cache", "--quiet", "-q", "--verbose", "-v"].includes(x), (x) => ["--spec", "--python", "--pip-args", "--index-url", "-i"].includes(x));
    const named = flagged(["--spec"], 1, first > -1 ? first : args.length);
    return found("pypi", named > -1 ? named : first, pypiSpec);
  }

  if (cmd === "docker" || cmd === "podman") {
    // Every docker flag that is not boolean takes a value.
    const sub = positional(args, 0, (x) => DOCKER_BOOL.test(x), () => true);
    const run = args[sub] === "container" ? sub + 1 : sub;
    if (args[run] !== "run") return { registry: "binary", package: cmd, pinned: null, index: -1 };
    return found("container", positional(args, run + 1, (x) => DOCKER_BOOL.test(x), () => true), imageSpec);
  }

  if (["node", "python", "python3", "py", "bun", "deno"].includes(cmd)) return script(scriptOf(command, args)?.index ?? -1);
  const shown = showCommand(cmd);
  return { registry: "binary", package: shown === REDACTED ? null : shown, pinned: null, index: -1 };

  function script(index) {
    const value = args[index];
    const ok = value !== undefined && (pathShaped(value) || /^[\w.\\/-]+$/.test(value)) && !opaque(value);
    return { registry: "script", package: ok ? value : null, pinned: null, index: ok ? index : -1 };
  }
}
