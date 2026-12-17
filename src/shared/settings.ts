/**
 * Runtime settings (docs/configuration.md#saving-runtime-settings): the bot's
 * settings the owner changed at runtime (a tool, a Telegram command), kept in
 * the bot's store and winning over its config, and what `settings save`
 * writes back to the config. Shared by the switchboard, `/settings` and
 * `teleclaude settings`.
 */

export const SETTINGS_ACTIONS = ["list", "save"] as const;
export type SettingsAction = (typeof SETTINGS_ACTIONS)[number];

/** One runtime setting that differs from the config. */
export interface SettingsOverride {
  /** The config key it is written to, e.g. `watch.all.-1001234` or `budget-alert`. */
  setting: string;
  /** What changed it, e.g. `all_watch` or `/budget_alert`. */
  by: string;
  /** The group's title, for a group's setting, when known. */
  title?: string;
  /** The config's value, as the switchboard has it (`not set` when absent). */
  config: string;
  /** The value in force. */
  runtime: string;
}

/** The runtime settings, and what a save would write or wrote. */
export interface SettingsReport {
  overrides: SettingsOverride[];
  /** Names the overrides listed: a save asked with another one is refused (they changed). */
  fingerprint: string;
  /** The files a save writes (config.yaml, or the bot's settings file for keys kept there). */
  files: string[];
  /** Why the settings can't be saved here, when they can't. */
  cannotSave?: string;
  /** After a save: the files written and their backups. */
  saved?: { files: string[]; backups: string[] };
}

/** The overrides, one line each, as `/settings` and `teleclaude settings` show them. */
export function formatOverrides(overrides: readonly SettingsOverride[]): string[] {
  return overrides.map((override) => {
    const title = override.title === undefined ? "" : ` (${override.title})`;
    return `${override.setting}${title}: config ${override.config}, now ${override.runtime} (${override.by})`;
  });
}

/**
 * The whole report as text: the overrides, and where a save writes them.
 * `save` names the command that saves them (`/settings save`); without it,
 * the text asks whether to save (the confirmation).
 */
export function formatSettingsReport(report: SettingsReport, save?: string): string {
  if (report.saved !== undefined) {
    if (report.saved.files.length === 0) {
      return "Nothing to save: no runtime settings override the config.";
    }
    const backups =
      report.saved.backups.length > 0 ? ` (backup: ${report.saved.backups.join(", ")})` : "";
    return (
      `Saved to ${report.saved.files.join(" and ")}${backups}. The runtime settings are cleared: ` +
      "the config alone decides."
    );
  }
  if (report.overrides.length === 0) {
    return "No runtime settings override the config: it alone decides.";
  }
  const lines = [
    "Runtime settings that override the config:",
    ...formatOverrides(report.overrides).map((line) => `- ${line}`),
  ];
  const files = report.files.join(" and ");
  lines.push(
    report.cannotSave !== undefined
      ? `They can't be saved into the config here: ${report.cannotSave}.`
      : save !== undefined
        ? `${save} writes them to ${files} (a backup first) and clears them here.`
        : `Write them to ${files} (a backup first) and clear them here, so the config alone decides?`,
  );
  return lines.join("\n");
}
