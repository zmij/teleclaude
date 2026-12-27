import { constants } from "node:fs";
import { access, lstat, readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import {
  type BotConfig,
  type Config,
  isTenant,
  loadClientConfig,
  warningsFor,
  withRemoteFromEnv,
} from "./config.js";
import type { BotSettings, HealthReport, StatusResult } from "./protocol.js";
import { canUseScope, switchboardScopeUnit } from "./scope.js";
import {
  describeTrusted,
  folderGivesGroup,
  groupId,
  ownGroups,
  relayCommand,
  type ShareDirFacts,
  type SshRemote,
  shareDirFacts,
  shareDirProblems,
} from "./share.js";
import type { EnvStatus } from "./transcription-env.js";
import { shouldUpgrade } from "./upgrade.js";
import { type BuildInfo, buildLabel } from "./version.js";

/**
 * `/teleclaude doctor` and `ctl doctor`: local checks of the setup, each with
 * a pass/warn/fail verdict and a hint for fixing it. Read-only: it starts no
 * switchboard and changes no file. Everything outside (the file system aside)
 * comes in through {@link DoctorDeps}, so the checks are testable.
 */

export type DoctorStatus = "pass" | "warn" | "fail";

export interface DoctorCheck {
  /** What was checked, such as `config` or `switchboard`. */
  name: string;
  status: DoctorStatus;
  /** What was found; never a token or message content. */
  detail: string;
  /** How to fix it, for warn and fail. */
  hint?: string;
  /** The bot the check is about, for per-bot checks. */
  bot?: string;
}

export interface DoctorReport {
  /** The worst check decides. */
  status: DoctorStatus;
  checks: DoctorCheck[];
}

/** The Node.js major version teleclaude needs (`.nvmrc`, `engines` in package.json). */
export const REQUIRED_NODE_MAJOR = 24;

/** The bundles a working plugin folder has. */
export const BUNDLES = ["switchboard.mjs", "bridge.mjs", "ctl.mjs"] as const;

/** A plugin start older than this is worth mentioning. */
const STALE_START_MS = 7 * 24 * 60 * 60 * 1000;

/** What a running switchboard answered: its status, health and bot (getMe), or why not. */
export interface SwitchboardAnswers {
  status?: StatusResult;
  health?: HealthReport;
  /** The bot as Telegram describes it (getMe, through the switchboard). */
  bot?: BotSettings;
  /** Why the bot could not be described (Telegram's error). */
  botError?: string;
}

export interface DoctorDeps {
  /** The config file to check. */
  configFile: string;
  /** Loads the config (default: {@link loadConfig}). */
  load?: (file: string) => Promise<Config>;
  /** The running Node version (`process.versions.node`). */
  nodeVersion: string;
  /** The plugin folder, and the build in it. */
  pluginRoot: string;
  build: BuildInfo;
  /** The runtime, data and telemetry folders. */
  runtimeDir: string;
  dataDir: string;
  /** The telemetry folder a bot writes to. */
  telemetryDir: (bot: BotConfig) => string;
  /** The plugin's startup log (`~/.local/state/teleclaude/plugin-start.log`). */
  startupLog: string;
  /** Asks a bot's running switchboard; undefined when none runs (never starts one). */
  ask: (bot: BotConfig) => Promise<SwitchboardAnswers | undefined>;
  /** The transcription environment of a bot. */
  transcription: (bot: BotConfig) => Promise<EnvStatus>;
  now: () => number;
  /** This user's id, for ownership checks; undefined where there is none. */
  uid?: number;
  /** Only this bot (canonical name), else all of them. */
  only?: string;
  /** Whether a systemd user scope can be created here (default: {@link canUseScope}). */
  canUseScope?: () => boolean;
  /** The environment (`TELECLAUDE_SOCKET`); default process.env. */
  env?: NodeJS.ProcessEnv;
  /** Shared sockets (#225, step 12): group lookups and folder facts (tests replace them). */
  share?: {
    groupId?: (name: string) => Promise<number | undefined>;
    ownGroups?: () => Promise<number[]>;
    dirFacts?: (dir: string) => Promise<ShareDirFacts | undefined>;
    /** Whether this user may connect to a socket (write access). */
    canConnect?: (socket: string) => Promise<boolean>;
  };
}

const RANK: Record<DoctorStatus, number> = { pass: 0, warn: 1, fail: 2 };

/** Runs every check; never throws (a check that fails to run is a fail). */
export async function runDoctor(deps: DoctorDeps): Promise<DoctorReport> {
  const checks: DoctorCheck[] = [];
  const config = await checkConfig(deps, checks);
  checks.push(checkNode(deps.nodeVersion));
  checks.push(await checkBuild(deps.pluginRoot, deps.build));
  checks.push(await checkPrivateDir("runtime folder", deps.runtimeDir, deps.uid));
  checks.push(await checkPrivateDir("data folder", deps.dataDir, deps.uid));
  checks.push(await checkStartupLog(deps.startupLog, deps.now()));
  if (config !== undefined) {
    const bots = [...config.bots.values()].filter(
      (bot) => deps.only === undefined || bot.name === deps.only,
    );
    if (deps.only !== undefined && bots.length === 0 && !config.invalidBots?.has(deps.only)) {
      checks.push({
        name: "bot",
        status: "fail",
        detail: `no bot "${deps.only}" is configured`,
        hint: "see /teleclaude bots for the configured names",
      });
    }
    const telemetryDirs = new Set<string>();
    const venvs = new Set<string>();
    for (const bot of bots) {
      const dir = deps.telemetryDir(bot);
      if (!telemetryDirs.has(dir)) {
        telemetryDirs.add(dir);
        checks.push({ ...(await checkTelemetryDir(dir, deps.uid)), bot: bot.name });
      }
      if (bot.share !== undefined) {
        checks.push(...(await checkShare(bot, deps)));
      }
      if (bot.remote !== undefined) {
        checks.push(...(await checkRemote(bot, deps)));
        continue;
      }
      checks.push(...(await checkSwitchboard(bot, deps)));
      const venv = bot.transcribe?.kind === "managed" ? bot.transcribe.venv : undefined;
      if (bot.transcribe !== undefined && (venv === undefined || !venvs.has(venv))) {
        if (venv !== undefined) {
          venvs.add(venv);
        }
        checks.push(await checkTranscription(bot, deps));
      }
    }
  }
  const status = checks.reduce<DoctorStatus>(
    (worst, check) => (RANK[check.status] > RANK[worst] ? check.status : worst),
    "pass",
  );
  return { status, checks };
}

/** Exit codes for scripts: 0 pass, 1 warn, 2 fail. */
export function doctorExitCode(status: DoctorStatus): number {
  return RANK[status];
}

async function checkConfig(deps: DoctorDeps, checks: DoctorCheck[]): Promise<Config | undefined> {
  const file = deps.configFile;
  const info = await stat(file).catch(() => undefined);
  const env = deps.env ?? process.env;
  if (info === undefined && env.TELECLAUDE_SOCKET) {
    try {
      const config = withRemoteFromEnv(undefined, env);
      checks.push({
        name: "config",
        status: "pass",
        detail: `no ${file}; the bot is ${env.TELECLAUDE_BOT} at TELECLAUDE_SOCKET`,
      });
      return config;
    } catch (error) {
      checks.push({
        name: "config",
        status: "fail",
        detail: (error as Error).message,
        hint: "set TELECLAUDE_BOT with TELECLAUDE_SOCKET",
      });
      return undefined;
    }
  }
  if (info === undefined) {
    checks.push({
      name: "config",
      status: "fail",
      detail: `${file} does not exist`,
      hint: "create it with a telegram: section (see docs/configuration.md)",
    });
    return undefined;
  }
  if (process.platform !== "win32" && (info.mode & 0o077) !== 0) {
    checks.push({
      name: "config",
      status: "fail",
      detail: `${file} is readable by other users, and it holds bot tokens`,
      hint: `chmod 600 ${file}`,
    });
    return undefined;
  }
  let config: Config;
  try {
    config = await (deps.load ?? ((at: string) => loadClientConfig(at, env)))(file);
  } catch (error) {
    // Config errors never include secret values.
    checks.push({
      name: "config",
      status: "fail",
      detail: redact((error as Error).message),
      hint: "fix the config file; see docs/configuration.md",
    });
    return undefined;
  }
  const bots = [...config.bots.values()];
  if (bots.length === 0) {
    checks.push({
      name: "config",
      status: "fail",
      detail: `${file} configures no bots`,
      hint: "add a bot under telegram: (or telegram-test: for the test server)",
    });
    return config;
  }
  for (const [name, reason] of config.invalidBots ?? []) {
    if (deps.only !== undefined && name !== deps.only) {
      continue;
    }
    // Set aside: the other bots load and run; this one doesn't start.
    checks.push({
      name: "config",
      status: "fail",
      bot: name,
      detail: redact(`${name} is set aside, its configuration is invalid: ${reason}`),
      hint: "fix that bot's section; the other bots are not affected",
    });
  }
  // With one bot asked about, the warnings about other bots' own sections are left out.
  const warnings = warningsFor(config, deps.only);
  if (warnings.length > 0) {
    checks.push({
      name: "config",
      status: "warn",
      detail: `${warnings.length} warning(s): ${warnings.join("; ")}`,
      hint: "a moved key: move it where the warning says; an unknown key written for a newer teleclaude takes effect after updating, otherwise fix the typo or remove it",
    });
  }
  const test = bots.filter((bot) => bot.environment === "test").length;
  checks.push({
    name: "config",
    status: "pass",
    detail:
      `${file}: ${bots.length} bot(s): ${bots.map((bot) => bot.name).join(", ")}` +
      (test > 0 ? ` (${test} on the test server)` : "") +
      (config.defaultBot !== undefined ? `; default ${config.defaultBot}` : ""),
  });
  for (const bot of bots.filter(
    (b) => b.setupMode && (deps.only === undefined || b.name === deps.only),
  )) {
    checks.push({
      name: "owner",
      status: "warn",
      bot: bot.name,
      detail: `${bot.name} has no owner-id: it only tells people their own id`,
      hint: `message the bot, then put the id it tells you as owner-id under ${bot.configName}`,
    });
  }
  return config;
}

function checkNode(version: string): DoctorCheck {
  const major = Number.parseInt(version.split(".")[0] ?? "", 10);
  if (Number.isNaN(major) || major < REQUIRED_NODE_MAJOR) {
    return {
      name: "node",
      status: "fail",
      detail: `Node.js ${version}; teleclaude needs ${REQUIRED_NODE_MAJOR} or newer`,
      hint: `install Node.js ${REQUIRED_NODE_MAJOR} (for example with fnm or nvm) and make it the node on PATH`,
    };
  }
  return { name: "node", status: "pass", detail: `Node.js ${version}` };
}

async function checkBuild(root: string, build: BuildInfo): Promise<DoctorCheck> {
  const dist = path.join(root, "dist");
  const missing: string[] = [];
  let oldest = Number.POSITIVE_INFINITY;
  for (const bundle of BUNDLES) {
    const info = await stat(path.join(dist, bundle)).catch(() => undefined);
    if (info === undefined) {
      missing.push(bundle);
    } else {
      oldest = Math.min(oldest, info.mtimeMs);
    }
  }
  if (missing.length > 0) {
    return {
      name: "build",
      status: "fail",
      detail: `${dist} lacks ${missing.join(", ")}`,
      hint:
        build.source === undefined
          ? "run pnpm build in the checkout"
          : "reinstall the plugin: claude plugin update teleclaude@teleclaude",
    };
  }
  if (build.source === undefined) {
    // A checkout: the bundles are stale when a source file is newer.
    const newer = await newestMtime(path.join(root, "src"));
    if (newer > oldest) {
      return {
        name: "build",
        status: "warn",
        detail: `teleclaude ${buildLabel(build)}: dist/ is older than the sources in src/`,
        hint: "run pnpm build, then /teleclaude restart",
      };
    }
  }
  return { name: "build", status: "pass", detail: `teleclaude ${buildLabel(build)} in ${root}` };
}

/** The newest modification time under a folder (0 when it is missing). */
async function newestMtime(dir: string): Promise<number> {
  let newest = 0;
  const entries = await readdir(dir, { withFileTypes: true, recursive: true }).catch(() => []);
  for (const entry of entries) {
    if (entry.isFile() && entry.name.endsWith(".ts")) {
      const info = await stat(path.join(entry.parentPath, entry.name)).catch(() => undefined);
      newest = Math.max(newest, info?.mtimeMs ?? 0);
    }
  }
  return newest;
}

/** A folder that must be a real directory, this user's, closed to others; missing is fine. */
async function checkPrivateDir(name: string, dir: string, uid?: number): Promise<DoctorCheck> {
  const info = await lstat(dir).catch(() => undefined);
  if (info === undefined) {
    return { name, status: "pass", detail: `${dir} does not exist yet (created on first use)` };
  }
  if (!info.isDirectory() || info.isSymbolicLink()) {
    return {
      name,
      status: "fail",
      detail: `${dir} is not a directory`,
      hint: `move ${dir} out of the way`,
    };
  }
  if (uid !== undefined && info.uid !== uid) {
    return {
      name,
      status: "fail",
      detail: `${dir} belongs to another user`,
      hint: `teleclaude refuses to use it; remove it or set its owner to you`,
    };
  }
  if ((info.mode & 0o077) !== 0) {
    return {
      name,
      status: "warn",
      detail: `${dir} is open to other users (mode ${(info.mode & 0o777).toString(8)})`,
      hint: `chmod 700 ${dir}`,
    };
  }
  return { name, status: "pass", detail: dir };
}

async function checkTelemetryDir(dir: string, uid?: number): Promise<DoctorCheck> {
  const base = await checkPrivateDir("telemetry folder", dir, uid);
  if (base.status === "fail" || base.detail.endsWith("(created on first use)")) {
    return base;
  }
  try {
    await access(dir, constants.W_OK);
  } catch {
    return {
      name: "telemetry folder",
      status: "fail",
      detail: `${dir} is not writable: the switchboard can't write its logs`,
      hint: `chmod u+w ${dir}, or set telemetry: dir: to another folder`,
    };
  }
  return base.status === "pass" ? { ...base, detail: `${dir} (writable)` } : base;
}

async function checkStartupLog(file: string, now: number): Promise<DoctorCheck> {
  const name = "plugin start";
  const text = await readFile(file, "utf8").catch(() => undefined);
  if (text === undefined) {
    return {
      name,
      status: "warn",
      detail: `no plugin start recorded (${file})`,
      hint: "start Claude Code with the plugin installed; if it is, the plugin's code never ran: see docs/troubleshooting.md",
    };
  }
  // The latest real start: "refreshed" lines only note the command was registered again.
  const starts = text
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => {
      try {
        return JSON.parse(line) as {
          at?: string;
          steps?: string[];
          version?: string;
          problems?: string[];
          refreshed?: string;
        };
      } catch {
        return undefined;
      }
    })
    .filter((entry) => entry !== undefined && entry.refreshed === undefined && entry.at);
  const last = starts.at(-1);
  if (last === undefined) {
    return {
      name,
      status: "warn",
      detail: `${file} records no session start`,
      hint: "start Claude Code with the plugin installed",
    };
  }
  const at = Date.parse(last.at ?? "");
  const age = Number.isNaN(at) ? undefined : now - at;
  const when = age === undefined ? "at an unknown time" : `${shortAge(age)} ago`;
  const version = last.version !== undefined ? ` (${last.version})` : "";
  if (last.problems !== undefined && last.problems.length > 0) {
    return {
      name,
      status: "fail",
      detail: `the last session start${version}, ${when}, failed: ${last.problems.join("; ")}`,
      hint: "see docs/troubleshooting.md; restart the session after fixing it",
    };
  }
  if (age !== undefined && age > STALE_START_MS) {
    return {
      name,
      status: "warn",
      detail: `the last session start${version} was ${when}`,
      hint: "no session has loaded the plugin recently; is it still enabled?",
    };
  }
  return { name, status: "pass", detail: `the last session start${version} was ${when}` };
}

