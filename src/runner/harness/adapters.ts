/** The harness adapters, by the harness's name (`harness.name` in the runner config). */

import type { HarnessName } from "../runner-config.js";
import { claudeAdapter } from "./claude.js";
import { codexAdapter } from "./codex.js";
import type { HarnessAdapter } from "./events.js";

export const HARNESS_ADAPTERS: Readonly<Record<HarnessName, HarnessAdapter>> = {
  claude: claudeAdapter,
  codex: codexAdapter,
};
