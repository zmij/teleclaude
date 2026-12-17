/**
 * The harness commands the owner may type in a runner session's chat
 * (docs/design/headless-runner.md#harness-commands, #220): reloading the
 * session's plugins and skills, and managing Claude Code's plugins. They
 * never reach the model.
 *
 * `/reload-plugins` and `/reload-skills` are Claude Code's own commands, and
 * they work in a headless session: written to its stdin, they reload and
 * answer without a model call. The chat takes them as Telegram commands,
 * snake case (`/reload_plugins`), and the runner writes Claude Code's
 * spelling. A dashed `/reload-plugins` is no command there: Telegram reads
 * it as `/reload` with the text `-plugins`. Plugin management runs the `claude plugin` CLI, never
 * through a shell, with names checked against what is installed (or, to
 * install, against what the marketplaces offer).
 */

/** How the `claude plugin` CLI is run: arguments only, never a shell. */
export interface PluginCli {
  /** `input`, when given, is written to its stdin (secrets go there, never in the arguments). */
  run(args: string[], input?: string): Promise<{ code: number; stdout: string; stderr: string }>;
}

/** An installed plugin, as `claude plugin list --json` reports it. */
export interface InstalledPlugin {
  /** `name@marketplace`. */
  id: string;
  version: string;
  enabled: boolean;
  scope: string;
  /** It declares options (`userConfig`): `claude plugin configure` sets them. */
  hasOptions?: boolean;
}

/** A configured marketplace, or one the CLI offers plugins from without listing it. */
export interface Marketplace {
  name: string;
  /** Where it comes from: a GitHub repo, a URL or a path; undefined when not listed. */
  from?: string;
  /**
   * Whether `claude plugin marketplace list` lists it (it can be removed);
   * a marketplace only seen in the plugins on offer (one claude.ai hosts) isn't.
   */
  configured: boolean;
}

/** A plugin a marketplace offers that isn't installed, from `claude plugin list --json --available`. */
export interface AvailablePlugin {
  /** `name@marketplace`. */
  id: string;
  name: string;
  marketplace: string;
  description?: string;
  version?: string;
  installs?: number;
}

/** Where a plugin is installed: Claude Code's `--scope`. */
export type InstallScope = "user" | "project" | "local";
export const INSTALL_SCOPES: readonly InstallScope[] = ["user", "project", "local"];

export type HarnessCommand =
  | { kind: "reload"; what: "plugins" | "skills" }
  | { kind: "menu" }
  | { kind: "list" }
  | { kind: "update"; name?: string }
  | { kind: "enable" | "disable"; name: string }
  | { kind: "install"; name: string; scope?: InstallScope }
  | { kind: "search"; query: string }
  | { kind: "marketplaces" }
  | { kind: "marketplace-add"; source: string }
  | { kind: "marketplace-remove"; name: string }
  | { kind: "marketplace-update"; name?: string }
  | { kind: "usage" };

/** The longest text of a CLI's failure shown in the chat. */
const MAX_FAILURE = 400;

/** How a plugin's name may look when the owner types it (checked against the list too). */
const PLUGIN_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}(@[A-Za-z0-9][A-Za-z0-9._-]{0,99})?$/;
/** How a marketplace's name may look. */
const MARKETPLACE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
/**
 * A marketplace's source as `claude plugin marketplace add` takes it (a
 * GitHub repo, a URL or a path): one word, never an option.
 */
const MARKETPLACE_SOURCE = /^[^\s-]\S{0,499}$/;
/** The longest search the menu takes. */
export const MAX_QUERY = 100;

/** Plugins Claude Code ships or syncs itself: listed, never updated or uninstalled from here. */
export function managedElsewhere(plugin: InstalledPlugin): boolean {
  return plugin.id.endsWith("@builtin") || plugin.scope === "synced";
}

/**
 * teleclaude itself: disabling or uninstalling it from the runner's chat
 * would cut that chat off from the session, so the runner doesn't.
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
 * The harness command an owner's message is, if it is one. Only the snake
 * case names count: Telegram commands are `[a-z0-9_]`.
 */
