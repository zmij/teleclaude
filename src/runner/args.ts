/** The `teleclaude` command line, parsed without side effects. */
import { parseShortDuration, RUNNER_PROGRESS, type RunnerProgress } from "../shared/config.js";
import { GENERIC_ROLE, ROLE_NAME } from "../shared/roles.js";
import { type JobsAction, parseJobsAction } from "../shared/store-jobs.js";
import type { CredentialArgs } from "./credential.js";
import { CUSTODIAN_ACTIONS, type CustodianAction } from "./custody.js";
import type { GithubAppArgs } from "./github-app.js";
import { ownedFlag } from "./harness-args.js";
import { type MigrateArgs, parseMigrateArgs } from "./migrate.js";
import { PROXY_ACTIONS, type ProxyAction } from "./proxy.js";
import { SERVICE_ACTIONS, type ServiceAction, type ServiceArgs } from "./service.js";
import type { SettingsArgs } from "./settings.js";
import { SETUP_ACTIONS, type SetupAction, type SetupArgs } from "./setup.js";
import type { JoinArgs, ShareArgs } from "./share.js";

export const USAGE = `Usage:
  teleclaude run [options] [-- <claude arguments>]
      Run Claude Code headless in the current folder, attached to a Telegram bot,
      and start it again (resuming the session) whenever it exits.
  teleclaude run --sandbox <profile> [--creator <id>] [--socket <path>] [--workspace <folder>]
                 [--bot <name>]
      Run a sandbox profile's sessions (docs/sandboxes.md), usually in a container: one
      per creator (or one for the profile), each in its own folder under the workspace,
      over the profile's socket. With --creator, that creator's session alone.
  teleclaude share <bot> [--socket <path>] [--group <name>] [--users <a,b>] [--trusted <a,b>]
      Share the bot's switchboard with sessions of other OS users on this host:
      check and fix the shared folder, and print what is left to do.
  teleclaude join <bot> --socket <path>
      Use another OS user's shared switchboard for the bot: add it to this user's
      config as a remote bot and check the connection.
  teleclaude join <bot> --ssh <[user@]host> [--command <teleclaude there>]
      Use the bot's switchboard on another host, over SSH: add it to this user's
      config as a remote bot and check the connection.
  teleclaude relay <bot> [--sandbox <profile>]
      What a session on another host runs here over SSH: connect to the bot's
      switchboard as this account and pass the connection through stdin/stdout.
      With --sandbox, to the sandbox profile's socket: a sandbox link, whatever
      the other end says (force it in the SSH key's authorized_keys entry).
  teleclaude git-credential [--bot <name>] [--repo <owner/name>] [--app <name>] <get|store|erase>
      A git credential helper: a GitHub token from the bot's GitHub extension for the
      session it runs in (CLAUDE_CODE_SESSION_ID): an installation token of the App of
      that session's roles, else the bot's default App for the repository (the owner's
      sessions may name another with --app), or, on a bot without Apps, the bot's
      configured token (token-env, token-file or token-command). Outside a session, only
      with --app, from the owner's own account.
      Set it up with: git config credential.https://github.com.helper '!teleclaude
      git-credential --bot=<bot>' and git config credential.https://github.com.useHttpPath true
  teleclaude github-token [--bot <name>] [--repo <owner/name>] [--app <name>]
      Print that token, e.g. GH_TOKEN="$(teleclaude github-token --repo=o/r)" gh pr create
  teleclaude github-app create --name <name> [--bot <name>] [--preset <a,b>] [--org <org>]
                    [--mode exposed|local|manual] [--sign-in-apps <id,...>]
                    [--for <role>] [--repos <owner/name,...>] [--no-wait]
      Create a GitHub App for the bot through GitHub's manifest flow, run by the bot's
      GitHub extension: it checks the name, saves the App's key, adds the App to the bot's
      config (as the role's github-app with --for, a new role added; and the repositories)
      and tells the owner in Telegram. Waits until the flow ends (asked as the owner's session).
  teleclaude github-app status --flow <id> [--bot <name>]
      Where a started flow is.
  teleclaude github-app token [--bot <name>]
      Send the owner a one-time private link to enter the bot's GitHub token: the bot sets
      extensions.github.token-file to it and uses it at once (asked as the owner's session).
  teleclaude github-app use <name|link|id> [--bot=<name>]
      Use a GitHub App that already exists: the bot looks it up on GitHub, the owner confirms
      it in Telegram and picks its private key file on a one-time private link; the bot checks
      the key, saves it and adds the App to its config (asked as the owner's session).
  teleclaude settings [save] [--bot <name>] [--yes]
      The bot's runtime settings (set by its tools and Telegram commands) that
      override its config, next to what the config says; save writes them into
      the config (comments kept, a backup first) and clears them, after asking
      (--yes: without asking).
  teleclaude jobs [--bot <name>]
      The bot's scheduled jobs: each one's schedule, next run, and how its last
      run went (the same as /jobs in Telegram).
  teleclaude jobs create|update <name> [--schedule <cron>] [--program job:<name>|command:<name>]
                 [--timezone <tz>] [--chat <id>] [--thread <id>] [--unjailed|--jailed]
                 [--bot <name>]
  teleclaude jobs remove <name> [--bot <name>]
      A job made at runtime, kept in the bot's store: it runs a program the
      config has, by name, on the same clock as the config's jobs (create
      needs --schedule and --program; update changes what it is given).
  teleclaude setup [status|uninstall [<name>]]
      The guided setup: the bot, its owner, the plugin and a session for a project
      folder, run as a service; teleclaude setup --help tells more.
  teleclaude service install|list|status|restart|uninstall ...
      Run a session, or a bot's switchboard, as a service: a systemd user unit (Linux)
      or a launchd agent (macOS); teleclaude service --help tells more.
  teleclaude switchboard --bot <name>
      Run the bot's switchboard in the foreground, of this version: what the service
      teleclaude service install --switchboard installs runs.
  teleclaude proxy install|login|status|uninstall [--dry-run]
      The Codex proxy (CLIProxyAPI) that lets sessions use Codex (OpenAI) models
      through your ChatGPT account, as a service; teleclaude proxy --help tells more.
  teleclaude custodian status|stop|run
      The custodian that holds this OS user's plans (credential custody, opt-in);
      teleclaude custodian --help tells more.
  teleclaude envoy login|logout|status|stop|install|run ...
      The envoy that holds a user login to your own Telegram account (opt-in);
      teleclaude envoy --help tells more.
  teleclaude migrate [--dry-run] [--no-stop] [<runner config>]...
      Rewrite configs from before the sidecar became the switchboard and the wrapper
      the runner, and stop an old sidecar still running; teleclaude migrate --help tells more.
  teleclaude --version
  teleclaude --help

Options of run:
  --config <path>           the runner config: the session's folder, claude's settings and
                            arguments, and the bots with the session's roles (default:
                            .teleclaude.yaml in this folder, when there is one); these
                            options win over it
  --bot <name>              the runner's own bot, whose owner's chat is the terminal; the
                            session attaches to the config's other bots too (default: the
                            config's first bot, else the project's bot)
  --claude <path>           the claude executable (default: claude on PATH, else ~/.local/bin/claude)
  --shell <path>            SHELL for the session (default: bash when it is installed)
  --keep-shell              keep this process's SHELL instead
  --stop-timeout <seconds>  on SIGTERM/SIGINT, how long the current turn may finish (default 60)
  --progress <none|line|each>  how much tool activity the owner sees
                            (default: the bot's runner: progress:, else line)
  --no-drafts               no live draft (with a Stop button) while an answer is written:
                            "typing…" only (default: the bot's runner: drafts:, else drafts)
  --no-updates              keep running this plugin version: no restart on a newly
                            installed one between turns (default: the bot's runner: updates:)
  --no-stall-checks         don't tell the owner about a turn that stalls (default: the
                            bot's runner: stall:, else on)
  --stall-model <duration>  how long a turn may wait on Claude's API with no output
                            before the owner is told (default 2m)
  --stall-tool <duration>   how long a Bash call may run before the owner is told and
                            offered to kill it (default 10m)
  --name <name>             the session's topic in the owner's chat, when it has topics
                            (default: the project folder's name)
  --role <role>             a role the session holds on the runner's own bot, as its
                            config defines them; replaces the runner config's for that bot
                            (repeatable; front-desk makes it eligible for the front desk);
                            a person's /role or /teleclaude role wins over it
  --debug                   log each event type claude emits (never message text)
  --codex                   Codex (OpenAI) models through the Codex proxy, whatever the
                            config's model.provider says (docs/codex.md)
  --sandbox <profile>       run the bot's sandbox profile: its sessions, not one of the
                            owner's (docs/sandboxes.md); the config's sandbox:
  --socket <path>           with --sandbox: the profile's socket (default: the config's
                            socket:, else the profile's own on this host)
  --workspace <folder>      with --sandbox: where each creator's folder goes (default: the
                            config's workspace:, else ./workspace)
  --creator <id>            with --sandbox: run only this creator's session (their Telegram
                            user id), so each creator can have a container of their own

The owner's private chat with the bot (or the session's topic in it) becomes the
session's terminal: messages there go to the session, its answers and progress
come back, and /stop (or Stop under the draft) interrupts the current turn.

Arguments after -- go to claude as they are, e.g. teleclaude run -- --permission-mode auto.
They and the runner config's are claude's only arguments: a flag given after -- replaces
the same flag of the config's harness.args, and the flags the runner sets itself (-p,
--input-format, --output-format, --verbose, --permission-prompt-tool, --resume, ...) are
refused.`;

