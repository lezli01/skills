import assert from "node:assert/strict";
import { test } from "node:test";
import { parseToml } from "./toml.mjs";

const plain = (text) => JSON.parse(JSON.stringify(parseToml(text)));

test("parses the TOML that agent configs use", () => {
  assert.deepEqual(plain(`
a.b = 1_000 # comment
"q.k" = 'C:\\raw\\path'
s = "tab\\t\\u00e9 # not a comment"
m = """
one \\
   two"""
when = 2026-01-02T03:04:05Z
list = [ [1, 2], ["x", ], # nested
]
in = { x = true, y.z = "w" }
[t."a.b"]
k = false
[[arr]]
n = 1
[arr.sub]
v = 2
[[arr]]
n = 2
`), {
    a: { b: 1000 }, "q.k": "C:\\raw\\path", s: "tab\té # not a comment", m: "one two", when: "2026-01-02T03:04:05Z",
    list: [[1, 2], ["x"]], in: { x: true, y: { z: "w" } }, t: { "a.b": { k: false } },
    arr: [{ n: 1, sub: { v: 2 } }, { n: 2 }],
  });
  assert.deepEqual(plain("a = 1\r\nb = 2\r\n"), { a: 1, b: 2 });
});

test("rejects invalid input without echoing it", () => {
  for (const bad of ['a = "SEKRET', "a = [1, 2", "a = SEKRET", "a 1", "[t", "a = 1 b = 2", "a = 1\na = 2", "a = {x = 1"])
    assert.throws(() => parseToml(bad), (e) => /^invalid TOML at line \d+$/.test(e.message), bad);
});

test("keeps __proto__ an ordinary key", () => {
  parseToml("[__proto__]\npolluted = true");
  assert.equal({}.polluted, undefined);
});
