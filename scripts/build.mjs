// Bundles each executable entry point into a single self-contained ESM file,
// so the plugin can run them without installing dependencies.
import { build } from "esbuild";

const entries = ["sidecar", "bridge", "ctl"];

await build({
  entryPoints: Object.fromEntries(entries.map((name) => [name, `src/${name}/main.ts`])),
  outdir: "dist",
  outExtension: { ".js": ".mjs" },
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  sourcemap: "linked",
  // Bundled CommonJS dependencies (such as yaml) call require(); give ESM output one.
  banner: {
    js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);',
  },
  logLevel: "info",
});