export const SERVICE_USAGE = `Usage:
  teleclaude service install --config <runner config> [--name <name>] [--dir <folder>]
                     [--bot <name>] [--path <PATH>] [--codex|--no-codex] [--dry-run]
                     [-- <claude arguments>]
  teleclaude service install --remote-control [--dir <folder>] [--name <name>]
                     [--bot <name>] [--path <PATH>] [--dry-run] [-- <claude arguments>]
      Run the session as a service: a systemd user unit (Linux) or a launchd agent
      (macOS) that runs teleclaude run with the config (or claude remote-control),
      now and at each login. Installing again rewrites the file and restarts it.
  teleclaude service install --switchboard --bot <name> [--path <PATH>] [--dry-run]
      Run the bot's switchboard as a service, named switchboard-<bot>: up from boot (with
      linger) or login whether or not a session is attached, started again when it exits,
      on the plugin version installed now; sessions start it through the service. A
      switchboard running for the bot is asked to hand over to it.
  teleclaude service list
      The services installed so, with their state.
  teleclaude service status <name>
      Its state, its file, where its logs are, and their last lines.
  teleclaude service restart <name> [--dry-run]
      A graceful restart: the current turn finishes first.
  teleclaude service uninstall <name> [--dry-run]
      Stop it and delete its unit or plist, nothing else (its logs stay).
      status, restart and uninstall take --switchboard --bot <name> for a switchboard's.

Options of install:
  --config <path>   the runner config (the runner)
  --remote-control  run claude remote-control instead of the runner (no --config)
  --switchboard     the bot's switchboard (--bot) instead of a session
  --name <name>     the service's name: teleclaude-<name>.service, com.teleclaude.<name>
                    (default: the config's folder, or --dir's)
  --dir <folder>    the service's folder (default: the config's dir:, else its folder)
  --bot <name>      the bot: teleclaude run --bot, or TELECLAUDE_BOT for remote control
  --path <PATH>     the service's PATH as given (default: node's and claude's folders,
                    ~/.local/bin, /opt/homebrew/bin and /usr/local/bin when they exist,
                    and the system folders; never this shell's whole PATH)
  --codex           the session uses Codex (OpenAI) models: installs the Codex proxy
                    (teleclaude proxy install), signs it in to ChatGPT, and runs the
                    session with teleclaude run --codex (docs/codex.md)
  --no-codex        Anthropic's models, without asking
                    (default: the config's model.provider; else, in a terminal, it asks)
  --dry-run         print the file and the commands, change nothing

It touches only the files it wrote (marked by a comment and a TeleclaudeService key in a
plist, or an X-Teleclaude-Service line in a unit) and never runs sudo.`;