/**
 * Where the running switchboard lives: its own systemd scope, a direct start
 * although a scope was possible (systemd-run failed, so restarting the
 * service that started it would kill it), or no scope by design.
 */
function checkScope(bot: BotConfig, status: StatusResult, deps: DoctorDeps): DoctorCheck {
  const name = "switchboard scope";
  if (status.service === true) {
    return {
      name,
      status: "pass",
      bot: bot.name,
      detail:
        "runs as its service (teleclaude service install --switchboard): up with or without sessions",
    };
  }
  if (status.scope !== undefined) {
    return { name, status: "pass", bot: bot.name, detail: `runs in ${status.scope}` };
  }
  if (!bot.switchboardScope) {
    return { name, status: "pass", bot: bot.name, detail: "n/a: switchboard.scope is off" };
  }
  if (!(deps.canUseScope ?? canUseScope)()) {
    return { name, status: "pass", bot: bot.name, detail: "n/a: no systemd user session here" };
  }
  return {
    name,
    status: "warn",
    bot: bot.name,
    detail: `started directly, not in ${switchboardScopeUnit(bot.name)}: it dies with the service or terminal that started it`,
    hint: `/teleclaude restart ${bot.name}, then /teleclaude logs ${bot.name} if it falls back again`,
  };
}

/** Routes naming a session (`session:`, #225) that no session goes by. */
/**
 * Inline mode against the config's handlers. Off with handlers configured may
 * be the owner's choice (`/inline off`), so it is stated, never a problem.
 */
