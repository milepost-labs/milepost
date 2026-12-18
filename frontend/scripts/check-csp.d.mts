// Types for the parts of check-csp.mjs that vite.config.ts imports.

/** A URL a build connects to, with the environment variable it came from. */
export interface NamedUrl {
  name: string;
  url: string | URL;
}

/** Each URL the connect-src sources would block, with its origin and host. */
export function blockedConnections(
  urls: NamedUrl[],
  sources: string[],
): { name: string; origin: string; host: string }[];

/** Throws, naming each host to add, when vercel.json's connect-src blocks a URL. */
export function assertConnectionsAllowed(urls: NamedUrl[], root?: string): void;

/** The connect-src (or default-src) sources of the policy in vercel.json. */
export function connectSources(vercelConfig: unknown): string[];
