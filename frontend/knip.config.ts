import type { KnipConfig } from 'knip'

// Unused files, exports and dependencies in the app (#842). Run with
// `npm run check:unused`; see "Unused code" in CONTRIBUTING.md. Every ignore
// below carries its reason.
const config: KnipConfig = {
  entry: [
    // The app. index.html loads it; knip's Vite plugin reads that too.
    'src/main.tsx',
    // Vercel functions: each file under api/ is deployed as its own endpoint.
    'api/*.ts',
    // CI and local check scripts, run by npm scripts and .github/workflows.
    'scripts/*.{mjs,js}',
  ],
  project: ['src/**/*.{ts,tsx,css}', 'api/**/*.ts', 'scripts/**/*.{mjs,js}', 'tests/**/*.ts'],
  // A type or value exported and also used in its own file is not dead code.
  ignoreExportsUsedInFile: true,
  compilers: {
    // Fonts arrive through CSS @import (src/index.css), which knip does not
    // read on its own. Turn each @import into a JS import so the font
    // packages count as used, and a dropped @import shows them unused.
    css: (text: string) =>
      [...text.matchAll(/@import\s+['"]([^'"]+)['"]/g)].map(([, path]) => `import '${path}';`).join('\n'),
  },
  ignoreIssues: {
    // The folder barrels. Each re-exports the folder's shared hooks or
    // components together with their props and state types, as the folder's
    // one import surface; screens import some of them by direct path instead.
    // The modules behind the barrel are still checked, and an unused export
    // anywhere else still fails.
    'src/hooks/index.ts': ['exports', 'types'],
    'src/components/ui/index.ts': ['types'],
  },
  ignoreDependencies: [
    // The browser polyfill, imported as 'buffer'. knip resolves that name to
    // the Node built-in and so never counts the package as used.
    'buffer',
  ],
}

export default config