export function checkInline(bot: BotConfig, me: BotSettings): DoctorCheck {
  const count = bot.inline?.handlers.size ?? 0;
  const handlers = `${count} handler${count === 1 ? "" : "s"} configured`;
  return {
    name: "inline",
    status: "pass",
    bot: bot.name,
    detail:
      me.supportsInlineQueries === true
        ? `on; ${handlers}`
        : `off; ${handlers}; \`/inline on\` or the inline tool turns it on`,
  };
}

export function checkTargets(bot: BotConfig, status: StatusResult): DoctorCheck {
  const name = "target sessions";
  const unknown = status.unknownTargets ?? [];
  if (unknown.length === 0) {
    return { name, status: "pass", bot: bot.name, detail: "every session a route names is known" };
  }
  return {
    name,
    status: "warn",
    bot: bot.name,
    detail: `routes name ${unknown.map((n) => JSON.stringify(n)).join(", ")}, but no session goes by ${unknown.length === 1 ? "that name" : "those names"}: what they route goes where it would without one`,
    hint: "rename a session to it (/rename, session_name), or fix session: in the config or the watch",
  };
}

async function checkSwitchboard(bot: BotConfig, deps: DoctorDeps): Promise<DoctorCheck[]> {
  let answers: SwitchboardAnswers | undefined;
  try {
    answers = await deps.ask(bot);
  } catch (error) {
    return [
      {
        name: "switchboard",
        status: "fail",
        bot: bot.name,
        detail: `the switchboard did not answer: ${redact((error as Error).message)}`,
        hint: `/teleclaude restart ${bot.name}`,
      },
    ];
  }
  if (answers === undefined) {
    return [
      {
        name: "switchboard",
        status: "pass",
        bot: bot.name,
        detail: "not running (it starts when a session connects; Telegram not checked)",
      },
    ];
  }
  const checks: DoctorCheck[] = [];
  const status = answers.status;
  const health = answers.health;
  if (health !== undefined) {
    const problems = health.checks.filter((check) => check.status !== "ok");
    const verdict: DoctorStatus =
      health.status === "ok" ? "pass" : health.status === "degraded" ? "warn" : "fail";
    const polling = status?.polling === false ? "not polling" : "polling";
    const heard =
      status?.lastUpdateAt !== undefined
        ? `; last update ${shortAge(deps.now() - status.lastUpdateAt)} ago`
        : "";
    checks.push({
      name: "switchboard",
      status: verdict,
      bot: bot.name,
      detail:
        problems.length === 0
          ? `running, ${polling}${heard}`
          : `${health.status}: ${problems.map((check) => `${check.name}: ${redact(check.detail)}`).join("; ")}`,
      ...(verdict !== "pass" && {
        hint:
          status?.polling === false
            ? `/teleclaude resume ${bot.name} to poll again, or /teleclaude logs ${bot.name}`
            : `/teleclaude logs ${bot.name}`,
      }),
    });
  }
  for (const extension of status?.extensionHealth ?? []) {
    checks.push({
      name: `extension ${extension.extension}`,
      status: extension.ok ? "pass" : "warn",
      bot: bot.name,
      detail: redact(extension.message),
      ...(!extension.ok && {
        hint: `/teleclaude status ${bot.name}, or /teleclaude logs ${bot.name}`,
      }),
    });
  }
  if (status?.version !== undefined) {
    const running = buildLabel({
      version: status.version,
      ...(status.source !== undefined && { source: status.source }),
    });
    const installed = buildLabel(deps.build);
    checks.push(
      running === installed
        ? { name: "switchboard build", status: "pass", bot: bot.name, detail: `runs ${running}` }
        : {
            name: "switchboard build",
            status: "warn",
            bot: bot.name,
            detail: `runs ${running}, not the installed ${installed}`,
            hint: shouldUpgrade(deps.build, status)
              ? `fixes itself the next time a session on ${installed} connects to it; or /teleclaude restart ${bot.name} now`
              : `/teleclaude restart ${bot.name}`,
          },
    );
  }
  if (status !== undefined) {
    checks.push(checkScope(bot, status, deps));
    checks.push(checkTargets(bot, status));
  }
  const tenant = isTenant(bot);
  if (bot.telegram?.apiRoot !== undefined) {
    checks.push({
      name: "api root",
      status: "pass",
      bot: bot.name,
      detail: tenant
        ? `a tenant: Bot API calls go to its router at ${bot.telegram.apiRoot}`
        : `Bot API calls go to ${bot.telegram.apiRoot}, not Telegram's own`,
    });
  }
  if (answers.bot !== undefined) {
    checks.push({
      name: "telegram",
      status: "pass",
      bot: bot.name,
      detail: `getMe: @${answers.bot.username} (id ${answers.bot.id})`,
    });
    if (bot.inline !== undefined) {
      checks.push(checkInline(bot, answers.bot));
    }
  } else if (answers.botError !== undefined) {
    checks.push({
      name: "telegram",
      status: "fail",
      bot: bot.name,
      detail: `getMe failed: ${redact(answers.botError)}`,
      hint: /401|unauthorized/i.test(answers.botError)
        ? tenant
          ? `the router refused the tenant's key: check api-key for ${bot.configName} with the router's administration`
          : `Telegram refused the token: check api-key for ${bot.configName} (BotFather /token)`
        : `/teleclaude logs ${bot.name}`,
    });
  }
  return checks;
}

