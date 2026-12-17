import { parse } from "yaml";
import { type CommandConfig, ConfigError, parseCommandEntries } from "./config.js";
import { checkUnknownKeys, collectUnknownKeys } from "./unknown-keys.js";

/**
 * A project's teleclaude file (by default `.claude/teleclaude.md`), owned by
 * the Claude Code side: the plugin reads it and hands its parts to the
 * switchboard while the session is attached.
 *
 * Optional YAML frontmatter declares the Telegram commands the project adds
 * to the bot (`commands:`, as in the config); the Markdown after it is
 * the delegation instructions. HTML comments are notes for people and are
 * dropped.
 */
export interface ProjectSettings {
  commands: Record<string, CommandConfig>;
  instructions?: string;
  /** Unknown frontmatter keys, ignored (a file written for a newer teleclaude). */
  warnings?: string[];
}

/** The default location, relative to the project directory. */
export const DEFAULT_PROJECT_FILE = ".claude/teleclaude.md";

/** Project files larger than this are refused (their text goes into prompts). */
export const MAX_PROJECT_FILE_BYTES = 64 * 1024;

const FRONTMATTER = /^---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/;

/**
 * Parses a project file. `baseDir` (the project directory) is what relative
 * command `photo` paths are resolved against.
 */
export function parseProjectFile(
  text: string,
  where: string,
  baseDir?: string | undefined,
): ProjectSettings {
  if (Buffer.byteLength(text) > MAX_PROJECT_FILE_BYTES) {
    throw new ConfigError(`${where} is larger than 64 KiB`);
  }
  let body = text.replace(/^﻿/, "");
  let commands = new Map<string, CommandConfig>();
  let warnings: string[] = [];
  const match = FRONTMATTER.exec(body);
  if (match !== null) {
    let front: unknown;
    try {
      front = parse(match[1] ?? "");
    } catch (error) {
      throw new ConfigError(
        `${where}: the frontmatter is not valid YAML: ${(error as Error).message}`,
      );
    }
    if (front !== null && front !== undefined) {
      if (typeof front !== "object" || Array.isArray(front)) {
        throw new ConfigError(`${where}: the frontmatter must be a map`);
      }
      const map = front as Record<string, unknown>;
      ({ value: commands, warnings } = collectUnknownKeys(() => {
        checkUnknownKeys(map, ["commands"], `${where} frontmatter`, (m) => new ConfigError(m));
        return parseCommandEntries(map.commands, `${where} commands`, { baseDir });
      }));
    }
    body = body.slice(match[0].length);
  }
  const instructions = body.replace(/<!--[\s\S]*?-->/g, "").trim();
  return {
    commands: Object.fromEntries(commands),
    ...(instructions !== "" && { instructions }),
    ...(warnings.length > 0 && { warnings }),
  };
}
