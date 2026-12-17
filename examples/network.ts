import { resolveNetwork } from '../frontend/src/config/networkSettings.js';

export const network = resolveNetwork(process.env);
