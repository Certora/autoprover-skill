#!/usr/bin/env node
// The vacuity gate. Reads a Stryker JSON report and a property_checks file,
// and says for each property whether its own checks detect a change to the
// code that is supposed to enforce it.
//
//   node mutation-gate.mjs --report <mutation.json> --checks <slug>.property_checks.json
//                          [--confirm <second-mutation.json>] [--json]
//
// The report must come from a Stryker run with "disableBail": true. With bail
// on, Stryker stops at the first failing test, so "killedBy" names one killer
// and a property's own tests get no credit for what they would have caught.
//
// --confirm takes the report of a second, identical Stryker run. A mutant
// whose status, or set of killing tests, differs between the two runs was not
// decided by the code: the checks are not deterministic, or a test worker
// crashed, and no verdict built on them counts.
//
// property_checks file:
//   { "<property_title>": {
//       "checker": "exhaustive" | "bounded" | "sampled" | "static",
//                  or a list of them, one per kind of test the property has,
//                  e.g. ["bounded", "sampled"],
//       "expected_fail": "genuine_issue" | "design_discrepancy" | "tool_limit", (optional)
//       "control": "planted",                                   (optional, see PLANTED)
//       "targets": [ { "file": "src/app.ts", "pattern": "ownerId !== req\\.user" },
//                    { "file": "src/app.ts", "lines": [80, 86] } ] } }
//
// A test belongs to a property when the test's full name contains the
// property title as a whole word (not as part of a longer title). Entries whose only checker is "static" are skipped: a static rule's
// control is its fixture pair, not a mutant. Entries with "expected_fail" are
// listed as NOT_GATED: the check is skipped under mutation.
//
// Verdict per property:
//   SANE        every mutant in the targets was detected, at least one by this property's tests
//   WEAK        some detected, but mutants in the targets survived or were never executed
//   VACUOUS     no mutant in the targets was killed by this property's tests
//   NO_MUTANTS  the targets matched no mutant: the targets are wrong, fix them
//   UNSTABLE    with --confirm: a mutant in the targets changed status or killers between the two runs
//   PLANTED     "control": "planted": the property has no mutant that could break it, and its
//               vacuity control is the tests named "<title> ... [control]" (see check-loop.md)
//
// Under each WEAK property the script lists every undetected mutant and every
// mutant killed only by other properties' tests, with the names of its killers:
// each one needs a disposition. A mutant that spans several targets counts once.
//
// Exit code 0 when every gated property is SANE or PLANTED, 1 otherwise, 2 on bad input.

import { readFileSync } from "node:fs";

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function fail(message) {
  console.error(`mutation-gate: ${message}`);
  process.exit(2);
}

const reportPath = arg("--report");
const checksPath = arg("--checks");
const confirmPath = arg("--confirm");
const asJson = process.argv.includes("--json");
if (!reportPath || !checksPath) {
  fail("usage: --report <mutation.json> --checks <property_checks.json> [--confirm <second.json>] [--json]");
}

let report, checks, confirm;
try {
  report = JSON.parse(readFileSync(reportPath, "utf8"));
  checks = JSON.parse(readFileSync(checksPath, "utf8"));
  if (confirmPath) confirm = JSON.parse(readFileSync(confirmPath, "utf8"));
} catch (e) {
  fail(e.message);
}
if (report.config?.disableBail !== true) {
  fail('the report was not produced with "disableBail": true, so kills cannot be attributed to a property');
}

// test id -> full test name, across every test file of a report
function namesOf(r) {
  const names = new Map();
  for (const file of Object.values(r.testFiles ?? {})) {
    for (const t of file.tests ?? []) names.set(t.id, t.name);
  }
  return names;
}
const testNames = namesOf(report);
if (testNames.size === 0) fail("the report lists no tests; was Stryker run with the json reporter?");

// A mutant is identified by where it is and what it does, not by its id, and
// its outcome is its status plus the names of the tests that killed it. A
// crashed test worker records its running tests as failed, which hands a
// mutant killers it did not earn without changing its status: comparing the
// killers is what catches that.
const mutantKey = (m) => {
  const { start, end } = m.location;
  return `${start.line}:${start.column}-${end.line}:${end.column}:${m.mutatorName}:${m.replacement ?? ""}`;
};
const outcome = (m, names) =>
  `${m.status} [${(m.killedBy ?? []).map((id) => names.get(id) ?? id).sort().join(" | ")}]`;

// mutant key -> outcome in the second run, per file
const confirmed = new Map();
if (confirm) {
  const names = namesOf(confirm);
  for (const [name, file] of Object.entries(confirm.files ?? {})) {
    confirmed.set(name.replace(/\\/g, "/"), new Map(file.mutants.map((m) => [mutantKey(m), outcome(m, names)])));
  }
}

const norm = (p) => p.replace(/\\/g, "/");
const files = new Map(Object.entries(report.files ?? {}).map(([k, v]) => [norm(k), v]));

function inTarget(target, mutant, sourceLines) {
  const first = mutant.location.start.line;
  const last = mutant.location.end.line;
  if (target.lines) return first <= target.lines[1] && last >= target.lines[0];
  if (target.pattern) {
    const re = new RegExp(target.pattern);
    for (let l = first; l <= last; l++) if (re.test(sourceLines[l - 1] ?? "")) return true;
    return false;
  }
  return false;
}

