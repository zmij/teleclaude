// esbuild options for the executable entry points, shared by the build and its tests.
export const entries = ["sidecar", "bridge", "ctl", "command-sdk"];

export const buildOptions = {
  entryPoints: Object.fromEntries(entries.map((name) => [name, `src/${name}/main.ts`])),
  outdir: "dist",
  outExtension: { ".js": ".mjs" },
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  sourcemap: "linked",
  // Keep class and function names: bundling renames clashing ones (AbortSignal becomes AbortSignal2
  // once our own code uses the global), and node-fetch, under grammY, accepts a signal only by its
  // constructor's name, so every Telegram call failed.
  keepNames: true,
  // Bundled CommonJS dependencies (such as yaml) call require(); give ESM output one.
  banner: {
    js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);',
  },
  logLevel: "info",
};
