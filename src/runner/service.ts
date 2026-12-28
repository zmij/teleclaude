/**
 * `teleclaude service`: installs a session as a service of the user's service
 * manager, a systemd user unit on Linux or a launchd agent on macOS
 * (docs/design/service-setup.md, step 6). The service runs the headless
 * runner (`teleclaude run --config <file>`), or `claude remote-control` with
 * `--remote-control`.
 *
 * The unit and plist texts are pure functions; everything that touches the
 * system (files, systemctl, launchctl) goes through `ServiceDeps`, so tests
 * never call the service manager. It writes only the unit or plist (under
 * ~/.config/systemd/user or ~/Library/LaunchAgents), never runs sudo, and never
 * puts anything but PATH (and the bot's name) into the service's environment.
 */
import path from "node:path";
import { isTransientDir, LAUNCHER_MARKER, launcherPath } from "../shared/cli-launcher.js";
import {
  launchdLabel,
  launchdPlistPath,
  PLIST_MARKER_KEY,
  SERVICE_MARKER,
  SWITCHBOARD_SERVICE_PREFIX,
  switchboardServiceName,
  systemdUnitName,
  systemdUnitPath,
  UNIT_MARKER_KEY,
} from "../shared/switchboard-service.js";

export {
  launchdLabel,
  launchdPlistPath,
  PLIST_MARKER_KEY,
  SERVICE_MARKER,
  switchboardServiceName,
  systemdUnitName,
  systemdUnitPath,
  UNIT_MARKER_KEY,
};

/** The Codex proxy's service (docs/codex.md): no session's service may take its name. */
export const PROXY_SERVICE_NAME = "proxy";

export const SERVICE_ACTIONS = ["install", "list", "status", "restart", "uninstall"] as const;
export type ServiceAction = (typeof SERVICE_ACTIONS)[number];

export interface ServiceArgs {
  action: ServiceAction;
  /** The service's name: teleclaude-<name>.service, com.teleclaude.<name>. */
  name?: string;
  /** --config: the runner config the service runs with. */
  config?: string;
  /** --dir: the service's folder (default: the config's `dir`, else the config's folder). */
  dir?: string;
  /** --bot: the bot (`teleclaude run --bot`, or TELECLAUDE_BOT for remote control). */
  bot?: string;
  /** --path: the service's PATH as given, instead of the one made here. */
  path?: string;
  /** --remote-control: run `claude remote-control` instead of the runner. */
  remoteControl: boolean;
  /**
   * --switchboard: the bot's switchboard (`--bot`) instead of a session: installed as
   * `switchboard-<bot>`, and named so by status, restart and uninstall.
   */
  switchboard?: boolean;
  /** --dry-run: print the file and the commands, change nothing. */
  dryRun: boolean;
  /**
   * --codex / --no-codex: whether the session uses Codex models through the proxy
   * (docs/codex.md); unset: the config's model.provider, else ask when there is a terminal.
   */
  codex?: boolean;
  /** After `--`: claude's arguments (the runner passes them on after its own `--`). */
  extraArgs: string[];
}

/** What the service runs, and how. */
export interface ServiceSpec {
  name: string;
  description: string;
  /** Absolute. */
  workingDir: string;
  /** The program and its arguments; the program's path is absolute. */
  command: string[];
  /** Environment of the service, in order (PATH first). */
  env: [string, string][];
  /**
   * When the service manager starts it again: `always` (the runner, which restarts
   * claude itself and exits only when stopped or broken) or `on-failure`.
   */
  restart: "always" | "on-failure";
  /**
   * systemd: `Restart=always` too (the runner's units keep on-failure, which their
   * tests settled on). A switchboard's: it exits 0 when asked to restart.
   */
  systemdRestartAlways?: boolean;
  /** Seconds before the service manager starts it again (default 15). */
  restartSec?: number;
  /**
   * systemd: SIGTERM to the main process only (`KillMode=mixed`), which passes it on to
   * its child, so the child isn't signalled twice; the rest get SIGKILL after the timeout.
   */
  killMainOnly?: boolean;
  /** macOS: the log files. */
  logs?: { out: string; err: string };
}

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** A service name that is safe in a unit name, a launchd label and a file name. */
export function validServiceName(name: string): boolean {
  return NAME.test(name);
}

/** A name made of a folder's name: what can't go into a service name becomes "-". */
export function serviceNameOf(folder: string): string {
  const base = path.basename(path.resolve(folder));
  const cleaned = base
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[^A-Za-z0-9]+/, "")
    .slice(0, 64);
  return cleaned === "" ? "session" : cleaned;
}

export function launchdLogs(home: string, name: string): { out: string; err: string } {
  const dir = path.join(home, "Library", "Logs");
  return {
    out: path.join(dir, `teleclaude-${name}.out.log`),
    err: path.join(dir, `teleclaude-${name}.err.log`),
  };
}