/**
 * The owner's side of a shared switchboard (#225, step 12): the group, the
 * folder, and whether the running switchboard listens on the shared socket.
 */
async function checkShare(bot: BotConfig, deps: DoctorDeps): Promise<DoctorCheck[]> {
  const share = bot.share;
  if (share === undefined) {
    return [];
  }
  const name = "share";
  const dir = path.dirname(share.socket);
  const fix = `teleclaude share ${bot.name}`;
  const gid = await (deps.share?.groupId ?? groupId)(share.group);
  if (gid === undefined) {
    return [
      {
        name,
        status: "fail",
        bot: bot.name,
        detail: `there is no group ${share.group}`,
        hint: `create it (sudo groupadd ${share.group}), add the users, then ${fix}`,
      },
    ];
  }
  const checks: DoctorCheck[] = [];
  const groups = await (deps.share?.ownGroups ?? ownGroups)();
  const facts = await (deps.share?.dirFacts ?? shareDirFacts)(dir);
  // A folder setgid to the group gives the socket the group without the
  // membership (a login or a systemd user manager from before usermod).
  if (
    !groups.includes(gid) &&
    (facts === undefined || !folderGivesGroup(facts, deps.uid ?? -1, gid))
  ) {
    checks.push({
      name,
      status: "fail",
      bot: bot.name,
      detail: `this user is not in ${share.group}, so the socket can't be given to it`,
      hint: `sudo usermod -aG ${share.group} $USER, then log in again`,
    });
  }
  const problems =
    facts === undefined
      ? ["does not exist"]
      : shareDirProblems(facts, deps.uid ?? -1, gid, { group: share.group });
  if (problems.length > 0) {
    checks.push({
      name,
      status: "fail",
      bot: bot.name,
      detail: `${dir} ${problems.join("; ")}`,
      hint: fix,
    });
    return checks;
  }
  let answers: SwitchboardAnswers | undefined;
  try {
    answers = await deps.ask(bot);
  } catch {
    answers = undefined;
  }
  if (answers?.status === undefined) {
    checks.push({
      name,
      status: "warn",
      bot: bot.name,
      detail: `${dir} is ready, but the switchboard is not running: other users can't start it`,
      hint: "start a session on the bot, or run it as a service (docs/running-as-a-service.md)",
    });
  } else if (answers.status.sharedSocket !== share.socket) {
    const why = answers.status.sharedSocketError;
    checks.push({
      name,
      status: "fail",
      bot: bot.name,
      detail:
        why !== undefined
          ? `shared socket not open: ${why} (the switchboard tries again every minute)`
          : "the running switchboard does not listen on the shared socket",
      hint:
        why !== undefined
          ? "fix what it names; the switchboard opens the socket by itself within a minute"
          : `/teleclaude restart ${bot.name}, then /teleclaude logs ${bot.name} for share.failed`,
    });
  } else {
    checks.push({
      name,
      status: "pass",
      bot: bot.name,
      detail: `shared with ${share.group}${share.users === undefined ? "" : ` (only ${share.users.join(", ")})`}${share.trusted === undefined ? "" : `, trusted: ${describeTrusted(share.trusted)}`} on ${share.socket}`,
    });
  }
  return checks;
}

