/**
 * Pure helpers for /teleclaude status, kept apart from the plugin module so
 * they can be unit-tested (the plugin itself runs only inside Claude Code).
 */

/** "This sidecar runs another build" when its version differs from the plugin's. */
export function olderBuildHint(
  sidecar: string | undefined,
  plugin: string | undefined,
): string | undefined {
  if (sidecar === undefined || plugin === undefined || sidecar === plugin) {
    return undefined;
  }
  return `This sidecar runs build ${sidecar}, not this plugin's ${plugin}; run /teleclaude restart to switch.`;
}

/** A short duration: 42s, 5m, 3h, 2d. */
export function shortAge(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 90) {
    return `${seconds}s`;
  }
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) {
    return `${minutes}m`;
  }
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours}h` : `${Math.round(hours / 24)}d`;
}
