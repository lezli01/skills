#!/usr/bin/env node
// What the user decided about earlier findings, kept in ~/.keepup.json for all projects and agents.
// Usage:
//   node decisions.mjs list
//   node decisions.mjs ignore <id> [--status deprecated] [--security ID,ID] [--reason "..."]
//   node decisions.mjs pin    <id> --version <installed version>  [--security ...] [--status ...] [--reason "..."]
//   node decisions.mjs snooze <id> --version <offered version>    [--security ...] [--status ...] [--reason "..."]
//   node decisions.mjs clear  <id>
//   node decisions.mjs private <pattern>      never send package names matching it (e.g. "@acme/*") to public services
//   node decisions.mjs unprivate <pattern>
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { HOME, option } from "./common.mjs";

const FILE = join(HOME, ".keepup.json");

// Throws on an unreadable file: going on without it could send a private name to a public registry.
export function loadDecisions() {
  if (!existsSync(FILE)) return { version: 1, private: [], decisions: {} };
  let data;
  try { data = JSON.parse(readFileSync(FILE, "utf8")); } catch { throw new Error("~/.keepup.json is not valid JSON; fix or remove it"); }
  const object = (x) => x && typeof x === "object" && !Array.isArray(x);
  if (!object(data) || !Array.isArray(data.private ?? []) || !object(data.decisions ?? {})) throw new Error("~/.keepup.json has an unexpected shape; fix or remove it");
  return { ...data, version: 1, private: data.private ?? [], decisions: data.decisions ?? {} };
}

function save(data) {
  const tmp = `${FILE}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
  renameSync(tmp, FILE);
}

export const isPrivate = (name, patterns) => patterns.some((p) => new RegExp(`^${String(p).split("*").map((x) => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`).test(name));

// Whether a decision still covers an item: "ignored" | "pinned" | "snoozed" | null. News the user had not seen when
// deciding, a deprecation or a security advisory, always shows again.
export function coveredBy(item, decision) {
  if (!decision) return null;
  const seen = new Set(decision.security || []);
  if ((item.security || []).some((id) => !seen.has(id))) return null;
  if (item.status === "deprecated" && decision.status !== "deprecated") return null;
  if (decision.action === "ignore") return "ignored";
  if (item.status !== "update") return null;
  if (decision.action === "pin") return decision.version === item.current ? "pinned" : null;
  if (decision.action === "snooze") return decision.version === item.latest ? "snoozed" : null;
  return null;
}

function main([action, id, ...rest]) {
  const data = loadDecisions();
  if (action === "list") return process.stdout.write(JSON.stringify(data, null, 2) + "\n");
  if (!id || id.startsWith("--") || ["__proto__", "constructor"].includes(id)) throw new Error("missing <id>");
  if (action === "private") data.private = [...new Set([...data.private, id])];
  else if (action === "unprivate") data.private = data.private.filter((x) => x !== id);
  else if (action === "clear") {
    if (!data.decisions[id]) throw new Error(`no decision stored for ${id}`);
    delete data.decisions[id];
  } else if (["ignore", "pin", "snooze"].includes(action)) {
    const version = option(rest, "--version");
    if (action !== "ignore" && !version) throw new Error(`${action} needs --version`);
    data.decisions[id] = {
      action, version, status: option(rest, "--status"),
      security: option(rest, "--security")?.split(",").filter(Boolean),
      reason: option(rest, "--reason"), date: new Date().toISOString().slice(0, 10),
    };
  } else throw new Error("usage: decisions.mjs list | ignore|pin|snooze|clear <id> | private|unprivate <pattern>");
  save(data);
  process.stdout.write(`saved: ${action} ${id}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(process.argv.slice(2)); } catch (e) { process.stderr.write(`keepup decisions: ${e.message}\n`); process.exitCode = 2; }
}