/** A session user's side of a shared switchboard: the socket is there, reachable, and answers. */
async function checkRemote(bot: BotConfig, deps: DoctorDeps): Promise<DoctorCheck[]> {
  if (bot.remote?.ssh !== undefined) {
    return [await checkSsh(bot, bot.remote.ssh, deps)];
  }
  const socket = bot.remote?.socket;
  if (socket === undefined) {
    return [];
  }
  const name = "remote switchboard";
  const canConnect =
    deps.share?.canConnect ??
    ((at: string) =>
      access(at, constants.W_OK).then(
        () => true,
        () => false,
      ));
  if (!(await canConnect(socket))) {
    const exists = (await lstat(socket).catch(() => undefined)) !== undefined;
    return [
      {
        name,
        status: "fail",
        bot: bot.name,
        detail: exists
          ? `${socket} is there, but this user may not connect to it`
          : `there is no ${socket}: the switchboard is not running, or its folder is closed to this user`,
        hint: exists
          ? "the switchboard's owner adds this user to the bot's share group (then log in again)"
          : "ask the switchboard's owner to start it; check this user is in the share group (id -Gn)",
      },
    ];
  }
  let answers: SwitchboardAnswers | undefined;
  try {
    answers = await deps.ask(bot);
  } catch (error) {
    return [
      {
        name,
        status: "fail",
        bot: bot.name,
        detail: `the switchboard refused this user: ${redact((error as Error).message)}`,
        hint: "the switchboard's owner checks share.users in the bot's config",
      },
    ];
  }
  if (answers?.status === undefined) {
    return [
      {
        name,
        status: "fail",
        bot: bot.name,
        detail: `nothing answers on ${socket}`,
        hint: "ask the switchboard's owner to start it",
      },
    ];
  }
  const as = answers.status.sharedAs;
  const running =
    answers.status.version === undefined ? "" : `, teleclaude ${answers.status.version}`;
  return [
    {
      name,
      status: "pass",
      bot: bot.name,
      detail: `connected on ${socket}${as === undefined ? "" : ` as ${as}`}${answers.status.sharedTrusted === true ? " (trusted: the owner's rights)" : ""}${running}`,
    },
  ];
}

