/**
 * The wrapper parts bundled into the wrapper (docs/design/wrapper-extensions.md):
 * one per `extensions/<name>/wrapper.ts`, listed here so esbuild bundles them
 * into dist/teleclaude.mjs. A test checks that the list matches the folders.
 * A part runs only when the wrapper config has its section under `extensions:`.
 */
import github from "../../extensions/github/wrapper.js";
import type { WrapperExtensionDefinition } from "../wrapper-sdk/index.js";

// biome-ignore lint/suspicious/noExplicitAny: each part reads a config of its own type.
export const WRAPPER_PARTS: readonly WrapperExtensionDefinition<any>[] = [github];
