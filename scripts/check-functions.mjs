/**
 * Loads every Vercel function the way Vercel runs it: each .ts file compiled on
 * its own to ESM (type-only imports erased, ".ts" specifiers rewritten to ".js"),
 * then imported with plain Node — no tsx, no bundler. Catches runtime-only
 * failures such as extensionless relative imports (ERR_MODULE_NOT_FOUND),
 * which `vite build` and `tsc` both miss.
 *
 *   node scripts/check-functions.mjs
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { transform } from 'esbuild';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();
// Inside node_modules so bare imports ("firebase-admin", "zod") resolve from the repo.
const OUT = join(ROOT, 'node_modules', '.cache', 'function-check');
const SOURCE_DIRS = ['api', 'server', 'shared', 'src/api'];

const walk = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });

rmSync(OUT, { recursive: true, force: true });
for (const dir of SOURCE_DIRS) {
  for (const file of walk(join(ROOT, dir))) {
    const rel = relative(ROOT, file);
    const target = join(OUT, rel);
    mkdirSync(dirname(target), { recursive: true });
    if (file.endsWith('.json')) {
      writeFileSync(target, readFileSync(file));
      continue;
    }
    if (!/\.tsx?$/.test(file) || /\.test\.tsx?$/.test(file)) continue;
    const { code } = await transform(readFileSync(file, 'utf8'), {
      loader: file.endsWith('.tsx') ? 'tsx' : 'ts',
      format: 'esm',
      target: 'node22',
      jsx: 'automatic',
    });
    // Same rewrite Vercel applies: "./x.ts" → "./x.js". Extensionless specifiers stay as they are.
    const rewritten = code.replace(/(from\s*|import\s*\(\s*|import\s+)(['"])(\.{1,2}\/[^'"]+?)\.tsx?\2/g, '$1$2$3.js$2');
    writeFileSync(target.replace(/\.tsx?$/, '.js'), rewritten);
  }
}
// firebase-applet-config.json lives at the root and is imported by src/api/firebase.ts.
writeFileSync(join(OUT, 'firebase-applet-config.json'), readFileSync(join(ROOT, 'firebase-applet-config.json')));

const functions = walk(join(OUT, 'api')).filter((f) => f.endsWith('.js'));
let failed = 0;
for (const fn of functions) {
  const name = relative(OUT, fn).replace(/\\/g, '/');
  try {
    const mod = await import(pathToFileURL(fn).href);
    if (typeof mod.default !== 'function') throw new Error('default export is not a handler function');
    console.log(`ok    ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL  ${name}\n      ${err.code || err.name}: ${String(err.message).split('\n')[0]}`);
  }
}
console.log(`\n${functions.length - failed}/${functions.length} functions load as native ESM.`);

// firebase-admin's auth, App Check and Firestore modules are imported lazily, on
// the first signed-in request, so the imports above never load them. Vercel's
// Node runtime does not allow require() of ES modules (ERR_REQUIRE_ESM) while
// local Node 24 does, so load them here with that disabled, as Vercel would.
// This is what broke every signed-in gift request (jwks-rsa 4 -> ESM-only jose 6;
// package.json "overrides" pins jwks-rsa 3).
const LAZY = ['firebase-admin/auth', 'firebase-admin/app-check', 'firebase-admin/firestore', 'firebase-admin/storage'];
const probe = spawnSync(
  process.execPath,
  ['--no-experimental-require-module', '-e', LAZY.map((m) => `require(${JSON.stringify(m)});`).join('')],
  { cwd: ROOT, encoding: 'utf8' }
);
if (probe.status === 0) {
  console.log(`ok    ${LAZY.join(', ')} load without require(esm)`);
} else {
  failed += 1;
  const line = (probe.stderr || '').split('\n').find((l) => /Error|ERR_/.test(l)) || 'failed';
  console.error(`FAIL  ${LAZY.join(', ')} without require(esm)\n      ${line.trim().slice(0, 300)}`);
}
process.exit(failed ? 1 : 0);
