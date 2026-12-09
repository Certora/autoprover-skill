// Builds every variant and runs the full PoC matrix.
//   node sealed/poc/run-matrix.mjs
// Required results (exit 0 only if all hold):
//   smoke passes on bugged and fixed;
//   PoC <id> shows the bug on bugged (exit 1), is clean on fixed (exit 0) and on only-<id> (exit 0).
// Also reported (informational): PoC <id> against only-<other>, which should still show the bug.
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '..', 'build', 'out');

const build = spawnSync(process.execPath, [join(here, 'build.mjs')], { stdio: 'inherit' });
if (build.status !== 0) process.exit(build.status ?? 1);

const ids = readdirSync(here)
  .filter((f) => /^B\d+\.mjs$/.test(f))
  .map((f) => f.replace('.mjs', ''))
  .sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));

function run(script, variant) {
  const r = spawnSync(process.execPath, [join(here, script), join(out, variant)], { encoding: 'utf8' });
  return { code: r.status, line: (r.stdout + r.stderr).trim().split('\n').pop() };
}

let ok = true;
for (const variant of ['bugged', 'fixed']) {
  const r = run('smoke.mjs', variant);
  const pass = r.code === 0;
  ok &&= pass;
  console.log(`${pass ? 'PASS' : 'FAIL'}  smoke on ${variant}: ${r.line}`);
}

const label = { 0: 'clean', 1: 'BUG', 2: 'inconclusive' };
for (const id of ids) {
  const expectations = [
    ['bugged', 1],
    ['fixed', 0],
    [`only-${id}`, 0],
  ];
  for (const [variant, expected] of expectations) {
    const r = run(`${id}.mjs`, variant);
    const pass = r.code === expected;
    ok &&= pass;
    console.log(`${pass ? 'PASS' : 'FAIL'}  ${id} on ${variant.padEnd(9)} expected ${label[expected].padEnd(5)} got ${label[r.code] ?? r.code}: ${r.line}`);
  }
}

console.log('\nCross-check (each fix alone leaves the other bugs in place): rows = PoC, columns = only-<fix> build');
console.log(`      ${ids.map((id) => id.padEnd(6)).join('')}`);
for (const id of ids) {
  const cells = ids.map((fix) => {
    const r = run(`${id}.mjs`, `only-${fix}`);
    const expected = fix === id ? 0 : 1;
    if (r.code !== expected) ok = false;
    return (r.code === expected ? label[r.code] : `!${label[r.code] ?? r.code}`).slice(0, 5).padEnd(6);
  });
  console.log(`${id.padEnd(6)}${cells.join('')}`);
}

console.log(ok ? '\nMATRIX OK' : '\nMATRIX FAILED');
process.exit(ok ? 0 : 1);