export type Parsed =
  | { kind: "help"; usage?: string }
  | { kind: "version" }
  | { kind: "error"; message: string; usage?: string }
  | { kind: "run"; run: RunArgs }
  | { kind: "share"; share: ShareArgs }
  | { kind: "join"; join: JoinArgs }
  | { kind: "relay"; bot: string; sandbox?: string }
  | { kind: "git-credential"; credential: CredentialArgs }
  | { kind: "github-token"; credential: CredentialArgs }
  | { kind: "github-app"; githubApp: GithubAppArgs }
  | { kind: "settings"; settings: SettingsArgs }
  | { kind: "jobs"; bot?: string; action?: JobsAction }
  | { kind: "service"; service: ServiceArgs }
  | { kind: "setup"; setup: SetupArgs }
  | { kind: "proxy"; action: ProxyAction; dryRun: boolean }
  | { kind: "custodian"; action: CustodianAction }
  /** `envoy ...`: handed over as they are to the envoy's own bundle, which parses them. */
  | { kind: "envoy"; args: string[] }
  /** `switchboard --bot <name>`: the bot's switchboard in the foreground (its service runs it). */
  | { kind: "switchboard"; bot: string }
  | { kind: "mcp"; mcp: McpArgs }
  | { kind: "migrate"; migrate: MigrateArgs };

export interface RunArgs {
  /** --config: the runner config's path, as given. */
  config?: string;
  bot?: string;
  claude?: string;
  /** A SHELL to set; with keepShell, none is set. */
  shell?: string;
  keepShell: boolean;
  stopTimeoutMs?: number;
  progress?: RunnerProgress;
  /** --no-drafts: false; unset: the bot's config decides. */
  drafts?: boolean;
  /** --no-updates: false; unset: the bot's config decides. */
  updates?: boolean;
  /** --no-stall-checks: false; unset: the bot's config decides. */
  stallChecks?: boolean;
  /** --stall-model, --stall-tool: thresholds in milliseconds. */
  stallModelMs?: number;
  stallToolMs?: number;
  name?: string;
  /** --role, repeatable: the session's roles on the bot (docs/design/roles.md), in order. */
  roles: string[];
  debug: boolean;
  /** --codex: Codex models through the proxy (docs/codex.md), whatever the config says. */
  codex: boolean;
  /** --sandbox: the sandbox profile it runs (docs/design/sandboxes.md). */
  sandbox?: string;
  /** --socket: the profile's socket. */
  socket?: string;
  /** --workspace: where the creators' folders go. */
  workspace?: string;
  /** --creator: the one creator whose session it runs. */
  creator?: number;
  extraArgs: string[];
}

const VALUED = new Set([
  "--config",
  "--bot",
  "--claude",
  "--shell",
  "--stop-timeout",
  "--progress",
  "--name",
  "--stall-model",
  "--stall-tool",
  "--role",
  "--sandbox",
  "--socket",
  "--workspace",
  "--creator",
]);

/** `git-credential` and `github-token`: `--bot`, `--repo`, `--app`, `--session`, and git's operation. */
function parseCredentialArgs(
  command: "git-credential" | "github-token",
  rest: readonly string[],
): Parsed {
  const credential: CredentialArgs = {};
  const keys = {
    "--bot": "bot",
    "--repo": "repo",
    "--app": "app",
    "--session": "session",
  } as const;
  for (let index = 0; index < rest.length; index++) {
    const arg = rest[index] as string;
    if (!arg.startsWith("-")) {
      if (command === "git-credential" && credential.operation === undefined) {
        credential.operation = arg;
        continue;
      }
      return { kind: "error", message: `${command}: unexpected "${arg}"` };
    }
    const eq = arg.indexOf("=");
    const name = eq === -1 ? arg : arg.slice(0, eq);
    if (!(name in keys)) {
      return { kind: "error", message: `${command}: unknown option "${arg}"` };
    }
    const value = eq === -1 ? rest[++index] : arg.slice(eq + 1);
    if (value === undefined || value === "") {
      return { kind: "error", message: `${command}: ${name} needs a value` };
    }
    credential[keys[name as keyof typeof keys]] = value;
  }
  if (command === "git-credential" && credential.operation === undefined) {
    return {
      kind: "error",
      message: "git-credential: git names the operation (get, store or erase)",
    };
  }
  return { kind: command, credential };
}

/** `github-app create|status|token|use` and their options (`--key=value` or `--key value`). */
function parseGithubAppArgs(rest: readonly string[]): Parsed {
  const [action, ...given] = rest;
  if (action !== "create" && action !== "status" && action !== "token" && action !== "use") {
    return { kind: "error", message: "github-app takes create, status, token or use" };
  }
  const args: GithubAppArgs = { action };
  let more = given;
  if (action === "use") {
    // The App: the one word that isn't an option.
    const apps = given.filter((arg) => !arg.startsWith("--"));
    const [app] = apps;
    if (apps.length !== 1 || app === undefined) {
      return {
        kind: "error",
        message: "github-app use: name the App (its name, a link or its ID)",
      };
    }
    args.app = app;
    more = given.filter((arg) => arg !== app);
    if (more.some((arg) => !/^--(bot|session)=./.test(arg))) {
      return {
        kind: "error",
        message: "github-app use takes only --bot=<name> and --session=<id>",
      };
    }
  }
  const lists = (value: string) => value.split(",").filter((item) => item !== "");
  for (let index = 0; index < more.length; index++) {
    const arg = more[index] as string;
    if (arg === "--no-wait") {
      args.noWait = true;
      continue;
    }
    const eq = arg.indexOf("=");
    const name = eq === -1 ? arg : arg.slice(0, eq);
    const value = eq === -1 ? more[++index] : arg.slice(eq + 1);
    const known = [
      "--bot",
      "--session",
      "--name",
      "--preset",
      "--org",
      "--mode",
      "--sign-in-apps",
      "--for",
      "--repos",
      "--flow",
    ];
    if (!arg.startsWith("--") || !known.includes(name)) {
      return { kind: "error", message: `github-app: unknown option "${arg}"` };
    }
    if (value === undefined || value === "") {
      return { kind: "error", message: `github-app: ${name} needs a value` };
    }
    if (name === "--bot") args.bot = value;
    else if (name === "--session") args.session = value;
    else if (name === "--name") args.name = value;
    else if (name === "--preset") args.presets = lists(value);
    else if (name === "--org") args.org = value;
    else if (name === "--mode") args.mode = value;
    else if (name === "--sign-in-apps") args.signInApps = lists(value);
    else if (name === "--for") args.for = value;
    else if (name === "--repos") args.repos = lists(value);
    else args.flow = value;
  }
  if (action === "create" && args.name === undefined) {
    return { kind: "error", message: "github-app create: --name names the App" };
  }
  if (
    action === "token" &&
    Object.keys(args).some((key) => !["action", "bot", "session"].includes(key))
  ) {
    return { kind: "error", message: "github-app token takes only --bot and --session" };
  }
  if (action === "status" && args.flow === undefined) {
    return { kind: "error", message: "github-app status: --flow names the flow" };
  }
  return { kind: "github-app", githubApp: args };
}

