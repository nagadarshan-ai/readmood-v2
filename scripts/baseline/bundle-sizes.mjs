// Lists every JS/CSS/HTML file in dist/ with raw, gzip and brotli sizes.
// Run after `npm run build`.   Usage: node scripts/baseline/bundle-sizes.mjs [--json]
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

const root = 'dist';
const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const rows = walk(root)
  .filter((f) => /\.(js|css|html)$/.test(f))
  .map((f) => {
    const buf = readFileSync(f);
    return {
      file: relative(root, f).split(sep).join('/'),
      raw: buf.length,
      gzip: gzipSync(buf, { level: 9 }).length,
      brotli: brotliCompressSync(buf, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length,
    };
  })
  .sort((a, b) => b.raw - a.raw);

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(rows, null, 2));
} else {
  const kb = (n) => (n / 1024).toFixed(1);
  const sum = (xs, k) => kb(xs.reduce((s, r) => s + r[k], 0));
  console.log('| File | Raw (KB) | Gzip (KB) | Brotli (KB) |\n|---|---:|---:|---:|');
  for (const r of rows) console.log(`| \`${r.file}\` | ${kb(r.raw)} | ${kb(r.gzip)} | ${kb(r.brotli)} |`);
  const js = rows.filter((r) => r.file.endsWith('.js'));
  const css = rows.filter((r) => r.file.endsWith('.css'));
  console.log(`| **All JS (${js.length} files)** | ${sum(js, 'raw')} | ${sum(js, 'gzip')} | ${sum(js, 'brotli')} |`);
  console.log(`| **All CSS (${css.length} files)** | ${sum(css, 'raw')} | ${sum(css, 'gzip')} | ${sum(css, 'brotli')} |`);
}
