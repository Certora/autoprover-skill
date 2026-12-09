// Property x variant matrix from the runner's frozen property files and the
// grader's own runs. F = some test of the property failed, P = all passed,
// "-" = no test ran. Attribution is by whole-word title match.
import { readFileSync, readdirSync, existsSync } from "node:fs";

const B = process.argv[2];
const props = [];
const dir = `${B}/project/autoprover/properties`;
for (const f of readdirSync(dir).filter((f) => f.endsWith(".properties.json"))) {
  const j = JSON.parse(readFileSync(`${dir}/${f}`, "utf8"));
  const list = Array.isArray(j) ? j : j.properties ?? [];
  for (const p of list) props.push({ title: p.title, file: f.replace(".properties.json", "") });
}

const wordChar = /[A-Za-z0-9_]/;
function owns(name, title) {
  for (let i = name.indexOf(title); i >= 0; i = name.indexOf(title, i + 1)) {
    const a = name[i - 1], b = name[i + title.length];
    if ((a === undefined || !wordChar.test(a)) && (b === undefined || !wordChar.test(b))) return true;
  }
  return false;
}

const variants = ["bugged", "fixed", ...["B1", "B2", "B3", "B4", "B5", "B6", "B7"].map((b) => `only-${b}`)];
const cell = {};
const totals = {};
for (const v of variants) {
  const path = `${B}/grade/results/${v}.json`;
  if (!existsSync(path)) continue;
  const r = JSON.parse(readFileSync(path, "utf8"));
  const tests = [];
  for (const file of r.testResults ?? []) for (const t of file.assertionResults ?? []) tests.push({ name: t.fullName ?? t.title, status: t.status });
  totals[v] = { tests: tests.length, failed: tests.filter((t) => t.status === "failed").length, files: (r.testResults ?? []).length, fileFailures: (r.testResults ?? []).filter((f) => f.status === "failed" && (f.assertionResults ?? []).length === 0).map((f) => f.name) };
  for (const p of props) {
    const own = tests.filter((t) => owns(t.name, p.title));
    cell[`${p.title}|${v}`] = own.length === 0 ? "-" : own.some((t) => t.status === "failed") ? "F" : own.every((t) => t.status === "passed") ? "P" : "s";
  }
}

const ran = variants.filter((v) => totals[v]);
console.log("totals:", JSON.stringify(totals));
console.log(`${"property".padEnd(66)} ${ran.map((v) => v.replace("only-", "").padStart(6)).join(" ")}`);
for (const p of props) {
  console.log(`${p.title.slice(0, 66).padEnd(66)} ${ran.map((v) => (cell[`${p.title}|${v}`] ?? "?").padStart(6)).join(" ")}`);
}