/** The options of `jobs create|update`, by flag: the job's field each sets. */
const JOB_OPTIONS: Record<string, string> = {
  "--schedule": "schedule",
  "--timezone": "timezone",
  "--program": "program",
  "--chat": "chatId",
  "--thread": "threadId",
};

/**
 * `jobs [--bot <name>]`, `jobs create|update <name> [--schedule <cron>] [--program job:<name>]
 * [--timezone <tz>] [--chat <id>] [--thread <id>] [--bot <name>]`, `jobs remove <name>`.
 */
function parseJobsArgs(rest: readonly string[]): Parsed {
  let bot: string | undefined;
  const words: string[] = [];
  const job: Record<string, unknown> = {};
  for (let index = 0; index < rest.length; index++) {
    const arg = rest[index] as string;
    if (arg === "--help" || arg === "-h") {
      return { kind: "help" };
    }
    if (!arg.startsWith("-")) {
      words.push(arg);
      continue;
    }
    if (arg === "--unjailed" || arg === "--jailed") {
      // The bot owner's alone: the switchboard refuses it from anyone else.
      job.unjailed = arg === "--unjailed";
      continue;
    }
    const eq = arg.indexOf("=");
    const name = eq === -1 ? arg : arg.slice(0, eq);
    const field = JOB_OPTIONS[name];
    if (name !== "--bot" && field === undefined) {
      return { kind: "error", message: `jobs: unknown option "${arg}"` };
    }
    const value = eq === -1 ? rest[++index] : arg.slice(eq + 1);
    if (value === undefined || value === "") {
      return { kind: "error", message: `jobs: ${name} needs a value` };
    }
    if (field === undefined) {
      bot = value;
    } else if (field === "chatId" || field === "threadId") {
      if (!/^-?\d+$/.test(value)) {
        return { kind: "error", message: `jobs: ${name} takes a numeric id` };
      }
      job[field] = Number(value);
    } else {
      job[field] = value;
    }
  }
  const [verb, jobName, ...extra] = words;
  if (verb === undefined) {
    if (Object.keys(job).length > 0) {
      return { kind: "error", message: "jobs: those options are for create and update" };
    }
    return { kind: "jobs", ...(bot !== undefined && { bot }) };
  }
  if (!["create", "update", "remove"].includes(verb) || jobName === undefined || extra.length > 0) {
    return {
      kind: "error",
      message: `jobs: "${words.join(" ")}": jobs takes create, update or remove and a job's name`,
    };
  }
  if (verb === "remove" && Object.keys(job).length > 0) {
    return { kind: "error", message: "jobs: remove takes only the job's name (and --bot)" };
  }
  try {
    const action = parseJobsAction(
      verb === "remove"
        ? { kind: verb, name: jobName }
        : { kind: verb, job: { ...job, name: jobName } },
    );
    return { kind: "jobs", ...(bot !== undefined && { bot }), action };
  } catch (error) {
    return { kind: "error", message: `jobs ${verb}: ${(error as Error).message}` };
  }
}

/** `settings [save] [--bot <name>] [--yes]`. */
function parseSettingsArgs(rest: readonly string[]): Parsed {
  const args: SettingsArgs = { action: "list" };
  for (let index = 0; index < rest.length; index++) {
    const arg = rest[index] as string;
    if (arg === "save" && index === 0) {
      args.action = "save";
      continue;
    }
    if (arg === "--help" || arg === "-h") {
      return { kind: "help" };
    }
    if (arg === "--yes" || arg === "-y") {
      args.yes = true;
      continue;
    }
    const eq = arg.indexOf("=");
    const name = eq === -1 ? arg : arg.slice(0, eq);
    if (name !== "--bot") {
      return {
        kind: "error",
        message: arg.startsWith("-")
          ? `settings: unknown option "${arg}"`
          : `settings: unexpected "${arg}" (settings takes save, or nothing)`,
      };
    }
    const value = eq === -1 ? rest[++index] : arg.slice(eq + 1);
    if (value === undefined || value === "") {
      return { kind: "error", message: "settings: --bot needs a value" };
    }
    args.bot = value;
  }
  if (args.yes === true && args.action !== "save") {
    return { kind: "error", message: "settings: --yes is save's" };
  }
  return { kind: "settings", settings: args };
}

