// Small TOML reader for agent config files: tables, arrays of tables, dotted and quoted keys, multi-line arrays, inline
// tables, and every string form. Numbers and dates that are not plain JSON numbers stay strings.
// Throws on invalid input; messages carry a line number only, never file content (it may hold secrets).
export function parseToml(text) {
  const s = String(text).replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  let i = 0;
  const fail = () => { throw new Error(`invalid TOML at line ${s.slice(0, i).split("\n").length}`); };
  const table = () => Object.create(null);
  const isTable = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  const root = table();

  const blanks = () => { while (s[i] === " " || s[i] === "\t") i++; };
  const comment = () => { if (s[i] === "#") while (i < s.length && s[i] !== "\n") i++; };
  const space = () => { for (;;) { const at = i; while (/\s/.test(s[i] ?? "")) i++; comment(); if (i === at) return; } };
  const endOfLine = () => { blanks(); comment(); if (i < s.length && s[i] !== "\n") fail(); i++; };

  function escape() {
    const c = s[i++];
    const simple = { b: "\b", t: "\t", n: "\n", f: "\f", r: "\r", e: "\x1b", '"': '"', "\\": "\\" };
    if (c in simple) return simple[c];
    const width = { x: 2, u: 4, U: 8 }[c];
    const hex = width && s.slice(i, i + width);
    if (!hex || hex.length !== width || !/^[0-9a-fA-F]+$/.test(hex) || parseInt(hex, 16) > 0x10ffff) fail();
    i += width;
    return String.fromCodePoint(parseInt(hex, 16));
  }

  function string() {
    const q = s[i];
    const multi = s.startsWith(q.repeat(3), i);
    i += multi ? 3 : 1;
    if (multi && s[i] === "\n") i++;
    let out = "";
    for (;;) {
      if (i >= s.length) fail();
      if (multi ? s.startsWith(q.repeat(3), i) : s[i] === q) {
        i += multi ? 3 : 1;
        // Up to two quotes may sit directly before the closing delimiter.
        while (multi && s[i] === q) { out += q; i++; }
        return out;
      }
      if (!multi && s[i] === "\n") fail();
      if (q === '"' && s[i] === "\\") {
        i++;
        const fold = multi && /^[ \t]*\n\s*/.exec(s.slice(i));
        if (fold) i += fold[0].length; else out += escape();
      } else out += s[i++];
    }
  }

  function key() {
    const path = [];
    for (;;) {
      blanks();
      if (s[i] === '"' || s[i] === "'") path.push(string());
      else {
        const m = /^[A-Za-z0-9_-]+/.exec(s.slice(i, i + 256));
        if (!m) fail();
        path.push(m[0]);
        i += m[0].length;
      }
      blanks();
      if (s[i] !== ".") return path;
      i++;
    }
  }

  // Walks to the table at `path`, creating it; an array of tables resolves to its last element.
  function descend(from, path) {
    let t = from;
    for (const k of path) {
      let next = (t[k] ??= table());
      if (Array.isArray(next)) next = next.at(-1);
      if (!isTable(next)) fail();
      t = next;
    }
    return t;
  }

  function assign(target) {
    const path = key();
    if (s[i++] !== "=") fail();
    const t = descend(target, path.slice(0, -1));
    const last = path.at(-1);
    if (last in t) fail();
    blanks();
    t[last] = value();
  }

  function value() {
    const c = s[i];
    if (c === '"' || c === "'") return string();
    if (c === "[") {
      i++;
      const out = [];
      for (;;) {
        space();
        if (s[i] === "]") { i++; return out; }
        out.push(value());
        space();
        if (s[i] === ",") i++; else if (s[i] !== "]") fail();
      }
    }
    if (c === "{") {
      i++;
      const out = table();
      for (;;) {
        space();
        if (s[i] === "}") { i++; return out; }
        assign(out);
        space();
        if (s[i] === ",") i++; else if (s[i] !== "}") fail();
      }
    }
    const m = /^[^\s,\]}#]+/.exec(s.slice(i, i + 256));
    if (!m) fail();
    i += m[0].length;
    if (m[0] === "true" || m[0] === "false") return m[0] === "true";
    if (!/^[+-]?(\d|inf$|nan$)/.test(m[0])) fail();
    const n = Number(m[0].replace(/_/g, ""));
    return Number.isFinite(n) ? n : m[0];
  }

  let current = root;
  for (;;) {
    space();
    if (i >= s.length) return root;
    if (s[i] === "[") {
      const array = s[i + 1] === "[";
      i += array ? 2 : 1;
      const path = key();
      if (!s.startsWith(array ? "]]" : "]", i)) fail();
      i += array ? 2 : 1;
      if (array) {
        const list = (descend(root, path.slice(0, -1))[path.at(-1)] ??= []);
        if (!Array.isArray(list)) fail();
        list.push(current = table());
      } else current = descend(root, path);
    } else assign(current);
    endOfLine();
  }
}