/**
 * A session on another host (#225, step 13): ssh logs in, the relay there
 * reaches the switchboard, and the switchboard answers, taking this session for its
 * own user and host.
 */
async function checkSsh(bot: BotConfig, ssh: SshRemote, deps: DoctorDeps): Promise<DoctorCheck> {
  const name = "remote switchboard";
  const hint =
    `check that \`ssh ${ssh.destination}\` logs in without a prompt (a key, or ssh-agent) and ` +
    `that \`${relayCommand(ssh, bot.name)}\` runs there (teleclaude share on the switchboard's host says how)`;
  let answers: SwitchboardAnswers | undefined;
  try {
    answers = await deps.ask(bot);
  } catch (error) {
    return {
      name,
      status: "fail",
      bot: bot.name,
      detail: `over ssh to ${ssh.destination}: ${redact((error as Error).message)}`,
      hint,
    };
  }
  if (answers?.status === undefined) {
    return {
      name,
      status: "fail",
      bot: bot.name,
      detail: `nothing answers over ssh to ${ssh.destination}`,
      hint,
    };
  }
  const { status } = answers;
  const as =
    status.sharedAs === undefined
      ? ""
      : ` as ${status.sharedAs}${status.sharedVia === undefined ? "" : `@${status.sharedVia.host}`}`;
  const running = status.version === undefined ? "" : `, teleclaude ${status.version}`;
  return {
    name,
    status: "pass",
    bot: bot.name,
    detail: `connected over ssh to ${ssh.destination}${as}${status.sharedTrusted === true ? " (the owner's rights)" : ""}${running}`,
  };
}