/** `service <action> [name] [options] [-- claude arguments]`. */
function parseServiceArgs(rest: readonly string[]): Parsed {
  const [action, ...more] = rest;
  const help = (arg: string | undefined) => arg === "--help" || arg === "-h" || arg === "help";
  const own = more.includes("--") ? more.slice(0, more.indexOf("--")) : more;
  if (help(action) || own.some(help)) {
    return { kind: "help", usage: SERVICE_USAGE };
  }
  if (action === undefined || !(SERVICE_ACTIONS as readonly string[]).includes(action)) {
    return {
      kind: "error",
      message: `service takes ${SERVICE_ACTIONS.join(", ")}`,
      usage: SERVICE_USAGE,
    };
  }
  const service: ServiceArgs = {
    action: action as ServiceAction,
    remoteControl: false,
    dryRun: false,
    extraArgs: [],
  };
  const keys = {
    "--name": "name",
    "--config": "config",
    "--dir": "dir",
    "--bot": "bot",
    "--path": "path",
  } as const;
  const installOnly = new Set([
    "--config",
    "--dir",
    "--bot",
    "--path",
    "--remote-control",
    "--codex",
    "--no-codex",
  ]);
  for (let index = 0; index < more.length; index++) {
    const arg = more[index] as string;
    if (arg === "--") {
      if (service.action !== "install") {
        return { kind: "error", message: `service ${action}: claude's arguments are install's` };
      }
      service.extraArgs = more.slice(index + 1);
      break;
    }
    if (!arg.startsWith("-")) {
      if (service.name !== undefined || service.action === "list") {
        return { kind: "error", message: `service ${action}: unexpected "${arg}"` };
      }
      service.name = arg;
      continue;
    }
    const eq = arg.indexOf("=");
    const name = eq === -1 ? arg : arg.slice(0, eq);
    if (installOnly.has(name) && service.action !== "install" && name !== "--bot") {
      return { kind: "error", message: `service ${action}: ${name} is install's` };
    }
    if (arg === "--dry-run") {
      service.dryRun = true;
      continue;
    }
    if (arg === "--remote-control") {
      service.remoteControl = true;
      continue;
    }
    if (arg === "--switchboard") {
      if (service.action === "list") {
        return { kind: "error", message: "service list: --switchboard is not list's" };
      }
      service.switchboard = true;
      continue;
    }
    if (arg === "--codex" || arg === "--no-codex") {
      if (service.codex !== undefined && service.codex !== (arg === "--codex")) {
        return {
          kind: "error",
          message: `service ${action}: --codex and --no-codex exclude each other`,
        };
      }
      service.codex = arg === "--codex";
      continue;
    }
    if (!(name in keys)) {
      return { kind: "error", message: `service ${action}: unknown option "${arg}"` };
    }
    const value = eq === -1 ? more[++index] : arg.slice(eq + 1);
    if (value === undefined || value === "") {
      return { kind: "error", message: `service ${action}: ${name} needs a value` };
    }
    service[keys[name as keyof typeof keys]] = value;
  }
  if (service.switchboard === true) {
    if (service.bot === undefined) {
      return { kind: "error", message: `service ${action}: --switchboard needs --bot <bot>` };
    }
    const other = [
      service.name !== undefined && (service.action === "install" ? "--name" : "a name"),
      service.config !== undefined && "--config",
      service.dir !== undefined && "--dir",
      service.remoteControl && "--remote-control",
      service.codex !== undefined && (service.codex ? "--codex" : "--no-codex"),
      service.extraArgs.length > 0 && "claude's arguments",
    ].filter((one): one is string => typeof one === "string");
    if (other.length > 0) {
      return {
        kind: "error",
        message: `service ${action} --switchboard takes no ${other.join(", ")}: the service is switchboard-<bot>`,
      };
    }
    return { kind: "service", service };
  }
  if (service.bot !== undefined && service.action !== "install") {
    return { kind: "error", message: `service ${action}: --bot is install's (or --switchboard's)` };
  }
  if (service.action !== "install" && service.action !== "list" && service.name === undefined) {
    return { kind: "error", message: `service ${action} takes the service's name` };
  }
  return { kind: "service", service };
}

/** `switchboard --bot <name>`. */
function parseSwitchboardArgs(rest: readonly string[]): Parsed {
  let bot: string | undefined;
  for (let index = 0; index < rest.length; index++) {
    const arg = rest[index] as string;
    if (arg === "--help" || arg === "-h") {
      return { kind: "help" };
    }
    const eq = arg.indexOf("=");
    const name = eq === -1 ? arg : arg.slice(0, eq);
    if (name !== "--bot") {
      return { kind: "error", message: `switchboard: unknown argument "${arg}"` };
    }
    const value = eq === -1 ? rest[++index] : arg.slice(eq + 1);
    if (value === undefined || value === "") {
      return { kind: "error", message: "switchboard: --bot needs a value" };
    }
    bot = value;
  }
  if (bot === undefined) {
    return { kind: "error", message: "switchboard needs --bot <name>" };
  }
  return { kind: "switchboard", bot };
}

export const SETUP_USAGE = `Usage:
  teleclaude setup [--dir <folder>] [--name <name>]
      Set up a session for a project folder as a service, asking as it goes: the bot's
      token (not shown as you type) and its owner (you send /start to the bot) in
      ~/.config/teleclaude/config.yaml, the teleclaude plugin for Claude Code, the
      teleclaude command in ~/.local/bin, the session's config, and the service (a
      systemd user unit on Linux, a launchd agent on macOS). Running it again changes
      nothing that is right, and asks before replacing anything.
  teleclaude setup status
      The config's bots (never a token), the plugin, and the services.
  teleclaude setup uninstall [<name>]
      Stop and remove a service setup made, and its session config, after asking;
      config.yaml and the plugin stay.

Options:
  --dir <folder>    the project folder (default: asked, the current folder offered)
  --name <name>     the service's name (default: the folder's name)`;

/** `setup [status|uninstall [name]] [--dir <folder>] [--name <name>]`. */
function parseSetupArgs(rest: readonly string[]): Parsed {
  const help = (arg: string | undefined) => arg === "--help" || arg === "-h" || arg === "help";
  if (rest.some(help)) {
    return { kind: "help", usage: SETUP_USAGE };
  }
  const [first, ...more] = rest;
  const named = (SETUP_ACTIONS as readonly string[]).includes(first ?? "");
  const setup: SetupArgs = { action: named ? (first as SetupAction) : "install" };
  const args = named ? more : rest;
  const error = (message: string): Parsed => ({
    kind: "error",
    message: `setup: ${message}`,
    usage: SETUP_USAGE,
  });
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] as string;
    if (!arg.startsWith("-")) {
      if (setup.action !== "uninstall" || setup.name !== undefined) {
        return error(`unexpected "${arg}"`);
      }
      setup.name = arg;
      continue;
    }
    const equals = arg.indexOf("=");
    const flag = equals === -1 ? arg : arg.slice(0, equals);
    if ((flag !== "--dir" && flag !== "--name") || setup.action !== "install") {
      return error(`unknown option "${arg}"`);
    }
    const value = equals === -1 ? args[++index] : arg.slice(equals + 1);
    if (value === undefined || value === "") {
      return error(`${flag} needs a value`);
    }
    setup[flag === "--dir" ? "dir" : "name"] = value;
  }
  return { kind: "setup", setup };
}

