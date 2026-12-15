/**
 * The harness commands the owner may type in a wrapped session's chat
 * (docs/design/headless-wrapper.md#harness-commands, #220): reloading the
 * session's plugins and skills, and managing Claude Code's plugins. They
 * never reach the model.
 *
 * `/reload-plugins` and `/reload-skills` are Claude Code's own commands, and
 * they work in a headless session: written to its stdin, they reload and
 * answer without a model call. The wrapper takes them in either spelling
 * (`/reload_plugins` is the one Telegram can show as a command) and writes
 * Claude Code's. Plugin management runs the `claude plugin` CLI, never
 * through a shell, with names checked against what is installed.
 */

/** How the `claude plugin` CLI is run: arguments only, never a shell. */
export interface PluginCli {
  run(args: string[]): Promise<{ code: number; stdout: string; stderr: string }>;
}

/** An installed plugin, as `claude plugin list --json` reports it. */
export interface InstalledPlugin {
  /** `name@marketplace`. */
  id: string;
  version: string;
  enabled: boolean;
  scope: string;
}

export type HarnessCommand =
  | { kind: "reload"; what: "plugins" | "skills" }
  | { kind: "menu" }
  | { kind: "list" }
  | { kind: "update"; name?: string }
  | { kind: "enable" | "disable"; name: string }
  | { kind: "usage" };

/** The longest text of a CLI's failure shown in the chat. */
const MAX_FAILURE = 400;

/** How a plugin's name may look when the owner types it (checked against the list too). */
const PLUGIN_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}(@[A-Za-z0-9][A-Za-z0-9._-]{0,99})?$/;

/** Plugins Claude Code ships or syncs itself: listed, never updated or uninstalled from here. */
export function managedElsewhere(plugin: InstalledPlugin): boolean {
  return plugin.id.endsWith("@builtin") || plugin.scope === "synced";
}

/**
 * teleclaude itself: disabling or uninstalling it from the wrapper's chat
 * would cut that chat off from the session, so the wrapper doesn't.
 */
export function isTeleclaude(plugin: InstalledPlugin): boolean {
  return plugin.id.split("@")[0] === "teleclaude";
}

/** Why a plugin can't be disabled or uninstalled from the chat, if it can't. */
export function keptHere(plugin: InstalledPlugin): string | undefined {
  if (isTeleclaude(plugin)) {
    return "teleclaude carries this chat: disabling or removing it here would cut the chat off (do it in a terminal)";
  }
  if (managedElsewhere(plugin)) {
    return `${plugin.id} comes with Claude Code`;
  }
  return undefined;
}

/**
 * The harness command an owner's message is, if it is one. `/reload-plugins`
 * comes from Telegram as the command `reload` with `-plugins` after it.
 */
export function harnessCommand(message: {
  text: string;
  command?: { name: string; args: string };
}): HarnessCommand | undefined {
  const reload = /^\/reload[-_](plugins|skills)(@\w+)?\s*$/i.exec(message.text.trim());
  if (reload !== null) {
    return { kind: "reload", what: reload[1]?.toLowerCase() === "skills" ? "skills" : "plugins" };
  }
  const command = message.command;
  if (command === undefined) {
    return undefined;
  }
  const args = command.args.trim().split(/\s+/).filter(Boolean);
  if (command.name !== "plugin" && command.name !== "plugins") {
    return undefined;
  }
  if (args.length === 0) {
    return { kind: "menu" };
  }
  const [op, name, ...rest] = args;
  if (rest.length > 0 || (name !== undefined && !PLUGIN_NAME.test(name))) {
    return { kind: "usage" };
  }
  if (op === "list" && name === undefined) {
    return { kind: "list" };
  }
  if (op === "update") {
    return name === undefined || name === "all" ? { kind: "update" } : { kind: "update", name };
  }
  if ((op === "enable" || op === "disable") && name !== undefined) {
    return { kind: op, name };
  }
  return { kind: "usage" };
}

/** Claude Code's own spelling of a reload command, as written to its stdin. */
export function reloadPrompt(what: "plugins" | "skills"): string {
  return `/reload-${what}`;
}

export const HARNESS_USAGE = [
  "Harness commands:",
  "/reload_plugins (or /reload-plugins): reload the session's plugins",
  "/reload_skills (or /reload-skills): reload its skills",
  "/plugin (or /plugins): the plugins, with buttons to manage them",
  "/plugin list: the installed plugins as text",
  "/plugin update [name|all]: update from their marketplaces",
  "/plugin enable <name>, /plugin disable <name>",
].join("\n");

/** The installed plugins, from the CLI. */
export async function listPlugins(cli: PluginCli): Promise<InstalledPlugin[]> {
  const result = await cli.run(["plugin", "list", "--json"]);
  if (result.code !== 0) {
    throw new Error(failure("claude plugin list", result));
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(result.stdout);
  } catch {
    throw new Error("claude plugin list gave no list");
  }
  if (!Array.isArray(parsed)) {
    throw new Error("claude plugin list gave no list");
  }
  const plugins: InstalledPlugin[] = [];
  for (const entry of parsed) {
    const value = entry as Record<string, unknown> | null;
    if (value === null || typeof value !== "object" || typeof value.id !== "string") {
      continue;
    }
    plugins.push({
      id: value.id,
      version: typeof value.version === "string" ? value.version : "unknown",
      enabled: value.enabled === true,
      scope: typeof value.scope === "string" ? value.scope : "user",
    });
  }
  return plugins;
}

