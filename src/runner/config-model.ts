/**
 * Keeps the model the owner picked for the runner's own session (`/model`) in the runner's
 * config: `model.name`, and `model.provider` when it isn't the default or the config names
 * one. The config stays the one source: the change is written into it, carefully (comments and
 * layout kept, a backup first, read back and put back when it doesn't load;
 * src/shared/config-edit.ts), and the next start reads it from there.
 */
import {
  ConfigEditError,
  documentText,
  readConfigDocument,
  writeConfigEdit,
} from "../shared/config-edit.js";
import { type ModelProvider, parseRunnerConfig } from "./runner-config.js";

export interface SaveModelInput {
  /** The runner config's file. */
  file: string;
  /** The home folder the config's paths are read against (for the check). */
  home: string;
  model: string;
  provider: ModelProvider;
  now?: () => number;
}

/** Writes `model.name` (and `model.provider`) into the runner config; the backup's path. */
export async function saveModel(input: SaveModelInput): Promise<string> {
  const { file, home, model, provider } = input;
  const { original, mode, doc } = await readConfigDocument(file);
  doc.setIn(["model", "name"], model);
  if (provider !== "anthropic" || doc.hasIn(["model", "provider"])) {
    doc.setIn(["model", "provider"], provider);
  }
  const text = documentText(doc, original);
  const check = (written: string): void => {
    try {
      parseRunnerConfig(written, file, home);
    } catch (error) {
      throw new ConfigEditError(`the edited config doesn't load: ${(error as Error).message}`);
    }
  };
  check(text);
  return writeConfigEdit({
    file,
    original,
    mode,
    text,
    check,
    ...(input.now !== undefined && { now: input.now }),
  });
}
