// esbuild options for the executable entry points, shared by the build and its tests.
// dist/<name>.mjs from src/<folder>/main.ts; `teleclaude` is the headless wrapper's executable.
export const entries = {
  sidecar: "sidecar",
  bridge: "bridge",
  ctl: "ctl",
  "command-sdk": "command-sdk",
  teleclaude: "wrapper",
};

export const buildOptions = {
  entryPoints: Object.fromEntries(
    Object.entries(entries).map(([name, folder]) => [name, `src/${folder}/main.ts`]),
  ),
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