/** The plugins as the chat shows them. */
export function pluginListText(plugins: InstalledPlugin[]): string {
  if (plugins.length === 0) {
    return "No plugins installed.";
  }
  const lines = plugins.map(
    (plugin) =>
      `${plugin.enabled ? "●" : "○"} ${plugin.id} ${plugin.version === "unknown" ? "" : `${plugin.version} `}(${plugin.scope}${plugin.enabled ? "" : ", disabled"})`,
  );
  return `Installed plugins:\n${lines.join("\n")}`;
}

/**
 * The installed plugin a typed name means: its full id, or a name before the
 * `@` that only one has. Undefined when none or several match.
 */
export function findPlugin(plugins: InstalledPlugin[], name: string): InstalledPlugin | undefined {
  const exact = plugins.find((plugin) => plugin.id === name);
  if (exact !== undefined) {
    return exact;
  }
  const short = plugins.filter((plugin) => plugin.id.split("@")[0] === name);
  return short.length === 1 ? short[0] : undefined;
}

/**
 * Updates the marketplaces, then the plugin named (or every plugin installed
 * from a marketplace); a line per plugin. A marketplace-declared install
 * command that changed is not accepted from here: the CLI refuses it without
 * a person at a terminal, and the line says so.
 */
export async function updatePlugins(
  cli: PluginCli,
  name: string | undefined,
): Promise<{ text: string; updated: boolean }> {
  const plugins = await listPlugins(cli);
  let targets: InstalledPlugin[];
  if (name === undefined) {
    targets = plugins.filter((plugin) => !managedElsewhere(plugin));
  } else {
    const found = findPlugin(plugins, name);
    if (found === undefined) {
      return { text: `No installed plugin is called ${name}: see /plugin.`, updated: false };
    }
    if (managedElsewhere(found)) {
      return {
        text: `${found.id} comes with Claude Code: it isn't updated from here.`,
        updated: false,
      };
    }
    targets = [found];
  }
  if (targets.length === 0) {
    return { text: "No plugins to update.", updated: false };
  }
  const lines: string[] = [];
  const marketplaces = await cli.run(["plugin", "marketplace", "update"]);
  if (marketplaces.code !== 0) {
    lines.push(`⚠️ ${failure("Updating the marketplaces", marketplaces)}`);
  }
  let updated = false;
  for (const plugin of targets) {
    const result = await cli.run(["plugin", "update", plugin.id]);
    if (result.code !== 0) {
      lines.push(`⚠️ ${plugin.id}: ${failure("update", result)}`);
      continue;
    }
    updated = true;
    lines.push(`✓ ${plugin.id}: ${firstLine(result.stdout) || "updated"}`);
  }
  const after = await listPlugins(cli).catch(() => undefined);
  if (after !== undefined) {
    for (const plugin of targets) {
      const now = after.find((entry) => entry.id === plugin.id);
      if (now !== undefined && now.version !== plugin.version) {
        lines.push(`${plugin.id}: ${plugin.version} → ${now.version}`);
      }
    }
  }
  return { text: lines.join("\n"), updated };
}

/** Updates the marketplaces the plugins come from. */
export async function updateMarketplaces(cli: PluginCli): Promise<string> {
  const result = await cli.run(["plugin", "marketplace", "update"]);
  return result.code === 0
    ? `✓ Marketplaces updated${firstLine(result.stdout) === "" ? "." : `: ${firstLine(result.stdout)}`}`
    : `⚠️ ${failure("Updating the marketplaces", result)}`;
}

/** Uninstalls an installed plugin from its own scope (never teleclaude or Claude Code's own). */
export async function uninstallPlugin(
  cli: PluginCli,
  name: string,
): Promise<{ text: string; changed: boolean }> {
  const plugins = await listPlugins(cli);
  const found = findPlugin(plugins, name);
  if (found === undefined) {
    return { text: `No installed plugin is called ${name}: see /plugin.`, changed: false };
  }
  const kept = keptHere(found);
  if (kept !== undefined) {
    return { text: `Not uninstalled: ${kept}.`, changed: false };
  }
  const scope = ["user", "project", "local"].includes(found.scope) ? found.scope : "user";
  const result = await cli.run(["plugin", "uninstall", found.id, "--scope", scope]);
  if (result.code !== 0) {
    return { text: `⚠️ ${found.id}: ${failure("uninstall", result)}`, changed: false };
  }
  return { text: `✓ ${found.id} uninstalled.`, changed: true };
}

/** Enables or disables an installed plugin. */
export async function setPluginEnabled(
  cli: PluginCli,
  name: string,
  enable: boolean,
): Promise<{ text: string; changed: boolean }> {
  const plugins = await listPlugins(cli);
  const found = findPlugin(plugins, name);
  if (found === undefined) {
    return { text: `No installed plugin is called ${name}: see /plugin.`, changed: false };
  }
  if (found.enabled === enable) {
    return { text: `${found.id} is already ${enable ? "enabled" : "disabled"}.`, changed: false };
  }
  const kept = enable ? undefined : keptHere(found);
  if (kept !== undefined) {
    return { text: `Not disabled: ${kept}.`, changed: false };
  }
  const result = await cli.run(["plugin", enable ? "enable" : "disable", found.id]);
  if (result.code !== 0) {
    return {
      text: `⚠️ ${found.id}: ${failure(enable ? "enable" : "disable", result)}`,
      changed: false,
    };
  }
  return { text: `✓ ${found.id} ${enable ? "enabled" : "disabled"}.`, changed: true };
}

function firstLine(text: string): string {
  return (text.trim().split("\n")[0] ?? "").slice(0, MAX_FAILURE);
}

function failure(what: string, result: { code: number; stdout: string; stderr: string }): string {
  const said = firstLine(result.stderr) || firstLine(result.stdout);
  return `${what} failed (exit ${result.code})${said === "" ? "" : `: ${said}`}`;
}
