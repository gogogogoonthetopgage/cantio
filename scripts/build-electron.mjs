import { build } from 'esbuild';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = process.cwd();
const outDir = resolve(root, 'dist-electron');
const mainEntry = resolve(root, 'electron/main.ts');
const preloadEntry = resolve(root, 'electron/preload.ts');

if (!existsSync(mainEntry) || !existsSync(preloadEntry)) {
  console.error('Missing electron/main.ts or electron/preload.ts.');
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });

await Promise.all([
  build({
    entryPoints: [mainEntry],
    outfile: resolve(outDir, 'main.js'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    sourcemap: true,
    external: ['electron'],
  }),
  build({
    entryPoints: [preloadEntry],
    outfile: resolve(outDir, 'preload.js'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    sourcemap: true,
    external: ['electron'],
  }),
]);

// Ensure Electron always loads dist-electron/*.js as CommonJS regardless of root module type
writeFileSync(
  resolve(outDir, 'package.json'),
  JSON.stringify({ type: 'commonjs' }, null, 2) + '\n',
  'utf8',
);

console.log('Built dist-electron/main.js and dist-electron/preload.js (CommonJS).');
