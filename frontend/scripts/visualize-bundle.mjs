#!/usr/bin/env node
// Development-only, dependency-free bundle report. It is intentionally a
// script rather than an app import, so the visualiser can never ship.
import { readdir, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const assetsDir = resolve(process.argv[2] ?? 'dist/assets');
const files = (await readdir(assetsDir))
  .filter((file) => /\.(js|css)$/.test(file))
  .map((file) => ({ file, path: join(assetsDir, file) }));

const rows = await Promise.all(files.map(async ({ file, path }) => ({ file, bytes: (await stat(path)).size })));
rows.sort((a, b) => b.bytes - a.bytes);
console.log('Asset'.padEnd(52) + 'Bytes');
console.log('-'.repeat(64));
for (const row of rows) console.log(row.file.padEnd(52) + String(row.bytes).padStart(10));
console.log('-'.repeat(64));
console.log(`Total${''.padEnd(47)}${rows.reduce((sum, row) => sum + row.bytes, 0).toString().padStart(10)}`);