function noNewlines(spec: ServiceSpec): void {
  const values = [
    spec.name,
    spec.description,
    spec.workingDir,
    ...spec.command,
    ...spec.env.flat(),
    ...(spec.logs === undefined ? [] : [spec.logs.out, spec.logs.err]),
  ];
  if (values.some((value) => /[\n\r\0]/.test(value))) {
    throw new Error("a service's paths and arguments can't contain line breaks");
  }
}

/** systemd's specifiers: % starts one, so a literal % is %%. */
function systemdLiteral(value: string): string {
  return value.replace(/%/g, "%%");
}

/** One ExecStart word: bare when it is plain, else double-quoted, with $ and % escaped. */
export function systemdWord(value: string): string {
  if (/^[A-Za-z0-9_@+=:,./-]+$/.test(value)) {
    return value;
  }
  const escaped = value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return `"${systemdLiteral(escaped).replace(/\$/g, "$$$$")}"`;
}

function systemdEnvironment(key: string, value: string): string {
  const escaped = `${key}=${value}`.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return `Environment="${systemdLiteral(escaped)}"`;
}

/** The systemd user unit for a spec. */
export function systemdUnit(spec: ServiceSpec): string {
  noNewlines(spec);
  return [
    `# ${SERVICE_MARKER}; \`teleclaude service uninstall ${spec.name}\` removes it`,
    "[Unit]",
    `Description=${systemdLiteral(spec.description)}`,
    `${UNIT_MARKER_KEY}=${spec.name}`,
    "After=network-online.target",
    "Wants=network-online.target",
    "",
    "[Service]",
    `WorkingDirectory=${systemdLiteral(spec.workingDir)}`,
    ...spec.env.map(([key, value]) => systemdEnvironment(key, value)),
    `ExecStart=${spec.command.map(systemdWord).join(" ")}`,
    // The runner exits by itself only when stopped (0) or broken; either way
    // on-failure is what the tested units use. A switchboard exits 0 when asked to
    // restart (a newer build's handover, /teleclaude restart): always.
    `Restart=${spec.systemdRestartAlways === true ? "always" : "on-failure"}`,
    `RestartSec=${spec.restartSec ?? 15}`,
    ...(spec.killMainOnly === true ? ["KillMode=mixed"] : []),
    "",
    "[Install]",
    "WantedBy=default.target",
    "",
  ].join("\n");
}

function xml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** The launchd agent's plist for a spec (the shape tested on macOS, docs/running-as-a-service.md). */
export function launchdPlist(spec: ServiceSpec): string {
  noNewlines(spec);
  const string = (value: string) => `<string>${xml(value)}</string>`;
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    `<!-- ${SERVICE_MARKER}; \`teleclaude service uninstall ${xml(spec.name)}\` removes it -->`,
    '<plist version="1.0">',
    "<dict>",
    `  <key>${PLIST_MARKER_KEY}</key>`,
    "  <true/>",
    "  <key>Label</key>",
    `  ${string(launchdLabel(spec.name))}`,
    "  <key>ProgramArguments</key>",
    "  <array>",
    ...spec.command.map((word) => `    ${string(word)}`),
    "  </array>",
    "  <key>WorkingDirectory</key>",
    `  ${string(spec.workingDir)}`,
    "  <key>EnvironmentVariables</key>",
    "  <dict>",
    ...spec.env.flatMap(([key, value]) => [`    <key>${xml(key)}</key>`, `    ${string(value)}`]),
    "  </dict>",
    "  <key>RunAtLoad</key>",
    "  <true/>",
    "  <key>KeepAlive</key>",
    ...(spec.restart === "always"
      ? ["  <true/>"]
      : ["  <dict>", "    <key>SuccessfulExit</key>", "    <false/>", "  </dict>"]),
    "  <key>ThrottleInterval</key>",
    `  <integer>${spec.restartSec ?? 15}</integer>`,
  ];
  if (spec.logs !== undefined) {
    lines.push(
      "  <key>StandardOutPath</key>",
      `  ${string(spec.logs.out)}`,
      "  <key>StandardErrorPath</key>",
      `  ${string(spec.logs.err)}`,
    );
  }
  lines.push("</dict>", "</plist>", "");
  return lines.join("\n");
}

/** Where the service's PATH may look, besides node's and claude's folders. */
export function servicePathCandidates(home: string, platform: NodeJS.Platform): string[] {
  const local = path.join(home, ".local", "bin");
  return platform === "darwin"
    ? [local, "/opt/homebrew/bin", "/usr/local/bin"]
    : [local, "/usr/local/bin"];
}

/** The system folders every service's PATH ends with. */
export const SYSTEM_PATH_DIRS = ["/usr/bin", "/bin", "/usr/sbin", "/sbin"];

/**
 * The service's PATH, made small on purpose rather than copied from the installing
 * shell (whose PATH holds project tools and per-shell or per-boot folders that are
 * gone by the service's next start): node's folder and claude's (as found on PATH,
 * symlinks not resolved, so they follow upgrades), then those of ~/.local/bin,
 * /opt/homebrew/bin (macOS) and /usr/local/bin that exist, then the system folders.
 * Per-shell and per-boot folders and Claude Code's plugin folders never go in.
 */
