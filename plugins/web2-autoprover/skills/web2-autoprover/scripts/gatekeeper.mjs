#!/usr/bin/env node
// The gatekeeper. It takes nothing from the agent that wrote the checks: no
// run status, no commentary. It reads the frozen property statements, the
// property-to-check mapping, and the results of a run the orchestrator made
// itself, and says per property whether the result is what was claimed.
//
//   node gatekeeper.mjs freeze --properties <a.properties.json> [<b.properties.json> ...]
//                              --lock <properties.lock.json>
//                              [--reviewed-by-user] [--amend "<reason>"]
//
//     Records a hash of each property file's statements (title, sort,
//     description). Run by the orchestrator once, at the end of Phase 4.
//     A file already in the lock is refused when its statements changed, and
//     a new file is refused once anything is frozen, unless --amend gives the
//     reason, which is appended to the lock's log.
//
//   node gatekeeper.mjs verify --properties <slug>.properties.json
//                              --checks <slug>.property_checks.json
//                              --results <runner-results.json>
//                              --lock <properties.lock.json> [--json]
//
//     <runner-results.json> is the test runner report from a run made with
//     AUTOPROVER_SHOW_FINDINGS=1, so a check marked as a finding runs as an
//     ordinary test and shows its real status. Supported formats (auto-detected):
//       - Vitest / Jest JSON (testResults[].assertionResults[])
//       - Go `go test -json` NDJSON ({"Action":"pass"|"fail"|"skip","Test":"..."})
//       - Rust `cargo test` libtest JSON NDJSON or standard `test <name> ... ok|FAILED` output
//
// A test belongs to a property when the test's full name contains the
// property title.
//
// Verdict per property:
//   PASSES             its tests ran and passed, and it is not marked expected to fail
//   FAILS_AS_RECORDED  marked expected_fail (genuine_issue | design_discrepancy | tool_limit),
//                      and at least one of its tests fails
//   SKIPPED            the mapping records a skip with a reason
//   FAILS              a test fails and nothing records that it should
//   STALE_FINDING      marked expected_fail, but every test passes
//   NOT_RUN            its tests were skipped in this run
//   MISSING            no test name contains the title
//   UNMAPPED           the property has no entry in the mapping
// File-level:
//   TAMPERED           the statements differ from the frozen ones
//   NOT_FROZEN         the file is not in the lock
//
// Exit code 0 when the file is frozen and intact and every property is
// PASSES, FAILS_AS_RECORDED or SKIPPED; 1 otherwise; 2 on bad input.

import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";

function fail(message) {
  console.error(`gatekeeper: ${message}`);
  process.exit(2);
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    fail(`${path}: ${e.message}`);
  }
}

// Values of a flag: everything after it up to the next flag.
function values(name) {
  const i = process.argv.indexOf(name);
  if (i < 0) return [];
  const out = [];
  for (let j = i + 1; j < process.argv.length && !process.argv[j].startsWith("--"); j++) out.push(process.argv[j]);
  return out;
}
const value = (name) => values(name)[0];
const flag = (name) => process.argv.includes(name);

// The statements, and nothing else: whitespace, key order and line endings
// do not change the hash, a reworded description does.
function statements(path) {
  const list = readJson(path);
  if (!Array.isArray(list)) fail(`${path}: expected an array of properties`);
  return list.map((p, i) => {
    if (!p || typeof p.title !== "string" || !p.title) fail(`${path}: property ${i} has no title`);
    return { title: p.title, sort: p.sort ?? "", description: p.description ?? "" };
  });
}
const digest = (list) => createHash("sha256").update(JSON.stringify(list)).digest("hex");

function readLock(path) {
  if (!existsSync(path)) return { version: 1, reviewed_by_user: false, files: {}, amendments: [] };
  const lock = readJson(path);
  lock.files ??= {};
  lock.amendments ??= [];
  return lock;
}

const mode = process.argv[2];

