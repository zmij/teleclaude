/**
 * `teleclaude settings [save] --bot=<bot> [--yes]`
 * (docs/configuration.md#saving-runtime-settings): the bot's runtime settings
 * that override its config, next to what the config says; with save, and the
 * owner's yes (`--yes`, or the question in a terminal), its switchboard writes
 * them into the config and clears them. The switchboard does the work, as for
 * `/settings save` in Telegram; this only asks it.
 */

import { formatSettingsReport, type SettingsReport } from "../shared/settings.js";

export interface SettingsArgs {
  action: "list" | "save";
  bot?: string;
  /** Save without asking. */
  yes?: boolean;
}

export interface SettingsDeps {
  /** Asks the bot's switchboard (a `runtime-settings` request). */
  request: (
    bot: string | undefined,
    ask: { action: "list" } | { action: "save"; expect: string },
  ) => Promise<SettingsReport>;
  /** A yes-or-no question on the terminal; absent when there is none. */
  ask?: (question: string) => Promise<boolean>;
  out: (line: string) => void;
  err: (line: string) => void;
}

export async function settings(args: SettingsArgs, deps: SettingsDeps): Promise<number> {
  let report: SettingsReport;
  try {
    report = await deps.request(args.bot, { action: "list" });
  } catch (error) {
    deps.err(`teleclaude settings: ${(error as Error).message}`);
    return 1;
  }
  if (args.action === "list" || report.overrides.length === 0) {
    deps.out(formatSettingsReport(report, "teleclaude settings save"));
    return 0;
  }
  if (report.cannotSave !== undefined) {
    deps.out(formatSettingsReport(report));
    return 1;
  }
  deps.out(formatSettingsReport(report));
  if (args.yes !== true) {
    if (deps.ask === undefined) {
      deps.err("teleclaude settings save: not a terminal; add --yes to save without asking");
      return 1;
    }
    if (!(await deps.ask("Save? [y/N] "))) {
      deps.out("Not saved.");
      return 1;
    }
  }
  try {
    const saved = await deps.request(args.bot, { action: "save", expect: report.fingerprint });
    deps.out(formatSettingsReport(saved));
    return 0;
  } catch (error) {
    deps.err(`teleclaude settings save: not saved: ${(error as Error).message}`);
    return 1;
  }
}
