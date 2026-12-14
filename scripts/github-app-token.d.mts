// Types for scripts/github-app-token.mjs, for its tests.
import type { Stats } from "node:fs";

export declare class TokenError extends Error {}
export declare function permissionsOf(
  list: string[] | undefined,
): Record<string, "read" | "write"> | undefined;
export declare function expandHome(file: string): string;
export declare function readPrivateKey(
  file: string,
  io?: { stat?: (file: string) => Stats; read?: (file: string) => Buffer },
): import("node:crypto").KeyObject;
export declare function appJwt(
  appId: string,
  key: import("node:crypto").KeyObject,
  now?: number,
): string;
export declare function installationToken(options: {
  appId: string | number;
  key: import("node:crypto").KeyObject;
  repo: string;
  permissions?: string[];
  fetch?: typeof globalThis.fetch;
  now?: number;
}): Promise<string>;
export declare function main(
  argv: string[],
  io?: {
    fetch?: typeof globalThis.fetch;
    out?: { write(text: string): unknown };
    err?: { write(text: string): unknown };
  },
): Promise<number>;