async function checkTranscription(bot: BotConfig, deps: DoctorDeps): Promise<DoctorCheck> {
  const name = "transcription";
  let env: EnvStatus;
  try {
    env = await deps.transcription(bot);
  } catch (error) {
    return {
      name,
      status: "fail",
      bot: bot.name,
      detail: redact((error as Error).message),
      hint: `/teleclaude transcription status ${bot.name}`,
    };
  }
  switch (env.kind) {
    case "not-configured":
      return { name, status: "pass", bot: bot.name, detail: "not configured" };
    case "command":
      return { name, status: "pass", bot: bot.name, detail: "uses its own transcribe command" };
    default:
      if (env.installing) {
        return { name, status: "pass", bot: bot.name, detail: `installing in ${env.venv}` };
      }
      if (env.state === "managed" && env.marker?.status === "failed") {
        return {
          name,
          status: "fail",
          bot: bot.name,
          detail: `the install in ${env.venv} failed${env.marker.error !== undefined ? `: ${redact(env.marker.error).slice(0, 300)}` : ""}`,
          hint: `/teleclaude transcription install ${bot.name} to try again`,
        };
      }
      if (env.state === "managed" && env.marker?.status === "installing") {
        return {
          name,
          status: "warn",
          bot: bot.name,
          detail: `an install in ${env.venv} did not finish`,
          hint: `/teleclaude transcription install ${bot.name}`,
        };
      }
      if (env.state === "managed") {
        return { name, status: "pass", bot: bot.name, detail: `ready in ${env.venv}` };
      }
      return {
        name,
        status: "warn",
        bot: bot.name,
        detail: `configured, but ${env.venv} is ${env.state === "missing" ? "not installed" : env.state}`,
        hint: `/teleclaude transcription install ${bot.name}`,
      };
  }
}

/** Strips anything token-shaped or tenant-key-shaped (and bot<token> URLs) from a text. */
export function redact(text: string): string {
  return text
    .replace(/bot\d+:[A-Za-z0-9_-]{20,}/g, "bot<redacted>")
    .replace(/bott_[A-Za-z0-9-]{1,64}_[A-Za-z0-9_-]{20,}/g, "bot<redacted>")
    .replace(/\b\d{5,}:[A-Za-z0-9_-]{20,}\b/g, "<redacted>")
    .replace(/\bt_[A-Za-z0-9-]{1,64}_[A-Za-z0-9_-]{20,}/g, "<redacted>");
}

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