if (mode === "freeze") {
  const files = values("--properties");
  const lockPath = value("--lock");
  if (files.length === 0 || !lockPath) fail("freeze needs --properties <file>... and --lock <file>");
  const lock = readLock(lockPath);
  const reason = value("--amend");
  // Once anything is frozen, a new file is an amendment too.
  const wasFrozen = Object.keys(lock.files).length > 0;
  for (const file of files) {
    const list = statements(file);
    const titles = list.map((p) => p.title);
    const dup = titles.find((t, i) => titles.indexOf(t) !== i);
    if (dup) fail(`${file}: duplicate title ${dup}`);
    const key = basename(file);
    const before = lock.files[key];
    const sha256 = digest(list);
    if (!before && wasFrozen) {
      if (!reason) fail(`${key} is new and the statements are already frozen; pass --amend "<reason>" to add it`);
      lock.amendments.push({ file: key, at: new Date().toISOString(), reason, added: titles, removed: [], changed: [] });
    }
    if (before && before.sha256 !== sha256) {
      if (!reason) fail(`${key} is frozen and its statements changed; pass --amend "<reason>" to record an amendment`);
      const old = new Map((before.statements ?? []).map((p) => [p.title, p]));
      const now = new Map(list.map((p) => [p.title, p]));
      lock.amendments.push({
        file: key,
        at: new Date().toISOString(),
        reason,
        added: titles.filter((t) => !old.has(t)),
        removed: [...old.keys()].filter((t) => !now.has(t)),
        changed: titles.filter((t) => old.has(t) && JSON.stringify(old.get(t)) !== JSON.stringify(now.get(t))),
      });
    }
    lock.files[key] = { sha256, statements: list };
    console.log(`frozen  ${key}  ${titles.length} properties  ${sha256.slice(0, 12)}`);
  }
  if (flag("--reviewed-by-user")) lock.reviewed_by_user = true;
  writeFileSync(lockPath, JSON.stringify(lock, null, 2) + "\n");
  process.exit(0);
}

if (mode !== "verify") fail("usage: gatekeeper.mjs freeze|verify ... (see the header of this file)");

const propertiesPath = value("--properties");
const checksPath = value("--checks");
const resultsPath = value("--results");
const lockPath = value("--lock");
if (!propertiesPath || !checksPath || !resultsPath || !lockPath) {
  fail("verify needs --properties, --checks, --results and --lock");
}

// Auto-detect Vitest/Jest JSON, Go `go test -json` NDJSON, Rust libtest JSON
// NDJSON, or standard `cargo test` text output.
function parseTestResults(path) {
  let raw;
  try {
    raw = readFileSync(path, "utf8");
  } catch (e) {
    fail(`${path}: ${e.message}`);
  }
  const trimmed = raw.trim();
  if (!trimmed) fail(`${path} is empty`);

  // 1. Vitest / Jest single JSON object
  if (trimmed.startsWith("{")) {
    try {
      const obj = JSON.parse(trimmed);
      if (Array.isArray(obj.testResults)) {
        const out = [];
        for (const file of obj.testResults) {
          for (const t of file.assertionResults ?? []) {
            out.push({ name: t.fullName ?? t.title ?? "", status: t.status });
          }
        }
        return out;
      }
    } catch {
      // Fall through to NDJSON parsing (Go / Rust libtest JSON).
    }
  }

  // 2. NDJSON: Go `go test -json` or Rust `cargo test -- -Z unstable-options --format json`
  const byName = new Map();
  let sawNdjson = false;
  for (const line of raw.split(/\r?\n/)) {
    const s = line.trim();
    if (!s.startsWith("{")) continue;
    let ev;
    try {
      ev = JSON.parse(s);
    } catch {
      continue;
    }
    if (typeof ev.Action === "string" && typeof ev.Test === "string" && ev.Test) {
      sawNdjson = true;
      if (ev.Action === "pass") byName.set(ev.Test, "passed");
      else if (ev.Action === "fail") byName.set(ev.Test, "failed");
      else if (ev.Action === "skip") byName.set(ev.Test, "skipped");
    } else if (ev.type === "test" && typeof ev.name === "string" && typeof ev.event === "string") {
      sawNdjson = true;
      if (ev.event === "ok") byName.set(ev.name, "passed");
      else if (ev.event === "failed") byName.set(ev.name, "failed");
      else if (ev.event === "ignored") byName.set(ev.name, "skipped");
    }
  }
  if (sawNdjson) return [...byName.entries()].map(([name, status]) => ({ name, status }));

  // 3. Standard `cargo test` text output: `test foo::bar ... ok|FAILED|ignored`
  const rustOut = [];
  for (const line of raw.split(/\r?\n/)) {
    const m = /^test\s+(\S+)\s+\.\.\.\s+(ok|FAILED|ignored)\b/.exec(line.trim());
    if (!m) continue;
    const status = m[2] === "ok" ? "passed" : m[2] === "FAILED" ? "failed" : "skipped";
    rustOut.push({ name: m[1], status });
  }
  return rustOut;
}

