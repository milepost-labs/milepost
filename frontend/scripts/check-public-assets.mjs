#!/usr/bin/env node
// Every file in public/ is copied into the build as is, so nothing else
// notices one that is no longer used (1.9 MB of unreferenced images once sat
// there, #842). This fails on any file in public/ that src/, index.html or
// api/ does not name by its served path, unless
// scripts/public-assets-allowlist.json lists it with a reason.
// See CONTRIBUTING.md, "Unused code".
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FRONTEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_DIR = 'public';
/** Where a reference to a public file may come from. */
const REFERENCE_ROOTS = ['src', 'index.html', 'api'];
const REFERENCE_EXTENSIONS = /\.(ts|tsx|js|jsx|mjs|css|html|json|svg)$/;
const ALLOWLIST_FILE = path.join('scripts', 'public-assets-allowlist.json');

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  if (fs.statSync(dir).isFile()) return [dir];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

/** Served paths of every file under public/, e.g. "favicon.svg", "fonts/a.woff2". */
export function publicFiles(root) {
  const base = path.join(root, PUBLIC_DIR);
  return walk(base)
    .map((file) => path.relative(base, file).split(path.sep).join('/'))
    .sort();
}

/** The text every reference is looked for in: src/, index.html and api/. */
export function referenceText(root) {
  return REFERENCE_ROOTS.flatMap((entry) => walk(path.join(root, entry)))
    .filter((file) => REFERENCE_EXTENSIONS.test(file))
    .map((file) => fs.readFileSync(file, 'utf8'))
    .join('\n');
}

/**
 * Files in public/ that nothing names. A file counts as referenced when its
 * served path appears in the reference text: "/favicon.svg" and
 * "favicon.svg" both name public/favicon.svg.
 */
export function unreferencedPublicFiles(files, text, allowlist = {}) {
  return files.filter((file) => !(file in allowlist) && !text.includes(file));
}

/** Allowlist entries without a reason, and entries for files that no longer exist. */
export function allowlistProblems(files, allowlist) {
  const problems = [];
  for (const [file, reason] of Object.entries(allowlist)) {
    if (typeof reason !== 'string' || reason.trim() === '') problems.push(`${file}: allowlisted without a reason`);
    if (!files.includes(file)) problems.push(`${file}: allowlisted but not in public/; remove the entry`);
  }
  return problems;
}

export function check(root = FRONTEND) {
  const allowlistPath = path.join(root, ALLOWLIST_FILE);
  const allowlist = fs.existsSync(allowlistPath) ? JSON.parse(fs.readFileSync(allowlistPath, 'utf8')) : {};
  const files = publicFiles(root);
  const unreferenced = unreferencedPublicFiles(files, referenceText(root), allowlist);
  return { files, unreferenced, problems: allowlistProblems(files, allowlist) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { files, unreferenced, problems } = check();
  for (const file of unreferenced) {
    console.error(`public/${file}: not referenced from src/, index.html or api/. Delete it, or allowlist it with a reason in ${ALLOWLIST_FILE}.`);
  }
  for (const problem of problems) console.error(`${ALLOWLIST_FILE}: ${problem}`);
  if (unreferenced.length || problems.length) process.exit(1);
  console.log(`public/: all ${files.length} files are referenced or allowlisted.`);
}
