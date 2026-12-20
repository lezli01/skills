// Runs a copy of validate-skills.mjs inside a throwaway repo.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "validate-skills.mjs");

function validate(description) {
  const root = mkdtempSync(join(tmpdir(), "validate-skills-"));
  try {
    for (const d of ["scripts", "skills/demo"]) mkdirSync(join(root, d), { recursive: true });
    copyFileSync(SCRIPT, join(root, "scripts", "validate-skills.mjs"));
    writeFileSync(join(root, "README.md"), "[demo](skills/demo/)\n");
    writeFileSync(join(root, "skills/demo/README.md"), "# demo\n");
    writeFileSync(join(root, "skills/demo/SKILL.md"), `---\nname: demo\ndescription: ${description}\nlicense: MIT\n---\n`);
    const r = spawnSync(process.execPath, [join(root, "scripts", "validate-skills.mjs")], { encoding: "utf8" });
    return { ok: r.status === 0, err: r.stderr };
  } finally { rmSync(root, { recursive: true, force: true }); }
}
const lines = (n) => Array(n).fill("  " + "x".repeat(99)).join("\n");

test("measures the whole description, however it is wrapped", () => {
  for (const start of ["Text", ">", "|", ">-", '"Text']) {
    const end = start.startsWith('"') ? '"' : "";
    assert.equal(validate(`${start}\n${lines(5)}${end}`).ok, true, start);
    assert.match(validate(`${start}\n${lines(11)}${end}`).err, /exceeds 1024 characters/, start);
  }
});

test("rejects a block description with no text", () => {
  assert.match(validate(">").err, /missing `description`/);
});