export const MCP_USAGE = `Usage:
  teleclaude mcp
      teleclaude's MCP server over stdin and stdout, for the session the harness starts it
      in (CLAUDE_CODE_SESSION_ID, or TELECLAUDE_SESSION_ID from the runner). Not run by hand.
  teleclaude mcp list
      Its tools, as one JSON line: what the plugin registers in Claude Code.
  teleclaude mcp extensions --bot=<bot> --session=<id> [--project=<dir>] [--name=<name>]
      What the bot's extensions offer the session, as one JSON line: their tools'
      definitions as the server lists them, the extensions on and their skill text. The
      plugin registers the tools in Claude Code when the session attaches to the bot.
  teleclaude mcp call <tool> --session=<id> [--project=<dir>] [--name=<name>] [--meter=<json>]
                      [--by=delegate|agent] [--latest=<json>] [--project-file=<path>]
                      [--bots=<bot>,...]
      One call of a tool for a session, its arguments as JSON on stdin; prints one JSON line
      ({"ok":true,"text":...,"isError"?:true}). The plugin passes its calls this way; --meter
      is the session's meter, carried by a request that makes a message ("metered" in the
      line says how that request went); --by says whether a helper agent answers a request
      (command_answer, welcome_post) or the session itself; --latest is the latest chat the
      call answers in place of the session's (a helper agent's latest message, for reply);
      --project-file names the project's teleclaude file when it is not .claude/teleclaude.md;
      --bots names the bots that offer an extension tool (otherwise the attached bots are
      asked).
`;

/** \`mcp\`, \`mcp list\`, \`mcp extensions ...\`, \`mcp call <tool> ...\`. */
export type McpArgs =
  | { action: "serve" }
  | { action: "list" }
  | {
      action: "call";
      tool: string;
      session: string;
      project?: string;
      name?: string;
      /** The project's teleclaude file, where the harness names another than the default. */
      projectFile?: string;
      /** The session's meter (the mod's), carried by a request that makes a message. */
      meter?: string;
      /** Who answers a request (command_answer, welcome_post): a helper agent or the session. */
      by?: "delegate" | "agent";
      /** The latest chat the call answers (JSON), in place of the session's. */
      latest?: string;
      /** For an extension tool: the bots that offer it (`--bots=a,b`; empty: none). */
      bots?: string[];
    }
  | {
      action: "extensions";
      bot: string;
      session: string;
      project?: string;
      name?: string;
    };

function parseMcpArgs(rest: readonly string[]): Parsed {
  if (rest.some((arg) => arg === "--help" || arg === "-h" || arg === "help")) {
    return { kind: "help", usage: MCP_USAGE };
  }
  const error = (message: string): Parsed => ({ kind: "error", message, usage: MCP_USAGE });
  const [action, ...more] = rest;
  if (action === undefined) {
    return { kind: "mcp", mcp: { action: "serve" } };
  }
  if (action === "list") {
    return more.length === 0
      ? { kind: "mcp", mcp: { action: "list" } }
      : error("mcp list takes no arguments");
  }
  if (action === "extensions") {
    const values: Record<string, string> = {};
    for (const arg of more) {
      const match = /^--(session|project|name|bot)=(.*)$/s.exec(arg);
      if (match === null) {
        return error(`unexpected argument "${arg}"`);
      }
      values[match[1] as string] = match[2] as string;
    }
    if (!values.session || !values.bot) {
      return error("mcp extensions needs --session=<id> and --bot=<bot>");
    }
    return {
      kind: "mcp",
      mcp: {
        action: "extensions",
        bot: values.bot,
        session: values.session,
        ...(values.project !== undefined && values.project !== "" && { project: values.project }),
        ...(values.name !== undefined && values.name !== "" && { name: values.name }),
      },
    };
  }
  if (action !== "call") {
    return error(`unknown mcp action "${action}"`);
  }
  let tool: string | undefined;
  const values: Record<string, string> = {};
  for (const arg of more) {
    const match = /^--(session|project|name|meter|by|latest|project-file|bots)=(.*)$/s.exec(arg);
    if (match !== null) {
      values[match[1] as string] = match[2] as string;
    } else if (tool === undefined && !arg.startsWith("-")) {
      tool = arg;
    } else {
      return error(`unexpected argument "${arg}"`);
    }
  }
  if (tool === undefined || !values.session) {
    return error("mcp call needs a tool and --session=<id>");
  }
  return {
    kind: "mcp",
    mcp: {
      action: "call",
      tool,
      session: values.session,
      ...(values.project !== undefined && values.project !== "" && { project: values.project }),
      ...(values.name !== undefined && values.name !== "" && { name: values.name }),
      ...(values.meter !== undefined && values.meter !== "" && { meter: values.meter }),
      ...((values.by === "delegate" || values.by === "agent") && { by: values.by }),
      ...(values.latest !== undefined && values.latest !== "" && { latest: values.latest }),
      ...(values["project-file"] !== undefined &&
        values["project-file"] !== "" && { projectFile: values["project-file"] }),
      ...(values.bots !== undefined && {
        bots: values.bots.split(",").filter((bot) => bot !== ""),
      }),
    },
  };
}

export const PROXY_USAGE = `Usage:
  teleclaude proxy install [--dry-run]
      Install the Codex proxy (CLIProxyAPI) if it isn't there (Homebrew on macOS; on Linux
      a release pinned by teleclaude, into ~/.local/share/teleclaude/proxy), write its
      config to ~/.config/teleclaude/proxy (loopback only, a random local key, readable by
      you only), run it as the service "proxy", and sign it in to ChatGPT.
  teleclaude proxy login
      Sign it in to your ChatGPT account (again) with a device code.
  teleclaude proxy status
      Where it is, whether it answers and is signed in, and its service's state and logs.
  teleclaude proxy uninstall [--dry-run]
      Stop and remove its service; its config and sign-in stay.

One proxy serves every session of this OS user that uses Codex models: teleclaude run
--codex, or model.provider: codex in the runner config (docs/codex.md).`;

