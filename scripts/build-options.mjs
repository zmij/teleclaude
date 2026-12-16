import { existsSync, readdirSync } from "node:fs";

// esbuild options for the executable entry points, shared by the build and its tests.
// dist/<name>.mjs from src/<folder>/main.ts; `teleclaude` is the runner's executable.
export const entries = {
  switchboard: "switchboard",
  bridge: "bridge",
  ctl: "ctl",
  "command-sdk": "command-sdk",
  teleclaude: "runner",
};

// The bundled extensions: dist/extensions/<name>.mjs from extensions/<name>/index.ts, which the
// switchboard loads for a bot that has the extension's config section (docs/design/extensions.md).
export const extensionEntries = Object.fromEntries(
  (existsSync("extensions") ? readdirSync("extensions", { withFileTypes: true }) : [])
    .filter((entry) => entry.isDirectory() && existsSync(`extensions/${entry.name}/index.ts`))
    .map((entry) => [`extensions/${entry.name}`, `extensions/${entry.name}/index.ts`]),
);

export const buildOptions = {
  entryPoints: {
    ...Object.fromEntries(
      Object.entries(entries).map(([name, folder]) => [name, `src/${folder}/main.ts`]),
    ),
    ...extensionEntries,
  },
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