export function harnessCommand(message: {
  text: string;
  command?: { name: string; args: string };
}): HarnessCommand | undefined {
  const reload = /^\/reload_(plugins|skills)(@\w+)?\s*$/i.exec(message.text.trim());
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
  if (op === "search") {
    const query = args.slice(1).join(" ");
    return query === "" || query.length > MAX_QUERY ? { kind: "usage" } : { kind: "search", query };
  }
  if (op === "marketplace" || op === "marketplaces") {
    return marketplaceCommand(args.slice(1));
  }
  if (op === "install" && name !== undefined && PLUGIN_NAME.test(name) && rest.length <= 1) {
    const scope = rest[0];
    if (scope === undefined) {
      return { kind: "install", name };
    }
    return (INSTALL_SCOPES as readonly string[]).includes(scope)
      ? { kind: "install", name, scope: scope as InstallScope }
      : { kind: "usage" };
  }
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

/** `/plugin marketplace …`: list, add, remove or update the marketplaces. */
function marketplaceCommand(args: string[]): HarnessCommand {
  const [op, value, ...rest] = args;
  if (rest.length > 0) {
    return { kind: "usage" };
  }
  if (op === undefined || (op === "list" && value === undefined)) {
    return { kind: "marketplaces" };
  }
  if (op === "add" && value !== undefined && MARKETPLACE_SOURCE.test(value)) {
    return { kind: "marketplace-add", source: value };
  }
  if ((op === "remove" || op === "rm") && value !== undefined && MARKETPLACE_NAME.test(value)) {
    return { kind: "marketplace-remove", name: value };
  }
  if (op === "update") {
    if (value === undefined || value === "all") {
      return { kind: "marketplace-update" };
    }
    return MARKETPLACE_NAME.test(value)
      ? { kind: "marketplace-update", name: value }
      : { kind: "usage" };
  }
  return { kind: "usage" };
}

/** Claude Code's own spelling of a reload command, as written to its stdin. */
export function reloadPrompt(what: "plugins" | "skills"): string {
  return `/reload-${what}`;
}

export const HARNESS_USAGE = [
  "Harness commands:",
  "/reload_plugins: reload the session's plugins",
  "/reload_skills: reload its skills",
  "/plugin (or /plugins): the plugins, with buttons to manage them",
  "/plugin list: the installed plugins as text",
  "/plugin update [name|all]: update from their marketplaces",
  "/plugin enable <name>, /plugin disable <name>",
  "/plugin search <words>: the marketplaces' plugins that match, to install",
  "/plugin install <name[@marketplace]> [user|project|local]: install one (user by default), then set its options",
  "/plugin marketplace [list]: the marketplaces",
  "/plugin marketplace add <owner/repo|url|path>",
  "/plugin marketplace remove <name>",
  "/plugin marketplace update [name|all]",
  "/h_<name> [args]: Claude Code's command or the session's skill <name> (/h_compact is /compact)",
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
      ...(value.hasUserConfig === true && { hasOptions: true }),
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

/** Updates the marketplaces the plugins come from: all of them, or the one named. */
export async function updateMarketplaces(cli: PluginCli, name?: string): Promise<string> {
  const result = await cli.run([
    "plugin",
    "marketplace",
    "update",
    ...(name === undefined ? [] : [name]),
  ]);
  const what = name === undefined ? "Marketplaces" : `Marketplace ${name}`;
  return result.code === 0
    ? `✓ ${what} updated${firstLine(result.stdout) === "" ? "." : `: ${firstLine(result.stdout)}`}`
    : `⚠️ ${failure(`Updating ${name === undefined ? "the marketplaces" : name}`, result)}`;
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

/**
 * The marketplaces: those `claude plugin marketplace list` names, then any
 * other the plugins on offer come from (one claude.ai hosts, say).
 */
export async function listMarketplaces(
  cli: PluginCli,
  available?: AvailablePlugin[],
): Promise<Marketplace[]> {
  const result = await cli.run(["plugin", "marketplace", "list", "--json"]);
  if (result.code !== 0) {
    throw new Error(failure("claude plugin marketplace list", result));
  }
  const parsed = parseJson(result.stdout, "claude plugin marketplace list");
  if (!Array.isArray(parsed)) {
    throw new Error("claude plugin marketplace list gave no list");
  }
  const markets: Marketplace[] = [];
  for (const entry of parsed) {
    const value = entry as Record<string, unknown> | null;
    if (value === null || typeof value !== "object" || typeof value.name !== "string") {
      continue;
    }
    const from = [value.repo, value.url, value.path].find(
      (field): field is string => typeof field === "string" && field !== "",
    );
    markets.push({ name: value.name, ...(from !== undefined && { from }), configured: true });
  }
  for (const plugin of available ?? []) {
    if (!markets.some((market) => market.name === plugin.marketplace)) {
      markets.push({ name: plugin.marketplace, configured: false });
    }
  }
  return markets;
}

/**
 * The plugins the marketplaces offer that aren't installed, the most
 * installed first, then by name.
 */
export async function listAvailable(cli: PluginCli): Promise<AvailablePlugin[]> {
  const result = await cli.run(["plugin", "list", "--json", "--available"]);
  if (result.code !== 0) {
    throw new Error(failure("claude plugin list --available", result));
  }
  const parsed = parseJson(result.stdout, "claude plugin list --available") as {
    available?: unknown;
  } | null;
  if (parsed === null || typeof parsed !== "object" || !Array.isArray(parsed.available)) {
    throw new Error("claude plugin list --available gave no list");
  }
  const plugins: AvailablePlugin[] = [];
  for (const entry of parsed.available) {
    const value = entry as Record<string, unknown> | null;
    if (
      value === null ||
      typeof value !== "object" ||
      typeof value.pluginId !== "string" ||
      !PLUGIN_NAME.test(value.pluginId)
    ) {
      continue;
    }
    const [name = value.pluginId, marketplace = ""] = value.pluginId.split("@");
    plugins.push({
      id: value.pluginId,
      name,
      marketplace: typeof value.marketplaceName === "string" ? value.marketplaceName : marketplace,
      ...(typeof value.description === "string" && { description: value.description }),
      ...(typeof value.version === "string" && { version: value.version }),
      ...(typeof value.installCount === "number" && { installs: value.installCount }),
    });
  }
  return plugins.sort((a, b) => (b.installs ?? 0) - (a.installs ?? 0) || a.id.localeCompare(b.id));
}

/** The plugins on offer whose id or description has every word of the query. */
export function searchAvailable(plugins: AvailablePlugin[], query: string): AvailablePlugin[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return plugins.filter((plugin) => {
    const text = `${plugin.id} ${plugin.description ?? ""}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/**
 * The command a marketplace declares to install a plugin (a command source,
 * or the headersHelper that fetches its archive), as `claude plugin install
 * --json` shows it. Accepting it takes a person: the CLI runs it only with
 * `--accept-command` naming this `sha256`, for exactly this command and
 * catalog.
 */
export interface ShownCommand {
  kind: string;
  command: string;
  mode?: string;
  sha256: string;
}

export interface InstallResult {
  text: string;
  changed: boolean;
  /** The plugin's id: installed now, already, or waiting for its command to be accepted. */
  id?: string;
  /** The command the marketplace declares, waiting for the owner to accept it. */
  shown?: ShownCommand;
  /** With `accept`: the command changed since it was shown, and `shown` is the new one. */
  commandChanged?: boolean;
  /** How many of its options are not set after an install. */
  unsetOptions?: number;
}

/** What `claude plugin install --json` printed: its last line that is a JSON object. */
function installJson(stdout: string): Record<string, unknown> | undefined {
  const lines = stdout.split("\n").reverse();
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) {
      continue;
    }
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Not the result line.
    }
  }
  return undefined;
}

function shownCommand(value: unknown): ShownCommand | undefined {
  const shown = value as Record<string, unknown> | null | undefined;
  if (
    shown === null ||
    typeof shown !== "object" ||
    typeof shown.command !== "string" ||
    typeof shown.sha256 !== "string" ||
    !/^[0-9a-f]{64}$/.test(shown.sha256)
  ) {
    return undefined;
  }
  return {
    kind: typeof shown.kind === "string" ? shown.kind : "command",
    command: shown.command,
    ...(typeof shown.mode === "string" && { mode: shown.mode }),
    sha256: shown.sha256,
  };
}

/**
 * Installs a plugin the marketplaces offer, in a scope (Claude Code's
 * default, user, when none is named). The name is checked against what is
 * on offer first. A plugin whose marketplace declares a command to install
 * it comes back with that command (`shown`) and nothing run: the owner sees
 * it and may accept it, and only then is the install run again with
 * `accept`, its sha256, which the CLI takes for exactly that command. Never
 * `-y`.
 */
export async function installPlugin(
  cli: PluginCli,
  name: string,
  scope: InstallScope = "user",
  accept?: string,
): Promise<InstallResult> {
  if (!PLUGIN_NAME.test(name)) {
    return { text: `${name} isn't a plugin's name.`, changed: false };
  }
  if (accept !== undefined && !/^[0-9a-f]{64}$/.test(accept)) {
    return { text: "That isn't a command's sha256.", changed: false };
  }
  const installed = findPlugin(await listPlugins(cli), name);
  if (installed !== undefined) {
    return {
      text: `${installed.id} is already installed (${installed.scope}).`,
      changed: false,
      id: installed.id,
    };
  }
  const available = await listAvailable(cli);
  const exact = available.find((plugin) => plugin.id === name);
  const matches =
    exact !== undefined ? [exact] : available.filter((plugin) => plugin.name === name);
  const plugin = matches[0];
  if (plugin === undefined) {
    return {
      text: `No marketplace offers a plugin called ${name}: see /plugin search, or update the marketplaces.`,
      changed: false,
    };
  }
  if (matches.length > 1) {
    return {
      text: `Several marketplaces offer ${name}: ${matches.map((entry) => entry.id).join(", ")}. Name one.`,
      changed: false,
    };
  }
  const result = await cli.run([
    "plugin",
    "install",
    plugin.id,
    "--scope",
    scope,
    "--json",
    ...(accept === undefined ? [] : ["--accept-command", accept]),
  ]);
  const json = installJson(result.stdout);
  if (result.code === 0 && (json === undefined || json.outcome === "ok")) {
    const unset = typeof json?.unsetOptionCount === "number" ? json.unsetOptionCount : undefined;
    return {
      text: `✓ ${plugin.id} installed (${scope}).`,
      changed: true,
      id: plugin.id,
      ...(unset !== undefined && { unsetOptions: unset }),
    };
  }
  const shown = shownCommand(json?.shownCommand);
  const said = typeof json?.message === "string" ? json.message : undefined;
  if (shown !== undefined) {
    const matched = (json?.shownCommand as { acceptCommandMatched?: unknown } | undefined)
      ?.acceptCommandMatched;
    if (accept !== undefined && matched === true) {
      // Accepted, and still not run: the CLI says why (inside a Claude Code session, say).
      return {
        text: `⚠️ ${plugin.id}: install failed (exit ${result.code})${said === undefined ? "" : `: ${firstLine(said)}`}`,
        changed: false,
      };
    }
    return {
      text: said ?? `${plugin.id} is installed by running a command on this machine.`,
      changed: false,
      id: plugin.id,
      shown,
      ...(accept !== undefined && { commandChanged: true }),
    };
  }
  if (said !== undefined) {
    return {
      text: `⚠️ ${plugin.id}: install failed (exit ${result.code}): ${firstLine(said)}`,
      changed: false,
    };
  }
  return { text: `⚠️ ${plugin.id}: ${failure("install", result)}`, changed: false };
}

/** The marketplaces as the chat shows them. */
export function marketplaceListText(markets: Marketplace[]): string {
  if (markets.length === 0) {
    return "No marketplaces. Add one: /plugin marketplace add <owner/repo|url|path>";
  }
  const lines = markets.map(
    (market) =>
      `• ${market.name}${market.from === undefined ? "" : ` (${market.from})`}${market.configured ? "" : " (not in your settings)"}`,
  );
  return `Marketplaces:\n${lines.join("\n")}`;
}

/** Adds a marketplace from a GitHub repo, a URL or a path (in Claude Code's default scope, user). */
export async function addMarketplace(cli: PluginCli, source: string): Promise<string> {
  if (!MARKETPLACE_SOURCE.test(source)) {
    return `${source} isn't a marketplace's source: a GitHub owner/repo, a URL or a path.`;
  }
  const result = await cli.run(["plugin", "marketplace", "add", source]);
  return result.code === 0
    ? `✓ ${firstLine(result.stdout) || `Marketplace ${source} added.`}`
    : `⚠️ ${failure(`Adding ${source}`, result)}`;
}

/**
 * Why a marketplace can't be removed from the chat, if it can't: one the
 * settings don't list, or the one teleclaude comes from (removing it would
 * leave teleclaude, and the chat it carries, without its source).
 */
export function marketplaceKept(
  market: Marketplace,
  installed: InstalledPlugin[],
): string | undefined {
  if (!market.configured) {
    return `${market.name} isn't in your settings`;
  }
  if (installed.some((plugin) => isTeleclaude(plugin) && plugin.id.endsWith(`@${market.name}`))) {
    return `teleclaude comes from ${market.name}: removing it here could take the chat with it (do it in a terminal)`;
  }
  return undefined;
}

/** Removes a configured marketplace (never teleclaude's). */
export async function removeMarketplace(
  cli: PluginCli,
  name: string,
): Promise<{ text: string; changed: boolean }> {
  const market = (await listMarketplaces(cli)).find((entry) => entry.name === name);
  if (market === undefined) {
    return { text: `No marketplace is called ${name}: see /plugin marketplace.`, changed: false };
  }
  const kept = marketplaceKept(market, await listPlugins(cli));
  if (kept !== undefined) {
    return { text: `Not removed: ${kept}.`, changed: false };
  }
  const result = await cli.run(["plugin", "marketplace", "remove", market.name]);
  if (result.code !== 0) {
    return { text: `⚠️ ${failure(`Removing ${market.name}`, result)}`, changed: false };
  }
  return { text: `✓ Marketplace ${market.name} removed.`, changed: true };
}

function parseJson(text: string, what: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${what} gave no list`);
  }
}

export function firstLine(text: string): string {
  return (text.trim().split("\n")[0] ?? "").slice(0, MAX_FAILURE);
}

export function failure(
  what: string,
  result: { code: number; stdout: string; stderr: string },
): string {
  const said = firstLine(result.stderr) || firstLine(result.stdout);
  return `${what} failed (exit ${result.code})${said === "" ? "" : `: ${said}`}`;
}