export function servicePath(options: {
  home: string;
  platform: NodeJS.Platform;
  nodeDir: string | undefined;
  claudeDir: string | undefined;
  /** Whether a folder exists (only the optional ones are asked about). */
  exists: (dir: string) => boolean;
}): string {
  const pluginsDir = path.join(options.home, ".claude", "plugins");
  const entries: string[] = [];
  const add = (entry: string | undefined) => {
    if (entry === undefined || entry === "" || !path.isAbsolute(entry)) {
      return;
    }
    const normal = path.resolve(entry);
    if (
      normal === pluginsDir ||
      normal.startsWith(`${pluginsDir}${path.sep}`) ||
      isTransientDir(normal) ||
      entries.includes(normal)
    ) {
      return;
    }
    entries.push(normal);
  };
  add(options.nodeDir);
  add(options.claudeDir);
  for (const dir of servicePathCandidates(options.home, options.platform)) {
    if (options.exists(dir)) {
      add(dir);
    }
  }
  for (const dir of SYSTEM_PATH_DIRS) {
    add(dir);
  }
  return entries.join(":");
}

/** A command as `--dry-run` prints it: shell-quoted where needed. */
export function shellLine(argv: readonly string[]): string {
  return argv
    .map((word) =>
      /^[A-Za-z0-9_@%+=:,./-]+$/.test(word) ? word : `'${word.replace(/'/g, `'\\''`)}'`,
    )
    .join(" ");
}

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

export type CommandResolution = { ok: true; argv: string[] } | { ok: false; message: string };

/**
 * How a service starts `teleclaude`, on a path that outlives plugin updates: the
 * `/teleclaude install-cli` launcher when it is there (it finds the installed plugin
 * version at each start); else, for a checkout, node and this script. The installed
 * plugin's own folder is versioned and replaced by updates, so it is never used.
 */
export function teleclaudeCommandOf(options: {
  home: string;
  /** This script (dist/teleclaude.mjs), resolved. */
  script: string;
  /** The node to run it with (a stable path, see stableNodePath). */
  nodePath: string;
  /** The launcher's text, if there is one. */
  launcherText: string | undefined;
}): CommandResolution {
  const launcher = launcherPath(options.home);
  if (options.launcherText?.includes(LAUNCHER_MARKER)) {
    return { ok: true, argv: [launcher] };
  }
  const parts = path.resolve(options.script).split(path.sep);
  const cache = parts.findIndex(
    (part, index) => part === "plugins" && parts[index + 1] === "cache",
  );
  if (cache !== -1) {
    return {
      ok: false,
      message:
        "run /teleclaude install-cli once in a Claude Code session first: it writes " +
        `${launcher}, which follows plugin updates; the plugin's own folder changes with each update`,
    };
  }
  return { ok: true, argv: [options.nodePath, path.resolve(options.script)] };
}

/** The system as `teleclaude service` sees it. */
export interface ServiceDeps {
  platform: NodeJS.Platform;
  home: string;
  uid: number;
  user: string;
  cwd: string;
  /** A file's text, or undefined when there is none. */
  readFile: (file: string) => Promise<string | undefined>;
  /** The last lines of a file (a log), or undefined when there is none. */
  tailFile: (file: string, lines: number) => Promise<string[] | undefined>;
  /** Whether a file or folder exists. */
  exists: (file: string) => Promise<boolean>;
  /** Writes a file, making its folder. */
  writeFile: (file: string, text: string) => Promise<void>;
  makeDir: (dir: string) => Promise<void>;
  removeFile: (file: string) => Promise<void>;
  /** A folder's entries; none when it doesn't exist. */
  listDir: (dir: string) => Promise<string[]>;
  run: (program: string, args: string[]) => Promise<RunResult>;
  sleep: (ms: number) => Promise<void>;
  /** How the service starts `teleclaude` (a stable path, never a plugin version's folder). */
  teleclaudeCommand: () => Promise<CommandResolution>;
  /** claude's absolute path, if found. */
  claudePath: () => Promise<string | undefined>;
  /**
   * The folder of the node that services should use, if known: one that follows
   * upgrades (a PATH or well-known folder whose node is this one), not the resolved
   * versioned folder when such a link exists.
   */
  nodeDir: () => Promise<string | undefined>;
  /**
   * The runner config's folder (`dir`) and model provider, or throws when the file is
   * missing or wrong.
   */
  loadConfig: (file: string) => { dir?: string; provider?: string };
  /** Asks a yes-or-no question on the terminal; undefined when there is none. */
  ask?: (question: string) => Promise<boolean>;
  /**
   * Installs the Codex proxy and signs it in (docs/codex.md); false when the proxy
   * could not be installed (a failed sign-in is only a warning).
   */
  setUpCodex: (dryRun: boolean) => Promise<boolean>;
  /**
   * The configured bot a switchboard service is for: its canonical name and file key
   * (`test.mybot` on the test server); throws when there is no such local bot.
   */
  switchboardBot?: (name: string) => Promise<{ name: string; fileKey: string }>;
  /**
   * Asks the bot's running switchboard, if one answers, to shut down so its service takes
   * over (a graceful restart request); what happened, for the output.
   */
  handOver?: (bot: string) => Promise<string>;
  out: (text: string) => void;
  err: (line: string) => void;
}

