#!/usr/bin/env node
// The known-bug replay verdict. Compares two runs of the same checks on the
// same clone: one at its HEAD, one with a past security fix reverted.
//
//   node replay-diff.mjs --head <results-at-head.json> --reverted <results-with-fix-reverted.json> [--json]
//
// Both files are the runner's JSON report (testResults[].assertionResults[]),
// from runs made with AUTOPROVER_SHOW_FINDINGS=1 so every check shows its
// real status.
//
//   CAUGHT     at least one test passes at HEAD and fails with the fix reverted
//   MISSED     no test does, every test that passed at HEAD ran again after
//              the revert, and at least one did: no property in the suite
//              notices the old bug
//   BROKEN     no catch, and the comparison cannot be read: a test present at
//              HEAD is missing from the reverted run (a file that no longer
//              loads hides any catch it would have made), or no test passed
//              at HEAD at all
//
// A test that already fails at HEAD (a recorded finding, run with findings
// shown) cannot show the revert's effect. It is listed, and it neither blocks
// a catch nor counts as one.
//
// Exit code 0 for CAUGHT, 1 for MISSED or BROKEN, 2 on bad input.

import { readFileSync } from "node:fs";

function fail(message) {
  console.error(`replay-diff: ${message}`);
  process.exit(2);
}

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function statuses(path) {
  let raw;
  try {
    raw = readFileSync(path, "utf8");
  } catch (e) {
    fail(`${path}: ${e.message}`);
  }
  const out = new Map();
  const trimmed = raw.trim();

  // 1. Vitest / Jest JSON
  if (trimmed.startsWith("{")) {
    try {
      const report = JSON.parse(trimmed);
      if (Array.isArray(report.testResults)) {
        for (const file of report.testResults) {
          for (const t of file.assertionResults ?? []) out.set(t.fullName ?? t.title, t.status);
        }
        if (out.size === 0) fail(`${path} lists no tests`);
        return out;
      }
    } catch {
      // Fall through to NDJSON / text formats.
    }
  }

  // 2. Go `go test -json` or Rust libtest JSON NDJSON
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
      if (ev.Action === "pass") out.set(ev.Test, "passed");
      else if (ev.Action === "fail") out.set(ev.Test, "failed");
      else if (ev.Action === "skip") out.set(ev.Test, "skipped");
    } else if (ev.type === "test" && typeof ev.name === "string" && typeof ev.event === "string") {
      if (ev.event === "ok") out.set(ev.name, "passed");
      else if (ev.event === "failed") out.set(ev.name, "failed");
      else if (ev.event === "ignored") out.set(ev.name, "skipped");
    }
  }
  if (out.size > 0) return out;

  // 3. Standard `cargo test` text output
  for (const line of raw.split(/\r?\n/)) {
    const m = /^test\s+(\S+)\s+\.\.\.\s+(ok|FAILED|ignored)\b/.exec(line.trim());
    if (!m) continue;
    out.set(m[1], m[2] === "ok" ? "passed" : m[2] === "FAILED" ? "failed" : "skipped");
  }
  if (out.size === 0) fail(`${path} lists no tests`);
  return out;
}

const headPath = arg("--head");
const revertedPath = arg("--reverted");
if (!headPath || !revertedPath) fail("usage: --head <results.json> --reverted <results.json> [--json]");

const head = statuses(headPath);
const reverted = statuses(revertedPath);

const caught = [];
const redAtHead = [];
const vanished = [];
let comparable = 0;
for (const [name, status] of head) {
  const after = reverted.get(name);
  if (status === "failed") redAtHead.push(name);
  if (after === undefined) vanished.push(name);
  else if (status === "passed") {
    comparable++;
    if (after === "failed") caught.push(name);
  }
}

const verdict = caught.length > 0 ? "CAUGHT" : vanished.length > 0 || comparable === 0 ? "BROKEN" : "MISSED";

if (process.argv.includes("--json")) {
  console.log(JSON.stringify({ verdict, caught, red_at_head: redAtHead, missing_after_revert: vanished }, null, 2));
} else {
  console.log(verdict);
  for (const n of caught) console.log(`  caught by        ${n}`);
  for (const n of redAtHead) console.log(`  fails at HEAD    ${n}`);
  for (const n of vanished) console.log(`  not in revert    ${n}`);
}
process.exit(verdict === "CAUGHT" ? 0 : 1);
