/**
 * The runner parts bundled into the runner (docs/design/runner-extensions.md):
 * one per `extensions/<name>/runner.ts`, listed here so esbuild bundles them
 * into dist/teleclaude.mjs. A test checks that the list matches the folders.
 * A part runs only when the runner config has its section under `extensions:`.
 */
import github from "../../extensions/github/runner.js";
import type { RunnerExtensionDefinition } from "../runner-sdk/index.js";

// biome-ignore lint/suspicious/noExplicitAny: each part reads a config of its own type.
export const RUNNER_PARTS: readonly RunnerExtensionDefinition<any>[] = [github];