export type Manager = "systemd" | "launchd";

export function managerOf(platform: NodeJS.Platform): Manager | undefined {
  return platform === "linux" ? "systemd" : platform === "darwin" ? "launchd" : undefined;
}

/** Runs `teleclaude service <action>`; the exit code. */
export async function service(args: ServiceArgs, deps: ServiceDeps): Promise<number> {
  const manager = managerOf(deps.platform);
  if (manager === undefined) {
    deps.err(`teleclaude service: ${deps.platform} isn't supported (Linux and macOS are)`);
    return 1;
  }
  switch (args.action) {
    case "install":
      return args.switchboard === true
        ? installSwitchboard(args, manager, deps)
        : install(args, manager, deps);
    case "list":
      return list(manager, deps);
    case "status":
    case "restart":
    case "uninstall": {
      let name = args.name as string;
      if (args.switchboard === true) {
        const bot = await switchboardBotOf(args, deps);
        if (!bot.ok) {
          deps.err(`teleclaude service ${args.action}: ${bot.message}`);
          return 2;
        }
        name = switchboardServiceName(bot.fileKey);
      }
      const file = serviceFile(manager, deps.home, name);
      const text = await deps.readFile(file);
      if (text === undefined) {
        deps.err(`teleclaude service: there is no service ${name} (no ${file})`);
        return 1;
      }
      if (!isOurs(manager, name, text)) {
        deps.err(`teleclaude service: ${notOurs(manager, name, file, deps.uid)}`);
        return 1;
      }
      if (args.action === "status") {
        return status(name, manager, deps);
      }
      if (args.action === "restart") {
        return restart(name, manager, deps, args.dryRun);
      }
      return uninstall(name, file, manager, deps, args.dryRun);
    }
  }
}

/** The bot `--switchboard --bot` names, as the config has it. */
async function switchboardBotOf(
  args: ServiceArgs,
  deps: ServiceDeps,
): Promise<{ ok: true; name: string; fileKey: string } | { ok: false; message: string }> {
  if (args.bot === undefined) {
    return { ok: false, message: "--switchboard needs --bot <bot>" };
  }
  if (deps.switchboardBot === undefined) {
    return { ok: false, message: "the bots' config can't be read here" };
  }
  try {
    return { ok: true, ...(await deps.switchboardBot(args.bot)) };
  } catch (error) {
    return { ok: false, message: (error as Error).message };
  }
}

/** Seconds before a switchboard's service is started again after it exits. */
export const SWITCHBOARD_RESTART_SEC = 5;

/**
 * Installs the bot's switchboard as a service (`--switchboard --bot <bot>`): it runs
 * `teleclaude switchboard --bot <bot>` through the launcher, which follows plugin updates,
 * at boot or login and whether or not a session is attached, and is started again when it
 * exits (a restart request exits 0). A switchboard already running for the bot is asked to
 * hand over, so the service's takes over at once.
 */
async function installSwitchboard(
  args: ServiceArgs,
  manager: Manager,
  deps: ServiceDeps,
): Promise<number> {
  const bot = await switchboardBotOf(args, deps);
  if (!bot.ok) {
    deps.err(`teleclaude service install: ${bot.message}`);
    return 2;
  }
  const teleclaude = await deps.teleclaudeCommand();
  if (!teleclaude.ok) {
    deps.err(`teleclaude service install: ${teleclaude.message}`);
    return 2;
  }
  const name = switchboardServiceName(bot.fileKey);
  if (!validServiceName(name)) {
    deps.err(`teleclaude service install: "${name}" can't be a service name`);
    return 2;
  }
  const spec: ServiceSpec = {
    name,
    description: `teleclaude: the switchboard of ${bot.name}`,
    workingDir: deps.home,
    command: [...teleclaude.argv, "switchboard", "--bot", bot.name],
    env: [
      ["PATH", await pathFor(args, deps)],
      ["TELECLAUDE_SERVICE", manager],
    ],
    restart: "always",
    systemdRestartAlways: true,
    restartSec: SWITCHBOARD_RESTART_SEC,
    killMainOnly: true,
  };
  if (manager === "launchd") {
    spec.logs = launchdLogs(deps.home, name);
  }
  const handOver = async () => {
    if (args.dryRun) {
      deps.out(`would ask a switchboard of ${bot.name} that runs now to hand over\n`);
      return;
    }
    if (deps.handOver !== undefined) {
      deps.out(`${await deps.handOver(bot.name)}\n`);
    }
  };
  if (!(await writeService(spec, manager, deps, args.dryRun, handOver))) {
    return 1;
  }
  if (args.dryRun) {
    return 0;
  }
  deps.out(
    `the switchboard of ${bot.name} runs as this service: it starts at ${manager === "systemd" ? "boot (with linger) or login" : "login"} and is started again when it exits; sessions start it through the service\n`,
  );
  return 0;
}

