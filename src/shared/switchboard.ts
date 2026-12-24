import { readFileSync } from "node:fs";
import { appendFile, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { SwitchboardConnection } from "./client.js";
import {
  type BotConfig,
  type Config,
  ConfigError,
  DEFAULT_DELEGATE_MODEL,
  DEFAULT_TRIAGE_HISTORY,
  type DelegateConfig,
  type DelegateMode,
  invalidBotError,
  loadClientConfig,
  resolveBot,
  type TriageHandoff,
  type TriageHistory,
  warningsFor,
} from "./config.js";
import { newerBuildNote, newerInstalledBuild, type SwitchboardBuild } from "./installed-builds.js";
import { connectOrStart } from "./launcher.js";
import { stopLegacySidecar } from "./legacy-names.js";
import { type BotPaths, botPaths, ensureRuntimeDir } from "./paths.js";
import { parseProjectFile } from "./project.js";
import { canUseScope, switchboardScopeUnit } from "./scope.js";
import { writeProof } from "./share.js";
import { connectOverSsh, type SshSpawner } from "./ssh-relay.js";
import { switchboardEnv } from "./switchboard-env.js";
import { switchboardServiceStart } from "./switchboard-service.js";
import { buildLabel, pluginRoot, readBuild } from "./version.js";
import { DEFAULT_WIDGETS_CONFIG, type WidgetsConfig } from "./widgets.js";

/**
 * How the plugin side (bridge and ctl) finds a bot's switchboard: the bot named
 * explicitly, or the project's default bot; then connect to its socket,
 * starting the switchboard if needed. A session may use several bots.
 */

export interface SwitchboardTarget {
  bot: BotConfig;
  paths: BotPaths;
  /**
   * Unknown keys the config files had, ignored (paths only), and the other
   * bots set aside because their own section is invalid.
   */
  configWarnings: readonly string[];
}

export async function resolveTarget(
  projectDir: string | undefined,
  botName?: string | undefined,
): Promise<SwitchboardTarget> {
  let config: Config;
  let bot: BotConfig;
  try {
    config = await loadClientConfig();
    bot = botName ? namedBot(config, botName) : resolveBot(config, { projectDir });
  } catch (error) {
    throw withNewerBuildNote(error);
  }
  await ensureRuntimeDir();
  return {
    bot,
    paths: targetPaths(bot),
    configWarnings: configWarningsOf(config, bot.name),
  };
}

/**
 * A config error, with a note when a newer build is installed: the config may have been written
 * for it (a key this build does not know yet), and restarting the session on it is the way out.
 */
export function withNewerBuildNote(
  error: unknown,
  newer: () => SwitchboardBuild | undefined = () =>
    newerInstalledBuild(ownSwitchboard(), pluginRoot()),
): unknown {
  if (!(error instanceof ConfigError)) {
    return error;
  }
  const found = newer();
  return found === undefined
    ? error
    : new ConfigError(`${error.message}; ${newerBuildNote(readBuild(), found.build)}`);
}

/**
 * The config's warnings (for `botName`: all but those about another bot's own
 * section), and a line for each other bot set aside as invalid.
 */
export function configWarningsOf(config: Config, botName?: string): string[] {
  return [
    ...warningsFor(config, botName),
    ...[...(config.invalidBots ?? [])].map(
      ([name, reason]) => `bot "${name}" is set aside, its configuration is invalid: ${reason}`,
    ),
  ];
}

/**
 * A bot's runtime files; a remote bot's socket is the other user's shared one
 * (a bot on another host has none here: it is reached over SSH).
 */
export function targetPaths(bot: BotConfig): BotPaths {
  const paths = botPaths(bot.fileKey);
  return bot.remote?.socket === undefined ? paths : { ...paths, socket: bot.remote.socket };
}

/**
 * Connects to a bot's switchboard, never starting one. On a remote bot's shared
 * socket it first proves this OS user (#225, step 12; see share.ts); a bot on
 * another host is reached over SSH through `teleclaude relay` (step 13).
 */
export async function connectToBot(
  bot: BotConfig,
  deps: { spawn?: SshSpawner; relay?: boolean } = {},
): Promise<SwitchboardConnection> {
  if (bot.remote?.ssh !== undefined) {
    return connectOverSsh(bot.remote.ssh, bot.name, {
      ...deps,
      ...(bot.remote.sandbox !== undefined && { sandbox: bot.remote.sandbox }),
    });
  }
  const socket = targetPaths(bot).socket;
  const connection = await SwitchboardConnection.connect(socket);
  // A sandbox profile's socket: the switchboard knows the link by the socket itself.
  if (bot.remote !== undefined && bot.remote.sandbox === undefined) {
    try {
      await proveUser(connection, socket, deps.relay === true);
    } catch (error) {
      connection.close();
      throw error;
    }
  }
  return connection;
}

/** Proves this OS user on a shared socket: the challenge, the proof file, the check. */
export async function proveUser(
  connection: SwitchboardConnection,
  socket: string,
  /** For `teleclaude relay`: the session it carries names its own user next. */
  relay = false,
): Promise<string> {
  const sessionId = "auth";
  const { challenge } = await connection.request({ type: "auth-challenge", sessionId });
  if (challenge === undefined) {
    throw new Error("the switchboard sent no challenge");
  }
  const file = await writeProof(socket, challenge.nonce);
  try {
    const { principal } = await connection.request({
      type: "auth-prove",
      sessionId,
      ...(relay && { relay: true as const }),
    });
    if (principal === undefined) {
      throw new Error("the switchboard did not say who this is");
    }
    return principal.user;
  } finally {
    await rm(file, { force: true }).catch(() => undefined);
  }
}

/** A remote bot's defaults, asked of its switchboard (the owner's config is not readable here). */
async function remoteDefaults(bot: BotConfig): Promise<{
  delegate?: DelegateConfig;
  widgets?: WidgetsConfig;
}> {
  const connection = await connectToBot(bot);
  try {
    const { botSettings } = await connection.request({ type: "bot-settings", sessionId: "ctl" });
    return {
      ...(botSettings?.delegate !== undefined && {
        delegate: botSettings.delegate as DelegateConfig,
      }),
      ...(botSettings?.widgets !== undefined && { widgets: botSettings.widgets as WidgetsConfig }),
    };
  } finally {
    connection.close();
  }
}

/** The configured bot names and the project's default, without anything secret. */
export async function listBots(projectDir: string | undefined): Promise<{
  bots: string[];
  default: string | null;
  /** Bots on Telegram's test server (canonical names). */
  test: string[];
  /** Bots with no owner-id yet, which only tell people their id. */
  setup: string[];
  /** Bots set aside because their own config section is invalid: name → why. */
  invalid?: Record<string, string>;
}> {
  const config = await loadClientConfig();
  let defaultBot: string | null = null;
  try {
    defaultBot = resolveBot(config, { projectDir }).name;
  } catch (error) {
    if (!(error instanceof ConfigError)) {
      throw error;
    }
  }
  const all = [...config.bots.values()];
  return {
    bots: all.map((bot) => bot.name),
    default: defaultBot,
    test: all.filter((bot) => bot.environment === "test").map((bot) => bot.name),
    setup: all.filter((bot) => bot.setupMode).map((bot) => bot.name),
    ...(config.invalidBots !== undefined && {
      invalid: Object.fromEntries(config.invalidBots),
    }),
  };
}

/** One helper's settings for the plugin: its model, and its instructions when any. */
export interface HelperSettings {
  model: string;
  /**
   * The instructions: the bot's configured ones for this helper, then the
   * project file's (as the plugin read it), each when present.
   */
  instructions?: string;
}

/** The triage helper's settings: a helper's, and the roles it may hand messages to. */
export interface TriageSettings extends HelperSettings {
  /** `delegation.triage.handoff`: each role, and what it takes. */
  handoff?: TriageHandoff[];
  /** With `handoff`: how much of the recent conversation triage reads (`delegation.triage.history`). */
  history?: TriageHistory;
}

/** A bot's delegation defaults for the plugin: mode, and each helper's model and instructions; nothing secret. */
export interface DelegateSettings {
  bot: string;
  mode: DelegateMode;
  /** Whether the config sets delegation defaults for this bot. */
  configured: boolean;
  triage: TriageSettings;
  delegate: HelperSettings;
  /** Where the instructions came from, for display. */
  instructionSources: string[];
}

/** Instruction files larger than this are refused (they go into prompts). */
const MAX_INSTRUCTIONS_BYTES = 64 * 1024;

/** The bot's defaults for handling widget requests (who answers them). */
export async function widgetSettings(
  projectDir: string | undefined,
  botName?: string | undefined,
): Promise<{ bot: string; widgets: WidgetsConfig }> {
  const config = await loadClientConfig();
  const bot = botName ? namedBot(config, botName) : resolveBot(config, { projectDir });
  const widgets = bot.remote === undefined ? bot.widgets : (await remoteDefaults(bot)).widgets;
  return { bot: bot.name, widgets: widgets ?? DEFAULT_WIDGETS_CONFIG };
}

export async function delegateSettings(
  projectDir: string | undefined,
  botName?: string | undefined,
  projectFile?: { text: string; where: string },
): Promise<DelegateSettings> {
  const config = await loadClientConfig();
  const bot = botName ? namedBot(config, botName) : resolveBot(config, { projectDir });
  const delegation = bot.remote === undefined ? bot.delegate : (await remoteDefaults(bot)).delegate;
  const sources: string[] = [];
  let project: string | undefined;
  if (projectFile !== undefined) {
    const { instructions } = parseProjectFile(projectFile.text, projectFile.where, projectDir);
    if (instructions !== undefined && instructions.trim() !== "") {
      project = instructions.trim();
    }
  }
  const helper = (name: "triage" | "delegate"): HelperSettings => {
    const own = delegation?.[name];
    const configured = own?.instructions !== undefined ? cleanInstructions(own.instructions) : "";
    if (configured !== "") {
      sources.push(`the bot's config (delegation.${name})`);
    }
    const instructions = [configured, project ?? ""].filter(Boolean).join("\n\n");
    if (Buffer.byteLength(instructions) > MAX_INSTRUCTIONS_BYTES) {
      throw new ConfigError(`the ${name} instructions are larger than 64 KiB`);
    }
    return {
      model: own?.model ?? DEFAULT_DELEGATE_MODEL,
      ...(instructions !== "" && { instructions }),
    };
  };
  const handoff = delegation?.triage?.handoff;
  const triage: TriageSettings = {
    ...helper("triage"),
    ...(handoff !== undefined &&
      handoff.length > 0 && {
        // What the plugin needs: the roles and what each takes (the switchboard keeps the rest).
        handoff: handoff.map(({ role, description }) => ({ role, description })),
        history: delegation?.triage?.history ?? DEFAULT_TRIAGE_HISTORY,
      }),
  };
  const delegate = helper("delegate");
  if (project !== undefined && projectFile !== undefined) {
    sources.push(projectFile.where);
  }
  return {
    bot: bot.name,
    mode: delegation?.mode ?? "delegate",
    configured: delegation !== undefined,
    triage,
    delegate,
    instructionSources: sources,
  };
}

/** HTML comments are notes for people, not instructions for the model. */
function cleanInstructions(text: string): string {
  return text.replace(/<!--[\s\S]*?-->/g, "").trim();
}

function namedBot(config: Config, name: string): BotConfig {
  const invalid = invalidBotError(config, name);
  if (invalid !== undefined) {
    throw invalid;
  }
  const bot = config.bots.get(name);
  if (bot === undefined) {
    throw new ConfigError(
      `no bot "${name}" is configured; configured: ${[...config.bots.keys()].join(", ")}`,
    );
  }
  return bot;
}

/** The bundled switchboard, next to the bundle that imports this module (`dist/`). */
export function switchboardScript(): string {
  return fileURLToPath(new URL("./switchboard.mjs", import.meta.url));
}

/** This build and its switchboard. */
function ownSwitchboard(): SwitchboardBuild {
  return { script: switchboardScript(), build: readBuild() };
}

/**
 * Connects to the target's switchboard, starting it in the background if none
 * runs: in its own systemd scope where that works (unless the config turns it
 * off), with only the environment it needs.
 */
export async function connectOrStartSwitchboard(
  target: SwitchboardTarget,
): Promise<SwitchboardConnection> {
  if (target.bot.remote !== undefined) {
    // Another user's switchboard: never started (nor restarted, nor stopped) from here.
    return connectToBot(target.bot);
  }
  // A sidecar left from before the rename holds the bot's socket and speaks the
  // old protocol: stopped now, so the switchboard starts below (legacy-names.ts).
  const replaced = await stopLegacySidecar(target.bot.name, target.paths).catch(
    (error: Error) => `could not stop the old sidecar of ${target.bot.name}: ${error.message}`,
  );
  if (replaced !== undefined) {
    await appendFile(
      target.paths.log,
      `[teleclaude launcher] ${new Date().toISOString()} ${replaced}\n`,
      { mode: 0o600 },
    ).catch(() => undefined);
  }
  const useScope = target.bot.switchboardScope && canUseScope();
  // A newer installed build starts it, never this one when it is older (installed-builds.ts).
  const own = ownSwitchboard();
  const start = newerInstalledBuild(own, pluginRoot()) ?? own;
  // A bot whose switchboard is a service (teleclaude service install --switchboard): started
  // through it, never beside it (docs/running-as-a-service.md#a-bot-without-sessions).
  const serviceStart = switchboardServiceStart(target.bot.fileKey, {
    platform: process.platform,
    home: homedir(),
    uid: process.getuid?.() ?? 0,
    readFile: (file) => {
      try {
        return readFileSync(file, "utf8");
      } catch {
        return undefined;
      }
    },
  });
  return connectOrStart({
    connect: () => SwitchboardConnection.connect(target.paths.socket),
    command: [process.execPath, "--no-deprecation", start.script, "--bot", target.bot.name],
    logPath: target.paths.log,
    env: switchboardEnv(),
    ...(useScope && { scopeUnit: switchboardScopeUnit(target.bot.name) }),
    ...(start !== own && {
      startNote: `starting the installed build ${buildLabel(start.build)}, newer than this client's ${buildLabel(own.build)}`,
    }),
    ...(serviceStart !== undefined && { serviceStart }),
  });
}