const list = statements(propertiesPath);
const checks = readJson(checksPath);
const lock = readLock(lockPath);

const frozen = lock.files[basename(propertiesPath)];
const fileVerdict = !frozen ? "NOT_FROZEN" : frozen.sha256 === digest(list) ? "FROZEN" : "TAMPERED";

const tests = parseTestResults(resultsPath);
if (tests.length === 0) {
  fail(`${resultsPath} lists no tests; supported formats: Vitest/Jest JSON, go test -json, or cargo test output`);
}

// A test belongs to a property when its name contains the property title as a
// whole word: "note_isolation" does not claim the tests of
// "note_isolation_between_accounts". Strip Go's mandatory leading "Test_"
// prefix so Test_<property_title> and Test_<property_title>/subtest match cleanly.
const wordChar = /[A-Za-z0-9_]/;
function owns(name, title) {
  const normalized = name.startsWith("Test_") ? name.slice(5) : name;
  for (let i = normalized.indexOf(title); i >= 0; i = normalized.indexOf(title, i + 1)) {
    const before = normalized[i - 1];
    const after = normalized[i + title.length];
    if ((before === undefined || !wordChar.test(before)) && (after === undefined || !wordChar.test(after))) return true;
  }
  return false;
}

const titles = new Set(list.map((p) => p.title));
const unknown = Object.keys(checks).filter((t) => !titles.has(t));
const claimed = new Set();
const rows = [];

const validExpectedFail = new Set(["genuine_issue", "design_discrepancy", "tool_limit"]);

for (const { title } of list) {
  const entry = checks[title];
  const own = tests.filter((t) => owns(t.name, title));
  own.forEach((t) => claimed.add(t));
  const failed = own.filter((t) => t.status === "failed").length;
  const passed = own.filter((t) => t.status === "passed").length;
  const row = { property: title, tests: own.length, passed, failed };

  if (!entry) row.verdict = "UNMAPPED";
  else if (entry.skipped) {
    row.verdict = "SKIPPED";
    row.note = entry.skipped;
  } else if (own.length === 0) row.verdict = "MISSING";
  else if (entry.expected_fail) {
    if (!validExpectedFail.has(entry.expected_fail)) {
      fail(`${checksPath}: ${title} has unknown expected_fail "${entry.expected_fail}" (expected one of: ${[...validExpectedFail].join(", ")})`);
    }
    row.verdict = failed > 0 ? "FAILS_AS_RECORDED" : passed === own.length ? "STALE_FINDING" : "NOT_RUN";
    row.note =
      failed > 0
        ? entry.expected_fail
        : "every test passes; was the run made with AUTOPROVER_SHOW_FINDINGS=1, or has the service been fixed?";
  } else if (failed > 0) row.verdict = "FAILS";
  else if (passed === own.length) row.verdict = "PASSES";
  else row.verdict = "NOT_RUN";
  rows.push(row);
}

const unattributed = tests.filter((t) => !claimed.has(t)).map((t) => t.name);
const good = new Set(["PASSES", "FAILS_AS_RECORDED", "SKIPPED"]);
const ok = fileVerdict === "FROZEN" && unknown.length === 0 && rows.every((r) => good.has(r.verdict));

if (flag("--json")) {
  console.log(JSON.stringify({ file: fileVerdict, reviewed_by_user: lock.reviewed_by_user === true, properties: rows, unknown, unattributed, ok }, null, 2));
} else {
  console.log(`${fileVerdict.padEnd(18)} ${basename(propertiesPath)}${lock.reviewed_by_user === true ? "" : "  (property list not reviewed by the user)"}`);
  for (const r of rows) {
    console.log(`${r.verdict.padEnd(18)} ${r.property}  tests=${r.tests} passed=${r.passed} failed=${r.failed}${r.note ? `  (${r.note})` : ""}`);
  }
  for (const t of unknown) console.log(`${"UNKNOWN_ENTRY".padEnd(18)} ${t}  (in the mapping, not in the property file)`);
  for (const t of unattributed) console.log(`${"unattributed".padEnd(18)} ${t}`);
}
process.exit(ok ? 0 : 1);