export const CUSTODIAN_USAGE = `Usage:
  teleclaude custodian status
      Whether this OS user's custodian runs, and its plans (from
      ~/.config/teleclaude/custody.yaml), each ready or what is wrong with it; never a token.
  teleclaude custodian stop
      Stop it; the next runner that needs a plan starts it again.
  teleclaude custodian run
      Run it here, in the foreground (a runner whose config has custody: starts it in the
      background by itself).

Credential custody runs runner sessions on plans (Claude setup-tokens) the custodian holds,
instead of the account-wide login: the runner config's custody: names them
(docs/configuration.md#credential-custody).`;

/** \`custodian <action>\`. */
function parseCustodianArgs(rest: readonly string[]): Parsed {
  const [action, ...more] = rest;
  const help = (arg: string | undefined) => arg === "--help" || arg === "-h" || arg === "help";
  if (help(action) || more.some(help)) {
    return { kind: "help", usage: CUSTODIAN_USAGE };
  }
  if (action === undefined || !(CUSTODIAN_ACTIONS as readonly string[]).includes(action)) {
    return {
      kind: "error",
      message: `custodian takes ${CUSTODIAN_ACTIONS.join(", ")}`,
      usage: CUSTODIAN_USAGE,
    };
  }
  if (more.length > 0) {
    return {
      kind: "error",
      message: `custodian ${action}: unexpected "${more[0]}"`,
      usage: CUSTODIAN_USAGE,
    };
  }
  return { kind: "custodian", action: action as CustodianAction };
}

/** \`proxy <action> [--dry-run]\`. */
function parseProxyArgs(rest: readonly string[]): Parsed {
  const [action, ...more] = rest;
  const help = (arg: string | undefined) => arg === "--help" || arg === "-h" || arg === "help";
  if (help(action) || more.some(help)) {
    return { kind: "help", usage: PROXY_USAGE };
  }
  if (action === undefined || !(PROXY_ACTIONS as readonly string[]).includes(action)) {
    return {
      kind: "error",
      message: `proxy takes ${PROXY_ACTIONS.join(", ")}`,
      usage: PROXY_USAGE,
    };
  }
  let dryRun = false;
  for (const arg of more) {
    if (arg === "--dry-run" && (action === "install" || action === "uninstall")) {
      dryRun = true;
      continue;
    }
    return { kind: "error", message: `proxy ${action}: unexpected "${arg}"`, usage: PROXY_USAGE };
  }
  return { kind: "proxy", action: action as ProxyAction, dryRun };
}

export function parseArgs(argv: readonly string[]): Parsed {
  const [command, ...rest] = argv;
  if (command === undefined || command === "--help" || command === "-h" || command === "help") {
    return { kind: "help" };
  }
  if (command === "--version" || command === "-v" || command === "version") {
    return { kind: "version" };
  }
  if (command === "share" || command === "join") {
    return parseShareArgs(command, rest);
  }
  if (command === "relay") {
    const [bot, ...extra] = rest;
    if (bot === undefined || bot.startsWith("-")) {
      return { kind: "error", message: "relay takes the bot's name, and --sandbox <profile>" };
    }
    if (extra.length === 0) {
      return { kind: "relay", bot };
    }
    const [flag, value, ...more] = extra;
    const inline =
      flag?.startsWith("--sandbox=") === true ? flag.slice("--sandbox=".length) : undefined;
    const sandbox = inline ?? (flag === "--sandbox" ? value : undefined);
    const left =
      inline === undefined ? more : [value, ...more].filter((item) => item !== undefined);
    if (sandbox === undefined || sandbox === "" || sandbox.startsWith("-") || left.length > 0) {
      return { kind: "error", message: "relay takes the bot's name, and --sandbox <profile>" };
    }
    return { kind: "relay", bot, sandbox };
  }
  if (command === "git-credential" || command === "github-token") {
    return parseCredentialArgs(command, rest);
  }
  if (command === "github-app") {
    return parseGithubAppArgs(rest);
  }
  if (command === "settings") {
    return parseSettingsArgs(rest);
  }
  if (command === "jobs") {
    return parseJobsArgs(rest);
  }
  if (command === "proxy") {
    return parseProxyArgs(rest);
  }
  if (command === "custodian") {
    return parseCustodianArgs(rest);
  }
  if (command === "envoy") {
    return { kind: "envoy", args: [...rest] };
  }
  if (command === "switchboard") {
    return parseSwitchboardArgs(rest);
  }
  if (command === "mcp") {
    return parseMcpArgs(rest);
  }
  if (command === "migrate") {
    return parseMigrateArgs(rest);
  }
  if (command === "setup") {
    return parseSetupArgs(rest);
  }
  if (command === "service") {
    const parsed = parseServiceArgs(rest);
    return parsed.kind === "error" ? { ...parsed, usage: SERVICE_USAGE } : parsed;
  }
  if (command !== "run") {
    return { kind: "error", message: `unknown command "${command}"` };
  }
  const run: RunArgs = {
    keepShell: false,
    roles: [],
    debug: false,
    codex: false,
    extraArgs: [],
  };
  for (let index = 0; index < rest.length; index++) {
    const arg = rest[index] as string;
    if (arg === "--") {
      run.extraArgs = rest.slice(index + 1);
      const owned = ownedFlag(run.extraArgs);
      if (owned !== undefined) {
        return {
          kind: "error",
          message: `${owned.flag} can't go to claude after --: ${owned.reason}`,
        };
      }
      break;
    }
    if (arg === "--help" || arg === "-h") {
      return { kind: "help" };
    }
    if (arg === "--keep-shell") {
      run.keepShell = true;
      continue;
    }
    if (arg === "--debug") {
      run.debug = true;
      continue;
    }
    if (arg === "--codex") {
      run.codex = true;
      continue;
    }
    if (arg === "--no-drafts") {
      run.drafts = false;
      continue;
    }
    if (arg === "--no-updates") {
      run.updates = false;
      continue;
    }
    if (arg === "--no-stall-checks") {
      run.stallChecks = false;
      continue;
    }
    const eq = arg.indexOf("=");
    const name = eq === -1 ? arg : arg.slice(0, eq);
    if (!VALUED.has(name)) {
      return { kind: "error", message: `unknown option "${arg}" (claude's own go after --)` };
    }
    let value: string | undefined;
    if (eq !== -1) {
      value = arg.slice(eq + 1);
    } else {
      value = rest[index + 1];
      index += 1;
    }
    if (value === undefined || value === "") {
      return { kind: "error", message: `${name} needs a value` };
    }
    switch (name) {
      case "--config":
        run.config = value;
        break;
      case "--bot":
        run.bot = value;
        break;
      case "--claude":
        run.claude = value;
        break;
      case "--shell":
        run.shell = value;
        break;
      case "--progress":
        if (!(RUNNER_PROGRESS as readonly string[]).includes(value)) {
          return { kind: "error", message: `--progress takes ${RUNNER_PROGRESS.join(", ")}` };
        }
        run.progress = value as RunnerProgress;
        break;
      case "--name":
        run.name = value;
        break;
      case "--sandbox":
        if (!/^[a-z][a-z0-9-]{0,31}$/.test(value)) {
          return {
            kind: "error",
            message: `--sandbox takes a sandbox profile's name, not "${value}"`,
          };
        }
        run.sandbox = value;
        break;
      case "--socket":
        run.socket = value;
        break;
      case "--workspace":
        run.workspace = value;
        break;
      case "--creator": {
        const id = Number(value);
        if (!/^\d{1,15}$/.test(value) || !Number.isSafeInteger(id) || id <= 0) {
          return {
            kind: "error",
            message: `--creator takes a creator's Telegram user id, not "${value}"`,
          };
        }
        run.creator = id;
        break;
      }
      case "--role":
        if (!ROLE_NAME.test(value) || value === GENERIC_ROLE) {
          return {
            kind: "error",
            message: `--role takes a role the bot config defines (lowercase letters, digits and dashes), not "${value}"`,
          };
        }
        if (!run.roles.includes(value)) {
          run.roles.push(value);
        }
        break;
      case "--stall-model":
      case "--stall-tool": {
        let ms: number;
        try {
          ms = parseShortDuration(value, name);
        } catch {
          return { kind: "error", message: `${name} takes a duration such as 90s, 2m or 1h` };
        }
        if (name === "--stall-model") {
          run.stallModelMs = ms;
        } else {
          run.stallToolMs = ms;
        }
        break;
      }
      case "--stop-timeout": {
        const seconds = Number(value);
        if (!Number.isFinite(seconds) || seconds < 0) {
          return { kind: "error", message: "--stop-timeout takes a number of seconds" };
        }
        run.stopTimeoutMs = seconds * 1000;
        break;
      }
    }
  }
  if (run.keepShell && run.shell !== undefined) {
    return { kind: "error", message: "--shell and --keep-shell exclude each other" };
  }
  return { kind: "run", run };
}

