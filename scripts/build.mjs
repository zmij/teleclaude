// Bundles each executable entry point into a single self-contained ESM file,
// so the plugin can run them without installing dependencies.
import { copyFile, mkdir } from "node:fs/promises";
import { build } from "esbuild";
import { buildOptions, extensionEntries } from "./build-options.mjs";

await build(buildOptions);

// Each bundled extension's manifest (the route types it owns), read without loading its module.
for (const out of Object.keys(extensionEntries)) {
  const name = out.slice("extensions/".length);
  await mkdir("dist/extensions", { recursive: true });
  await copyFile(`extensions/${name}/extension.json`, `dist/extensions/${name}.json`);
}