/** The service's PATH: --path as given, else made small (see servicePath). */
async function pathFor(args: ServiceArgs, deps: ServiceDeps): Promise<string> {
  if (args.path !== undefined) {
    return args.path;
  }
  const nodeDir = await deps.nodeDir();
  const claude = await deps.claudePath();
  const existing = new Set<string>();
  for (const dir of servicePathCandidates(deps.home, deps.platform)) {
    if (await deps.exists(dir)) {
      existing.add(dir);
    }
  }
  return servicePath({
    home: deps.home,
    platform: deps.platform,
    nodeDir,
    claudeDir: claude === undefined ? undefined : path.dirname(claude),
    exists: (dir) => existing.has(dir),
  });
}

/** XML text's entities, as a plist writes them. */
function unxml(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

/** A plist's ProgramArguments, as far as a plain XML plist shows them. */
function plistProgramArguments(text: string): string[] {
  const array = /<key>\s*ProgramArguments\s*<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(text)?.[1];
  if (array === undefined) {
    return [];
  }
  return [...array.matchAll(/<string>([\s\S]*?)<\/string>/g)].map((match) =>
    unxml(match[1] as string),
  );
}

/**
 * Whether a unit or plist was written by `teleclaude service install`: its comment
 * line, its marker key (kept by edits that drop comments), or, for a plist from
 * before the key that lost its comment, its label and a ProgramArguments that runs
 * teleclaude's runner or claude remote-control.
 */
export function isOurs(manager: Manager, name: string, text: string): boolean {
  if (text.includes(SERVICE_MARKER)) {
    return true;
  }
  if (manager === "systemd") {
    return new RegExp(`^\\s*${UNIT_MARKER_KEY}\\s*=`, "m").test(text);
  }
  if (new RegExp(`<key>\\s*${PLIST_MARKER_KEY}\\s*</key>`).test(text)) {
    return true;
  }
  const label = /<key>\s*Label\s*<\/key>\s*<string>([\s\S]*?)<\/string>/.exec(text)?.[1];
  if (label === undefined || unxml(label).trim() !== launchdLabel(name)) {
    return false;
  }
  const argv = plistProgramArguments(text);
  const program = path.basename(argv[0] ?? "");
  return (
    (program === "teleclaude" && argv[1] === "run") ||
    (path.basename(argv[1] ?? "") === "teleclaude.mjs" && argv[2] === "run") ||
    (program === "claude" && argv[1] === "remote-control")
  );
}

/** Why a file is left alone, and how to remove it by hand. */
function notOurs(manager: Manager, name: string, file: string, uid: number): string {
  const byHand =
    manager === "systemd"
      ? `systemctl --user disable --now ${systemdUnitName(name)}; rm ${shellLine([file])}; systemctl --user daemon-reload`
      : `launchctl bootout gui/${uid}/${launchdLabel(name)}; rm ${shellLine([file])}`;
  return `${file} wasn't written by teleclaude service; leaving it alone. To remove it by hand: ${byHand}`;
}

function serviceFile(manager: Manager, home: string, name: string): string {
  return manager === "systemd" ? systemdUnitPath(home, name) : launchdPlistPath(home, name);
}

async function buildSpec(
  args: ServiceArgs,
  manager: Manager,
  deps: ServiceDeps,
): Promise<
  { ok: true; spec: ServiceSpec; codexInConfig: boolean } | { ok: false; message: string }
> {
  const pathValue = await pathFor(args, deps);
  // TELECLAUDE_SERVICE: the session's `service` fact (docs/design/session-metadata.md).
  const env: [string, string][] = [
    ["PATH", pathValue],
    ["TELECLAUDE_SERVICE", manager],
  ];
  let workingDir: string;
  let command: string[];
  let name = args.name;
  let description: string;
  let codexInConfig = false;
  if (args.remoteControl) {
    if (args.config !== undefined) {
      return { ok: false, message: "--remote-control runs claude, not the runner: no --config" };
    }
    workingDir = path.resolve(deps.cwd, args.dir ?? ".");
    name ??= serviceNameOf(workingDir);
    const claude = await deps.claudePath();
    if (claude === undefined) {
      return {
        ok: false,
        message: "claude isn't on PATH or in ~/.local/bin; install Claude Code first",
      };
    }
    command = [claude, "remote-control", "--name", name, ...args.extraArgs];
    if (args.bot !== undefined) {
      env.push(["TELECLAUDE_BOT", args.bot]);
    }
    description = `teleclaude: ${name} (claude remote-control)`;
  } else {
    if (args.config === undefined) {
      return {
        ok: false,
        message: "install needs --config <runner config> (or --remote-control)",
      };
    }
    const configFile = path.resolve(deps.cwd, args.config);
    let configDir: string | undefined;
    try {
      const loaded = deps.loadConfig(configFile);
      configDir = loaded.dir;
      codexInConfig = loaded.provider === "codex";
    } catch (error) {
      return { ok: false, message: (error as Error).message };
    }
    workingDir = path.resolve(deps.cwd, args.dir ?? configDir ?? path.dirname(configFile));
    name ??= serviceNameOf(path.dirname(configFile));
    const teleclaude = await deps.teleclaudeCommand();
    if (!teleclaude.ok) {
      return { ok: false, message: teleclaude.message };
    }
    command = [...teleclaude.argv, "run", "--config", configFile];
    // The session's name, too (its topic's): only one given here, else the config's or its folder's.
    if (args.name !== undefined) {
      command.push("--name", args.name);
    }
    if (args.bot !== undefined) {
      command.push("--bot", args.bot);
    }
    if (args.extraArgs.length > 0) {
      command.push("--", ...args.extraArgs);
    }
    description = `teleclaude: ${name} (runner)`;
  }
  if (!validServiceName(name)) {
    return {
      ok: false,
      message: `"${name}" can't be a service name: letters, digits, ".", "_" and "-", starting with a letter or digit`,
    };
  }
  if (name.startsWith(SWITCHBOARD_SERVICE_PREFIX)) {
    return {
      ok: false,
      message: `"${name}": names starting with ${SWITCHBOARD_SERVICE_PREFIX} are switchboards' (--switchboard); give the session another --name`,
    };
  }
  if (name === PROXY_SERVICE_NAME) {
    return {
      ok: false,
      message: `"${name}" is the Codex proxy's service; give the session another --name`,
    };
  }
  const spec: ServiceSpec = {
    name,
    description,
    workingDir,
    command,
    env,
    restart: args.remoteControl ? "on-failure" : "always",
  };
  if (manager === "launchd") {
    spec.logs = launchdLogs(deps.home, name);
  }
  return { ok: true, spec, codexInConfig };
}

/** Prints and (unless dry) runs a command; false when it failed. */
async function step(
  deps: ServiceDeps,
  dryRun: boolean,
  program: string,
  args: string[],
  options: { quiet?: boolean; silent?: boolean } = {},
): Promise<RunResult> {
  if (options.silent !== true) {
    deps.out(`${dryRun ? "would run" : "running"}: ${shellLine([program, ...args])}\n`);
  }
  if (dryRun) {
    return { code: 0, stdout: "", stderr: "" };
  }
  const result = await deps.run(program, args);
  if (result.code !== 0 && options.quiet !== true) {
    const detail = result.stderr.trim() || result.stdout.trim();
    deps.err(`  failed (exit ${result.code})${detail === "" ? "" : `: ${detail}`}`);
  }
  return result;
}

/** The question `service install` asks when neither --codex nor the config decides. */
export const CODEX_QUESTION =
  "Use Codex (OpenAI) models for this session, through a local CLIProxyAPI proxy signed in " +
  "to your ChatGPT account? [y/N] ";

async function install(args: ServiceArgs, manager: Manager, deps: ServiceDeps): Promise<number> {
  const built = await buildSpec(args, manager, deps);
  if (!built.ok) {
    deps.err(`teleclaude service install: ${built.message}`);
    return 2;
  }
  const { spec } = built;
  if (args.remoteControl && args.codex === true) {
    deps.err("teleclaude service install: Codex models need the runner: --codex takes --config");
    return 2;
  }
  let codex = args.codex ?? (built.codexInConfig ? true : undefined);
  if (codex === undefined && !args.remoteControl && deps.ask !== undefined) {
    codex = await deps.ask(CODEX_QUESTION);
  }
  if (codex === true) {
    if (!(await deps.setUpCodex(args.dryRun))) {
      deps.err(
        "teleclaude service install: the Codex proxy could not be set up (above); the session isn't installed",
      );
      return 1;
    }
    if (!built.codexInConfig) {
      // Before claude's arguments, if any: --codex is the runner's.
      const dashes = spec.command.indexOf("--");
      spec.command.splice(dashes === -1 ? spec.command.length : dashes, 0, "--codex");
    }
  }
  if (!(await writeService(spec, manager, deps, args.dryRun))) {
    return 1;
  }
  return 0;
}

/**
 * Writes a service's unit or plist and (re)starts it: a session's, or the Codex proxy's.
 * Only a file written here is replaced. False when it failed (told on err).
 */
export async function writeService(
  spec: ServiceSpec,
  manager: Manager,
  deps: ServiceDeps,
  dryRun: boolean,
  /** Runs once the service is enabled, before it is (re)started. */
  beforeStart?: () => Promise<void>,
): Promise<boolean> {
  const file = serviceFile(manager, deps.home, spec.name);
  const existing = await deps.readFile(file);
  if (existing !== undefined && !isOurs(manager, spec.name, existing)) {
    deps.err(
      `teleclaude service install: ${file} exists. ${notOurs(manager, spec.name, file, deps.uid)}`,
    );
    return false;
  }
  const text = manager === "systemd" ? systemdUnit(spec) : launchdPlist(spec);
  if (dryRun) {
    deps.out(`would write ${file}:\n\n${text}\n`);
  } else {
    await deps.writeFile(file, text);
    deps.out(`wrote ${file}\n`);
  }
  const ok =
    manager === "systemd"
      ? await installSystemd(spec, deps, dryRun, beforeStart)
      : await installLaunchd(spec, file, deps, dryRun, beforeStart);
  if (!ok) {
    return false;
  }
  deps.out(`\nfiles: ${file}\n`);
  deps.out(`PATH: ${pathOf(spec)}\n`);
  deps.out(`logs: ${logsHint(spec.name, manager, deps.home)}\n`);
  deps.out(
    `${dryRun ? "would install" : "installed"} ${spec.name}; \`teleclaude service status ${spec.name}\` shows it\n`,
  );
  return true;
}

function pathOf(spec: ServiceSpec): string {
  return spec.env.find(([key]) => key === "PATH")?.[1] ?? "";
}

function logsHint(name: string, manager: Manager, home: string): string {
  if (manager === "systemd") {
    return `journalctl --user -u ${systemdUnitName(name)} -f`;
  }
  const logs = launchdLogs(home, name);
  return `tail -f ${shellLine([logs.err])} (stdout: ${logs.out})`;
}

async function installSystemd(
  spec: ServiceSpec,
  deps: ServiceDeps,
  dryRun: boolean,
  beforeStart?: () => Promise<void>,
): Promise<boolean> {
  const unit = systemdUnitName(spec.name);
  for (const args of [["daemon-reload"], ["enable", unit], ["restart", unit]]) {
    if (args[0] === "restart") {
      await beforeStart?.();
    }
    const result = await step(deps, dryRun, "systemctl", ["--user", ...args]);
    if (result.code !== 0) {
      return false;
    }
  }
  if (!dryRun) {
    const linger = await deps.run("loginctl", ["show-user", deps.user, "-p", "Linger", "--value"]);
    if (linger.code === 0 && linger.stdout.trim() !== "yes") {
      deps.out(
        `\nYour user services stop when you log out. To keep this one running, once:\n  sudo loginctl enable-linger ${shellLine([deps.user])}\n`,
      );
    }
  }
  return true;
}

/** How long to wait for launchd to let go of an agent after bootout. */
const BOOTSTRAP_TRIES = 5;
const BOOTSTRAP_PAUSE_MS = 1_000;

async function installLaunchd(
  spec: ServiceSpec,
  file: string,
  deps: ServiceDeps,
  dryRun: boolean,
  beforeStart?: () => Promise<void>,
): Promise<boolean> {
  const domain = `gui/${deps.uid}`;
  const target = `${domain}/${launchdLabel(spec.name)}`;
  if (spec.logs !== undefined && !dryRun) {
    await deps.makeDir(path.dirname(spec.logs.err));
  }
  if (dryRun) {
    deps.out(`would run (when it is loaded): ${shellLine(["launchctl", "bootout", target])}\n`);
  } else if ((await deps.run("launchctl", ["print", target])).code === 0) {
    // Loaded: unload it, so the new plist is read; bootout stops it gracefully (SIGTERM).
    await step(deps, dryRun, "launchctl", ["bootout", target]);
  }
  await beforeStart?.();
  // bootout returns before launchd has let go of the label; bootstrap fails (5) until then.
  let result: RunResult = { code: 1, stdout: "", stderr: "" };
  for (let attempt = 0; attempt < BOOTSTRAP_TRIES; attempt++) {
    if (attempt > 0) {
      deps.out(
        `launchd is still releasing the old agent; retrying (${attempt}/${BOOTSTRAP_TRIES - 1})\n`,
      );
      await deps.sleep(BOOTSTRAP_PAUSE_MS);
    }
    result = await step(deps, dryRun, "launchctl", ["bootstrap", domain, file], {
      quiet: attempt < BOOTSTRAP_TRIES - 1,
      silent: attempt > 0,
    });
    if (result.code === 0) {
      break;
    }
  }
  if (result.code !== 0) {
    return false;
  }
  return (await step(deps, dryRun, "launchctl", ["kickstart", target])).code === 0;
}

async function list(manager: Manager, deps: ServiceDeps): Promise<number> {
  const dir = path.dirname(serviceFile(manager, deps.home, "x"));
  const pattern =
    manager === "systemd" ? /^teleclaude-(.+)\.service$/ : /^com\.teleclaude\.(.+)\.plist$/;
  const names: string[] = [];
  for (const entry of (await deps.listDir(dir)).sort()) {
    const match = pattern.exec(entry);
    if (match === null) {
      continue;
    }
    const text = await deps.readFile(path.join(dir, entry));
    if (text !== undefined && isOurs(manager, match[1] as string, text)) {
      names.push(match[1] as string);
    }
  }
  if (names.length === 0) {
    deps.out(`no services installed by teleclaude service (in ${dir})\n`);
    return 0;
  }
  for (const name of names) {
    deps.out(`${name}: ${await stateOf(name, manager, deps)}\n`);
  }
  return 0;
}

async function stateOf(name: string, manager: Manager, deps: ServiceDeps): Promise<string> {
  if (manager === "systemd") {
    const result = await deps.run("systemctl", ["--user", "is-active", systemdUnitName(name)]);
    return result.stdout.trim() || `unknown (exit ${result.code})`;
  }
  const result = await deps.run("launchctl", ["print", `gui/${deps.uid}/${launchdLabel(name)}`]);
  if (result.code !== 0) {
    return "not loaded";
  }
  const state = /^\s*state = (.+)$/m.exec(result.stdout)?.[1]?.trim();
  const pid = /^\s*pid = (\d+)$/m.exec(result.stdout)?.[1];
  return `${state ?? "loaded"}${pid === undefined ? "" : ` (pid ${pid})`}`;
}

async function status(name: string, manager: Manager, deps: ServiceDeps): Promise<number> {
  if (manager === "systemd") {
    const result = await deps.run("systemctl", [
      "--user",
      "status",
      "--no-pager",
      "--lines=0",
      systemdUnitName(name),
    ]);
    deps.out(
      result.stdout.endsWith("\n") || result.stdout === "" ? result.stdout : `${result.stdout}\n`,
    );
  } else {
    const target = `gui/${deps.uid}/${launchdLabel(name)}`;
    const result = await deps.run("launchctl", ["print", target]);
    if (result.code !== 0) {
      deps.out(
        `${name}: not loaded (launchctl bootstrap gui/${deps.uid} ${launchdPlistPath(deps.home, name)})\n`,
      );
    } else {
      deps.out(`${name}: ${await stateOf(name, manager, deps)}\n`);
      for (const key of ["last exit code", "runs"]) {
        const value = new RegExp(`^\\s*${key} = (.+)$`, "m").exec(result.stdout)?.[1]?.trim();
        if (value !== undefined) {
          deps.out(`  ${key}: ${value}\n`);
        }
      }
    }
  }
  deps.out(`file: ${serviceFile(manager, deps.home, name)}\n`);
  deps.out(`logs: ${logsHint(name, manager, deps.home)}\n`);
  const lines = await lastLogLines(name, manager, deps);
  if (lines.length > 0) {
    deps.out(`\nlast log lines:\n${lines.map((line) => `  ${line}\n`).join("")}`);
  }
  return 0;
}

/** How many log lines `status` shows. */
const STATUS_LOG_LINES = 10;

async function lastLogLines(name: string, manager: Manager, deps: ServiceDeps): Promise<string[]> {
  if (manager === "systemd") {
    const result = await deps.run("journalctl", [
      "--user",
      "-u",
      systemdUnitName(name),
      "-n",
      String(STATUS_LOG_LINES),
      "--no-pager",
      "--quiet",
    ]);
    return result.code === 0 ? result.stdout.split("\n").filter((line) => line.trim() !== "") : [];
  }
  const lines = await deps.tailFile(launchdLogs(deps.home, name).err, STATUS_LOG_LINES);
  return (lines ?? []).filter((line) => line.trim() !== "");
}

async function restart(
  name: string,
  manager: Manager,
  deps: ServiceDeps,
  dryRun: boolean,
): Promise<number> {
  const result =
    manager === "systemd"
      ? await step(deps, dryRun, "systemctl", ["--user", "restart", systemdUnitName(name)])
      : await step(deps, dryRun, "launchctl", [
          "kickstart",
          "-k",
          `gui/${deps.uid}/${launchdLabel(name)}`,
        ]);
  return result.code === 0 ? 0 : 1;
}

async function uninstall(
  name: string,
  file: string,
  manager: Manager,
  deps: ServiceDeps,
  dryRun: boolean,
): Promise<number> {
  if (manager === "systemd") {
    // Not enabled or not running is fine: the unit goes either way.
    await step(deps, dryRun, "systemctl", ["--user", "disable", "--now", systemdUnitName(name)]);
  } else {
    const target = `gui/${deps.uid}/${launchdLabel(name)}`;
    if (dryRun) {
      deps.out(`would run (when it is loaded): ${shellLine(["launchctl", "bootout", target])}\n`);
    } else if ((await deps.run("launchctl", ["print", target])).code === 0) {
      await step(deps, dryRun, "launchctl", ["bootout", target]);
    }
  }
  if (dryRun) {
    deps.out(`would remove ${file}\n`);
  } else {
    await deps.removeFile(file);
    deps.out(`removed ${file}\n`);
  }
  if (name.startsWith(SWITCHBOARD_SERVICE_PREFIX)) {
    deps.out("the switchboard is stopped; sessions start it again when they need it\n");
  }
  if (manager === "systemd") {
    await step(deps, dryRun, "systemctl", ["--user", "daemon-reload"]);
    deps.out(`its logs stay in the journal: journalctl --user -u ${systemdUnitName(name)}\n`);
  } else {
    const logs = launchdLogs(deps.home, name);
    const kept: string[] = [];
    for (const log of [logs.err, logs.out]) {
      if (await deps.exists(log)) {
        kept.push(log);
      }
    }
    if (kept.length > 0) {
      deps.out(`its logs stay; delete them if you like: ${kept.join(", ")}\n`);
    }
  }
  return 0;
}