// A test belongs to a property when its name contains the property title as a
// whole word: "note_isolation" does not claim the tests of
// "note_isolation_between_accounts".
const wordChar = /[A-Za-z0-9_]/;
function owns(name, title) {
  for (let i = name.indexOf(title); i >= 0; i = name.indexOf(title, i + 1)) {
    const before = name[i - 1];
    const after = name[i + title.length];
    if ((before === undefined || !wordChar.test(before)) && (after === undefined || !wordChar.test(after))) return true;
  }
  return false;
}

const results = [];
const notGated = [];
for (const [title, entry] of Object.entries(checks)) {
  const checkers = [].concat(entry.checker ?? []);
  if (checkers.length > 0 && checkers.every((c) => c === "static")) continue;
  // A check that already fails is skipped under mutation, and its
  // counterexample is the evidence that it can fail.
  if (entry.expected_fail) {
    notGated.push({ property: title, verdict: "NOT_GATED", reason: `expected to fail: ${entry.expected_fail}` });
    continue;
  }
  // A property whose violation needs code that does not exist (a field that
  // must never appear, a value that must never reach a sink) has no mutant
  // that can break it: Stryker only changes code that is there. Its control is
  // a test that plants the fault and requires the check to fail.
  if (entry.control === "planted") {
    const controls = [...testNames.values()].filter((n) => owns(n, title) && n.includes("[control]"));
    results.push({
      property: title,
      verdict: controls.length > 0 ? "PLANTED" : "VACUOUS",
      tests: controls.length,
      reason:
        controls.length > 0
          ? `${controls.length} planted-fault control test(s); the gatekeeper run shows whether they pass`
          : `control is "planted" but no test name contains the title and "[control]"`,
    });
    continue;
  }

  const own = new Set([...testNames].filter(([, name]) => owns(name, title)).map(([id]) => id));
  const row = { property: title, tests: own.size, mutants: 0, killedByOwn: 0, killedByOthers: 0, timeout: 0, unstable: 0, undetected: [], othersOnly: [] };
  const seen = new Set(); // a mutant that spans several targets counts once

  for (const target of entry.targets ?? []) {
    const file = files.get(norm(target.file));
    if (!file) fail(`${title}: ${target.file} is not in the report; add it to Stryker's "mutate" list`);
    const sourceLines = file.source.split("\n");
    const second = confirmed.get(norm(target.file));
    for (const m of file.mutants) {
      if (!inTarget(target, m, sourceLines)) continue;
      const key = `${norm(target.file)}:${mutantKey(m)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      row.mutants++;
      if (confirm && second?.get(mutantKey(m)) !== outcome(m, testNames)) row.unstable++;
      const where = {
        file: norm(target.file),
        line: m.location.start.line,
        status: m.status,
        mutator: m.mutatorName,
        replacement: m.replacement,
        source: (sourceLines[m.location.start.line - 1] ?? "").trim(),
      };
      if (m.status === "Killed") {
        if ((m.killedBy ?? []).some((id) => own.has(id))) row.killedByOwn++;
        else {
          row.killedByOthers++;
          row.othersOnly.push({ ...where, killers: (m.killedBy ?? []).map((id) => testNames.get(id) ?? id) });
        }
      } else if (m.status === "Timeout") {
        row.timeout++;
      } else if (m.status === "Survived" || m.status === "NoCoverage") {
        row.undetected.push(where);
      }
    }
  }

  if (own.size === 0) {
    row.verdict = "VACUOUS";
    row.reason = "no test name contains the property title";
  } else if (row.mutants === 0) row.verdict = "NO_MUTANTS";
  else if (row.unstable > 0) row.verdict = "UNSTABLE";
  else if (row.killedByOwn === 0) row.verdict = "VACUOUS";
  else if (row.undetected.length > 0 || row.killedByOthers > 0) row.verdict = "WEAK";
  else row.verdict = "SANE";
  results.push(row);
}

if (asJson) {
  console.log(JSON.stringify([...results, ...notGated], null, 2));
} else {
  for (const n of notGated) console.log(`${n.verdict.padEnd(10)} ${n.property}  (${n.reason})`);
  for (const r of results) {
    if (r.mutants === undefined) {
      console.log(`${r.verdict.padEnd(10)} ${r.property}  tests=${r.tests}  (${r.reason})`);
      continue;
    }
    console.log(
      `${r.verdict.padEnd(10)} ${r.property}  tests=${r.tests} target_mutants=${r.mutants} ` +
        `killed_by_own=${r.killedByOwn} killed_by_others=${r.killedByOthers} timeout=${r.timeout} ` +
        `undetected=${r.undetected.length}${confirm ? ` unstable=${r.unstable}` : ""}` +
        (r.reason ? `  (${r.reason})` : ""),
    );
    for (const u of r.undetected) {
      console.log(`    ${u.status} ${u.file}:${u.line} ${u.mutator} -> ${u.replacement}   | ${u.source}`);
    }
    for (const o of r.othersOnly) {
      const killers = o.killers.slice(0, 3).join(" ; ") + (o.killers.length > 3 ? ` ; +${o.killers.length - 3} more` : "");
      console.log(`    KilledByOthers ${o.file}:${o.line} ${o.mutator} -> ${o.replacement}   | ${o.source}`);
      console.log(`        by: ${killers}`);
    }
  }
}

process.exit(results.every((r) => r.verdict === "SANE" || r.verdict === "PLANTED") ? 0 : 1);
