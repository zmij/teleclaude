// Bundles each executable entry point into a single self-contained ESM file,
// so the plugin can run them without installing dependencies.
import { build } from "esbuild";
import { buildOptions } from "./build-options.mjs";

await build(buildOptions);