/**
 * `share <bot> [--socket] [--group] [--users] [--trusted]`, and
 * `join <bot> --socket` or `join <bot> --ssh [--command]`.
 */
function parseShareArgs(command: "share" | "join", rest: readonly string[]): Parsed {
  let bot: string | undefined;
  const options = new Map<string, string>();
  const allowed =
    command === "share"
      ? ["--socket", "--group", "--users", "--trusted"]
      : ["--socket", "--ssh", "--command"];
  for (let index = 0; index < rest.length; index++) {
    const arg = rest[index] as string;
    if (arg === "--help" || arg === "-h") {
      return { kind: "help" };
    }
    if (!arg.startsWith("--")) {
      if (bot !== undefined) {
        return { kind: "error", message: `${command} takes one bot` };
      }
      bot = arg;
      continue;
    }
    const eq = arg.indexOf("=");
    const name = eq === -1 ? arg : arg.slice(0, eq);
    if (!allowed.includes(name)) {
      return { kind: "error", message: `unknown option "${arg}" of ${command}` };
    }
    const value = eq === -1 ? rest[++index] : arg.slice(eq + 1);
    if (value === undefined || value === "") {
      return { kind: "error", message: `${name} needs a value` };
    }
    options.set(name, value);
  }
  if (bot === undefined) {
    return { kind: "error", message: `${command} needs the bot's name` };
  }
  const socket = options.get("--socket");
  if (command === "join") {
    const ssh = options.get("--ssh");
    const remoteCommand = options.get("--command");
    if (ssh !== undefined) {
      if (socket !== undefined) {
        return { kind: "error", message: "join takes --socket (this host) or --ssh, not both" };
      }
      return {
        kind: "join",
        join: { bot, ssh, ...(remoteCommand !== undefined && { command: remoteCommand }) },
      };
    }
    if (remoteCommand !== undefined) {
      return { kind: "error", message: "--command goes with --ssh" };
    }
    if (socket === undefined) {
      return {
        kind: "error",
        message: "join needs --socket (the path teleclaude share printed) or --ssh [user@]host",
      };
    }
    return { kind: "join", join: { bot, socket } };
  }
  const group = options.get("--group");
  const list = (name: string): string[] | undefined =>
    options
      .get(name)
      ?.split(",")
      .map((user) => user.trim())
      .filter(Boolean);
  const users = list("--users");
  const trusted = list("--trusted");
  return {
    kind: "share",
    share: {
      bot,
      ...(socket !== undefined && { socket }),
      ...(group !== undefined && { group }),
      ...(users !== undefined && users.length > 0 && { users }),
      ...(trusted !== undefined && trusted.length > 0 && { trusted }),
    },
  };
}

/** The first executable named `name` in a PATH-style list, checked with `isExecutable`. */
export function findOnPath(
  name: string,
  pathList: string | undefined,
  isExecutable: (file: string) => boolean,
): string | undefined {
  for (const dir of (pathList ?? "").split(":")) {
    if (dir === "") {
      continue;
    }
    const file = `${dir.replace(/\/+$/, "")}/${name}`;
    if (isExecutable(file)) {
      return file;
    }
  }
  return undefined;
}

/** A file-name-safe key for a project folder: its name and a short hash of the full path. */
export function projectKey(dir: string, hash: (text: string) => string): string {
  const name =
    dir
      .replace(/\/+$/, "")
      .split("/")
      .pop()
      ?.replace(/[^A-Za-z0-9._-]+/g, "_") || "root";
  return `${name}-${hash(dir).slice(0, 10)}`;
}
