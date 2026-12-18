/**
 * Builds the sheet screenshot harness (tests/sheets/index.html) on its own,
 * apart from the app, so it can never reach a production bundle.
 *
 * `npm run build:sheets` writes dist-sheets/, which playwright.sheets.config.ts
 * serves. To look at a sheet in a browser while working on it:
 *   npx vite --config tests/sheets/vite.config.ts   # then open /?sheet=pause
 */

import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const here = fileURLToPath(new URL('.', import.meta.url));

// The sheets read the XLM balance from the RPC. A port nothing listens on fails
// that read at once, so the balance is always "unknown" and the confirm step
// never shows a balance warning. The indexer is never read. Set here rather
// than in a .env file so the harness cannot pick up a contributor's own.
process.env.VITE_NETWORK = 'testnet';
process.env.VITE_SOROBAN_RPC_URL = 'http://127.0.0.1:9';
process.env.VITE_INDEXER_URL = 'http://127.0.0.1:9';

export default defineConfig({
  root: here,
  // tests/sheets has no .env file, so only the values set above are read.
  envDir: here,
  plugins: [react()],
  define: {
    __MILEPOST_NETWORK__: JSON.stringify('testnet'),
    'import.meta.env.VITE_APP_VERSION': JSON.stringify('screenshots'),
  },
  build: {
    outDir: fileURLToPath(new URL('../../dist-sheets', import.meta.url)),
    emptyOutDir: true,
  },
});
