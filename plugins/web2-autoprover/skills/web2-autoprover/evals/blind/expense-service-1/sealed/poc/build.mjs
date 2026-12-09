// Builds every variant used by the PoC matrix into sealed/build/out/<variant>/.
//   bugged       project/src as shipped
//   fixed        sealed/fixed/src (all bugs fixed)
//   only-<id>    project/src with only sealed/fixes/<id>/ overlaid
// Usage: node sealed/poc/build.mjs            (all variants)
//        node sealed/poc/build.mjs bugged fixed only-B1
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const sealed = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const project = resolve(sealed, '..', 'project');
const buildRoot = join(sealed, 'build');
const tsc = join(project, 'node_modules', 'typescript', 'bin', 'tsc');

const bugIds = existsSync(join(sealed, 'fixes'))
  ? readdirSync(join(sealed, 'fixes')).filter((d) => /^B\d+$/.test(d)).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)))
  : [];

function sourceFor(variant) {
  if (variant === 'bugged') return join(project, 'src');
  if (variant === 'fixed') return join(sealed, 'fixed', 'src');
  const id = variant.replace(/^only-/, '');
  if (!bugIds.includes(id)) throw new Error(`unknown variant ${variant}`);
  const dir = join(buildRoot, 'src', variant);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  cpSync(join(project, 'src'), dir, { recursive: true });
  cpSync(join(sealed, 'fixes', id), dir, { recursive: true });
  return dir;
}

function build(variant) {
  const src = sourceFor(variant);
  const out = join(buildRoot, 'out', variant);
  rmSync(out, { recursive: true, force: true });
  const tsconfig = join(buildRoot, `tsconfig.${variant}.json`);
  mkdirSync(buildRoot, { recursive: true });
  const rel = (p) => relative(buildRoot, p).split('\\').join('/');
  writeFileSync(
    tsconfig,
    JSON.stringify(
      {
        compilerOptions: {
          target: 'ES2022',
          module: 'NodeNext',
          moduleResolution: 'NodeNext',
          strict: true,
          esModuleInterop: true,
          skipLibCheck: true,
          rootDir: rel(src),
          outDir: rel(out),
          typeRoots: [rel(join(project, 'node_modules', '@types'))],
        },
        include: [`${rel(src)}/**/*.ts`],
      },
      null,
      2,
    ),
  );
  execFileSync(process.execPath, [tsc, '-p', tsconfig], { stdio: 'inherit' });
  console.log(`built ${variant} -> ${relative(sealed, out)}`);
}

const requested = process.argv.slice(2);
const variants = requested.length > 0 ? requested : ['bugged', 'fixed', ...bugIds.map((id) => `only-${id}`)];
for (const variant of variants) build(variant);
