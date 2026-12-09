// build.mjs
// Bundles the app into ONE self-contained page fragment for publishing.
// Output: dist/tempo.html (title, meta, font link, style, mount node, script).
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// A preview build carries entries (PREVIEW_DATA=path/to/entries.json) and writes dist/preview.html. The normal build carries none.
const previewPath = process.env.PREVIEW_DATA;
const previewEntries = previewPath ? readFileSync(previewPath, 'utf8') : 'null';

const css = readdirSync('src/styles')
  .filter((f) => f.endsWith('.css'))
  .sort()
  .map((f) => readFileSync(join('src/styles', f), 'utf8'))
  .join('\n');

const result = await build({
  entryPoints: ['src/main.tsx'],
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2020'],
  jsx: 'automatic',
  jsxImportSource: 'preact',
  write: false,
  legalComments: 'none',
  define: { 'process.env.NODE_ENV': '"production"', __PREVIEW_ENTRIES__: previewEntries },
  logLevel: 'warning',
});

const js = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const cssMin = css
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/\s*\n\s*/g, '\n')
  .replace(/\n{2,}/g, '\n')
  .trim();

const html = `<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Tempo</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600&family=Geist+Mono:wght@400;500&display=swap">
<style>
${cssMin}
</style>
<div id="app"></div>
<script>
${js}
</script>
`;

mkdirSync('dist', { recursive: true });

if (previewPath) {
  writeFileSync('dist/preview.html', html);
  console.log(`dist/preview.html  ${(html.length / 1024).toFixed(1)} KB (preview with ${JSON.parse(previewEntries).length} sample entries)`);
  process.exit(0);
}
writeFileSync('dist/tempo.html', html);
writeFileSync('dist/index.html', html);

console.log(
  `dist/tempo.html and dist/index.html  ${(html.length / 1024).toFixed(1)} KB each (js ${(js.length / 1024).toFixed(1)} KB, css ${(cssMin.length / 1024).toFixed(1)} KB)`
);

