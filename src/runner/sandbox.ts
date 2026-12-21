/**
 * The runner's sandbox mode (docs/design/sandboxes.md, "Hosting: runners in containers"):
 * `teleclaude run --sandbox <profile>` runs a sandbox profile's sessions, usually inside the
 * profile's container. It links to the profile's socket (or over SSH, `relay --sandbox`),
 * claims the profile, and runs one session per creator (`per: creator`) or one for the
 * profile (`per: profile`, the front desk's too), each in a folder of its own under the
 * workspace: its repositories, its harness state and its transcripts.
 *
 * The runner names each session's creator to the switchboard before the session starts;
 * the switchboard attaches a sandbox session only as the creator its runner named. The
 * runner takes no terminal: the sessions answer through the plugin, as the switchboard
 * routes the creators' messages to them (step 1). The plan's token comes over the link,
 * and goes into claude's environment only.
 *
 * Everything outside (the link, git, the files, claude) sits behind {@link SandboxDeps}, so
 * the logic is tested with fakes.
 */
import path from "node:path";
import { type Reply, SwitchboardError } from "../shared/client.js";
import { Secret } from "../shared/config.js";
import type {
  RequestBody,
  SandboxRunnerAction,
  SandboxRunnerProfile,
  SessionEvent,
} from "../shared/protocol.js";
import { DIGEST_MAX_AGE_MS, DIGEST_MAX_TURNS, sandboxSessionName } from "../shared/sandboxes.js";
import { Tracer } from "../shared/telemetry/traces.js";
import { BriefKeeper, briefStateOf, type DigestCaps } from "./briefs.js";
import { OAUTH_TOKEN_ENV } from "./custody.js";
import { GIT_TOKENS_ENV, GitTokenKeeper, gitTokensDir } from "./git-tokens.js";
import { claudeAdapter } from "./harness/claude.js";
import type { HarnessEvent, HarnessSession } from "./harness/events.js";
import { allowed } from "./models.js";
import { SandboxPermissions } from "./sandbox-permissions.js";
import type { LaunchSettings, SupervisorDeps, SupervisorOptions } from "./supervisor.js";
import { tracedGit } from "./traces.js";

/** The connection to the profile's socket, as the runner uses it. */
export interface SandboxConnection {
  request(body: RequestBody): Promise<Reply>;
  onClose(listener: () => void): void;
  /** What the switchboard pushes: the owner's word on a session (`sandbox-control`). */
  onEvent?(listener: (event: SessionEvent) => void): void;
  close(): void;
}

/** What a git command left: its exit code and what it wrote (never logged with a token). */
export interface GitResult {
  code: number;
  output: string;
}

export interface SandboxDeps {
  /** Connects to the profile's socket (or over SSH through `relay --sandbox`). */
  connect(): Promise<SandboxConnection>;
  /** Waits `ms`; resolves early when `signal` aborts. */
  sleep(ms: number, signal: AbortSignal): Promise<void>;
  log(line: string): void;
  debug(line: string): void;
  files: {
    mkdir(dir: string): Promise<void>;
    isDirectory(dir: string): Promise<boolean>;
    /** A JSON file's value; undefined when it is missing or unreadable. */
    readJson(file: string): Promise<unknown>;
    writeJson(file: string, value: unknown): Promise<void>;
    /** Writes a file only its owner may read (0600), replacing it in one step. */
    writeSecret(file: string, text: Secret): Promise<void>;
    /** Removes a folder and what is in it; nothing when it is missing. */
    remove(dir: string): Promise<void>;
  };
  /** Runs git with `args` in `cwd`, with more of its environment (a token, for one command). */
  git(args: string[], options: { cwd: string; env?: Record<string, string> }): Promise<GitResult>;
  /** Runs claude until the options' signal aborts (supervisor.ts's supervise). */
  supervise(options: SupervisorOptions, deps: SupervisorDeps): Promise<void>;
  /** Starts claude (supervisor.ts's spawn). */
  spawn: SupervisorDeps["spawn"];
  now(): number;
  /** A new session id (a UUID). */
  newId(): string;
  /** Runs `run` after `ms` (the briefs' idle wait); a real, unref'd timer without it. */
  setTimer?(ms: number, run: () => void): { cancel(): void };
  /** Runs `run` after `ms` (the git tokens' refreshes); a real, unref'd timer without it. */
  refreshTimer?(ms: number, run: () => void): { cancel(): void };
  /**
   * Its tracer (docs/observability.md#traces): each session's start in a span, its git commands
   * and its requests to the switchboard (the connection's, traced by the caller) inside it, and
   * its harness's turns. None: no spans.
   */
  tracer?: Tracer;
}

export interface SandboxOptions {
  /** The profile it runs. */
  profile: string;
  /**
   * The one creator of a `per: creator` profile whose sessions it runs (`--creator`,
   * `creator:`), so each creator can have a container of their own; all of them without.
   */
  creator?: number;
  /** The bot it expects the profile to be of, when the config names one. */
  bot?: string;
  /** Where each creator's folder goes. */
  workspace: string;
  /**
   * A shared contents checkout (`contents:`): each session's working folder is a git
   * worktree of it, on a branch of its own ({@link worktreeLayout}), instead of a folder
   * of its own; `worktrees` is where they go.
   */
  contents?: { checkout: string; worktrees?: string };
  /** The claude executable. */
  claude: string;
  /** The plugin's folder, loaded with --plugin-dir (the sessions' config folders have none). */
  pluginDir: string;
  /** git's credential helper for the sessions' repositories (`!… git-credential --bot=…`). */
  credentialHelper: (bot: string) => string;
  /**
   * Where the sessions' git token files go (git-tokens.ts's `gitTokensRoot`), a folder per
   * session under it: every sandboxed session of this OS user is denied reading it, its own
   * folder aside.
   */
  tokensRoot: string;
  /** SHELL for the sessions. */
  shell?: string;
  /**
   * How the sessions' plugin reaches the profile: TELECLAUDE_SOCKET (or TELECLAUDE_SSH)
   * and TELECLAUDE_SANDBOX, with TELECLAUDE_BOT added per profile.
   */
  clientEnv: Record<string, string>;
  stopTimeoutMs?: number;
  /**
   * Whether its spans may name its sessions' creators (the telemetry's `include-user-ids`): their
   * ids, and the session names made of their names. Without: the profile alone.
   */
  traceCreators?: boolean;
  signal: AbortSignal;
}

export { sandboxSessionName };

/** The session id the runner's own requests carry: it runs sessions, and is none. */
export const RUNNER_SESSION = "sandbox-runner";

/** The harness's events that show a turn of the session running. */
const TURN_WORK: ReadonlySet<HarnessEvent["type"]> = new Set([
  "session",
  "init",
  "delta",
  "message",
  "text",
  "tool",
  "api-error",
  "taken",
  "results",
]);

/** Back-off between attempts to link, as the owner's runner's link. */
export const LINK_RETRY_MS = [1_000, 2_000, 5_000, 10_000, 30_000] as const;

/** The tools a sandbox session goes without: it asks in the chat, where its creator is. */
export const SANDBOX_DENIED_HARNESS_TOOLS = ["AskUserQuestion"] as const;

/** What a sandbox session is told about running under its profile's runner. */
export const SANDBOX_PROMPT =
  "You run headless under the teleclaude runner, as a sandbox session (see the teleclaude " +
  "instructions for whose sandbox this is). Every message reaches you as a teleclaude event: " +
  "answer with the teleclaude tools (send, reply), never only in your reply text, which nobody " +
  "reads. Ask questions in the chat, not with AskUserQuestion. Your repositories are in the " +
  "folders under your working folder; git fetch and push work through the configured credential " +
  "helper (it reads tokens your runner keeps fresh, so never put a token in a remote URL). " +
  "Telegram shows Markdown bold, italics, code, code blocks, links and quotes, not headings or tables.";

/** A session the runner runs: a creator's, or the profile's one. */
interface Slot {
  key: string;
  creator?: { id: number; name: string; repos: string[] };
  controller: AbortController;
  done: Promise<void>;
  /** The session id it was last named with. */
  session?: string;
  /** Its briefs (#409), once its claude is supervised. */
  briefs?: BriefKeeper;
  /** Its git tokens' file, kept fresh while it runs. */
  tokens?: GitTokenKeeper;
}

/** Whether a slot's briefs are on, as a profile the switchboard gave says. */
export function briefOf(profile: SandboxRunnerProfile, key: string): boolean {
  if (key === "profile") {
    return profile.brief === true;
  }
  return profile.creators.find((creator) => String(creator.id) === key)?.brief === true;
}

/** What a session's digest covers at most: the profile's caps, else the defaults. */
export function digestCapsOf(profile: SandboxRunnerProfile): DigestCaps {
  return profile.digest ?? { maxAgeMs: DIGEST_MAX_AGE_MS, maxTurns: DIGEST_MAX_TURNS };
}

/** The folder of a slot under the workspace: the creator's id, or `profile`. */
export function slotFolder(workspace: string, creator: number | undefined): string {
  return path.join(workspace, creator === undefined ? "profile" : String(creator));
}

/**
 * Where a session's worktree of the shared contents checkout goes, and its branch: under
 * `worktrees`, by default `<contents>/../<name>.wt`, a folder per creator (their id, or
 * `profile`), on the branch `<id>/main`.
 */
export function worktreeLayout(
  contents: string,
  worktrees: string | undefined,
  creator: number | undefined,
): { dir: string; branch: string } {
  const key = creator === undefined ? "profile" : String(creator);
  const parent = worktrees ?? path.join(path.dirname(contents), `${path.basename(contents)}.wt`);
  return { dir: path.join(parent, key), branch: `${key}/main` };
}

/**
 * git's configuration for a session's own git through its environment
 * (`GIT_CONFIG_COUNT`): its credential helper (only it), and its creator's name on
 * commits. A worktree shares its configuration file with the contents checkout and
 * every other creator's worktree, so nothing is written there.
 */
export function gitSessionEnv(helper: string, name: string, email: string): Record<string, string> {
  const entries: [string, string][] = [
    ["credential.helper", ""],
    ["credential.helper", helper],
    ["credential.useHttpPath", "true"],
  ];
  return {
    GIT_CONFIG_COUNT: String(entries.length),
    ...Object.fromEntries(
      entries.flatMap(([key, value], index) => [
        [`GIT_CONFIG_KEY_${index}`, key],
        [`GIT_CONFIG_VALUE_${index}`, value],
      ]),
    ),
    GIT_AUTHOR_NAME: name,
    GIT_AUTHOR_EMAIL: email,
    GIT_COMMITTER_NAME: name,
    GIT_COMMITTER_EMAIL: email,
  };
}

/** The address a session's commits carry: the profile's, and the creator's id. */
export function sandboxEmail(profile: string, creator: number | undefined): string {
  return `${profile}${creator === undefined ? "" : `-${creator}`}@sandbox.invalid`;
}

/**
 * Where each repository is cloned in the session's working folder: its name, or
 * `owner-name` when two repositories share a name.
 */
export function repoFolders(repos: readonly string[]): Map<string, string> {
  const names = new Map<string, number>();
  for (const repo of repos) {
    const name = repo.split("/")[1] ?? repo;
    names.set(name.toLowerCase(), (names.get(name.toLowerCase()) ?? 0) + 1);
  }
  return new Map(
    repos.map((repo) => {
      const [owner, name] = repo.split("/") as [string, string];
      return [repo, (names.get(name.toLowerCase()) ?? 0) > 1 ? `${owner}-${name}` : name];
    }),
  );
}

/**
 * claude's arguments for a profile's sessions: the plugin, the model, and the permissions:
 * in a container (`container: true`), no prompts; otherwise auto mode with the harness's own
 * sandbox on and commands kept in it. What auto mode still leaves to a person comes to the
 * runner (`--permission-prompt-tool stdio`, set by the supervisor), which puts it to the owner.
 */
export function sandboxClaudeArgs(
  profile: SandboxRunnerProfile,
  pluginDir: string,
  addDirs: readonly string[] = [],
  tokens?: { root: string; own: string },
): string[] {
  return [
    "--plugin-dir",
    pluginDir,
    ...addDirs.flatMap((dir) => ["--add-dir", dir]),
    ...(profile.model !== undefined ? ["--model", profile.model] : []),
    ...(profile.container
      ? ["--permission-mode", "bypassPermissions"]
      : ["--permission-mode", "auto", "--settings", JSON.stringify(sandboxSettings(tokens))]),
    "--disallowedTools",
    ...SANDBOX_DENIED_HARNESS_TOOLS,
  ];
}

/**
 * The harness settings of a session under the harness's sandbox: the sandbox on, with no
 * commands outside it; and with `tokens`, the git token folders of every sandboxed session
 * closed to its commands (`denyRead`) but its own (`allowRead`), and to its file tools
 * (a `Read` deny rule, which covers its own too: only git's helper reads it, from a command).
 */
export function sandboxSettings(tokens?: { root: string; own: string }): Record<string, unknown> {
  return {
    sandbox: {
      enabled: true,
      allowUnsandboxedCommands: false,
      ...(tokens !== undefined && {
        filesystem: { denyRead: [tokens.root], allowRead: [tokens.own] },
      }),
    },
    ...(tokens !== undefined && {
      permissions: { deny: [`Read(/${tokens.root}/**)`] },
    }),
  };
}

/**
 * Why a session may not run on `model` (claude's own name for it, from its init), or
 * undefined when the profile's `models` allow it.
 */
export function modelProblem(profile: SandboxRunnerProfile, model: string): string | undefined {
  if (profile.models === undefined || allowed(profile.models, model)) {
    return undefined;
  }
  return `model ${model} is outside sandbox ${profile.profile}'s models (${[
    ...(profile.models.allow ?? []).map((pattern) => `allow ${pattern}`),
    ...(profile.models.deny ?? []).map((pattern) => `deny ${pattern}`),
  ].join(", ")})`;
}

/** A shell word for git's `!` helpers: single-quoted. */
export function shellWord(text: string): string {
  return `'${text.replace(/'/g, `'\\''`)}'`;
}

/** git's arguments that give it one token for one command, from its environment only. */
const TOKEN_HELPER = [
  "-c",
  "credential.helper=",
  "-c",
  'credential.helper=!f() { echo username=x-access-token; echo "password=$TELECLAUDE_GIT_TOKEN"; }; f',
];

/**
 * The link to the profile's socket: claims the profile, keeps the sessions it named named
 * across reconnects, and carries the runner's requests.
 */
export class SandboxLink {
  readonly #deps: Pick<SandboxDeps, "connect" | "sleep" | "log" | "debug">;
  readonly #profile: string;
  readonly #creator: number | undefined;
  readonly #onProfile: (profile: SandboxRunnerProfile) => void;
  /** The owner's word on a session, pushed by the switchboard. */
  onControl: ((event: Extract<SessionEvent, { type: "sandbox-control" }>) => void) | undefined;
  #connection: SandboxConnection | undefined;
  #waiters: (() => void)[] = [];
  /** The sessions named so far, by id: their creator. */
  readonly #named = new Map<string, number | undefined>();

  constructor(
    deps: Pick<SandboxDeps, "connect" | "sleep" | "log" | "debug">,
    profile: string,
    onProfile: (profile: SandboxRunnerProfile) => void,
    creator?: number,
  ) {
    this.#deps = deps;
    this.#profile = profile;
    this.#creator = creator;
    this.#onProfile = onProfile;
  }

  /** Keeps the link up until `signal` aborts. */
  async run(signal: AbortSignal): Promise<void> {
    let failures = 0;
    while (!signal.aborted) {
      let connection: SandboxConnection | undefined;
      try {
        connection = await this.#deps.connect();
        const closed = new Promise<void>((resolve) => connection?.onClose(resolve));
        connection.onEvent?.((event) => {
          if (event.type === "sandbox-control") {
            this.onControl?.(event);
          }
        });
        const reply = await connection.request({
          type: "sandbox-runner",
          sessionId: RUNNER_SESSION,
          action: {
            kind: "claim",
            ...(this.#creator !== undefined && { creator: this.#creator }),
          },
        });
        const profile = reply.sandboxRunner?.profile;
        if (profile === undefined || profile.profile !== this.#profile) {
          throw new Error(
            `the socket is not sandbox ${this.#profile}'s${profile === undefined ? "" : ` (it is ${profile.profile}'s)`}`,
          );
        }
        if (this.#creator !== undefined && profile.creator !== this.#creator) {
          throw new Error(`the switchboard did not give creator ${this.#creator}'s sessions alone`);
        }
        // After a reconnect (the switchboard restarted, say), the sessions are named again.
        for (const [session, creator] of this.#named) {
          await connection.request(nameRequest(session, creator)).catch((error: unknown) => {
            this.#deps.log(`naming session ${session} again failed: ${(error as Error).message}`);
          });
        }
        this.#connection = connection;
        failures = 0;
        this.#deps.log(`linked to sandbox ${profile.profile} of ${profile.bot}`);
        for (const wake of this.#waiters.splice(0)) {
          wake();
        }
        this.#onProfile(profile);
        const aborted = new Promise<void>((resolve) =>
          signal.addEventListener("abort", () => resolve(), { once: true }),
        );
        await Promise.race([closed, aborted]);
        this.#connection = undefined;
        if (signal.aborted) {
          connection.close();
          return;
        }
        this.#deps.log("the link to the switchboard dropped; linking again");
      } catch (error) {
        this.#connection = undefined;
        connection?.close();
        if (failures === 0) {
          this.#deps.log(`linking to sandbox ${this.#profile} failed: ${(error as Error).message}`);
        }
        failures += 1;
      }
      const wait = LINK_RETRY_MS[Math.min(failures, LINK_RETRY_MS.length - 1)] ?? 1_000;
      await this.#deps.sleep(wait, signal);
    }
    for (const wake of this.#waiters.splice(0)) {
      wake();
    }
  }

  /** Whether the profile is claimed on a live link now. */
  get linked(): boolean {
    return this.#connection !== undefined;
  }

  /**
   * Asks the switchboard, once linked: a refusal rejects (a SwitchboardError); a link that
   * drops meanwhile is waited out and asked again. Rejects once `signal` aborts.
   */
  async ask(action: SandboxRunnerAction, signal: AbortSignal): Promise<Reply> {
    let failed: SandboxConnection | undefined;
    for (;;) {
      const connection = await this.#ready(signal, failed);
      if (connection === undefined) {
        throw new Error("the runner is stopping");
      }
      try {
        return await connection.request({
          type: "sandbox-runner",
          sessionId: RUNNER_SESSION,
          action,
        });
      } catch (error) {
        if (error instanceof SwitchboardError) {
          throw error;
        }
        failed = connection;
      }
    }
  }

  /** Names a session's creator; the creator's earlier sessions are no longer named. */
  async name(session: string, creator: number | undefined, signal: AbortSignal): Promise<void> {
    await this.ask({ kind: "session", session, ...(creator !== undefined && { creator }) }, signal);
    for (const [other, named] of [...this.#named]) {
      if (other !== session && named === creator) {
        this.#named.delete(other);
      }
    }
    this.#named.set(session, creator);
  }

  /** The live link, once there is one other than `not`; undefined once `signal` aborts. */
  async #ready(
    signal: AbortSignal,
    not: SandboxConnection | undefined,
  ): Promise<SandboxConnection | undefined> {
    while (!signal.aborted) {
      const connection = this.#connection;
      if (connection !== undefined && connection !== not) {
        return connection;
      }
      await new Promise<void>((resolve) => {
        this.#waiters.push(resolve);
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
    }
    return undefined;
  }
}

function nameRequest(session: string, creator: number | undefined): RequestBody {
  return {
    type: "sandbox-runner",
    sessionId: RUNNER_SESSION,
    action: { kind: "session", session, ...(creator !== undefined && { creator }) },
  };
}

/** The runner of one sandbox profile: its link and its sessions. */
export class SandboxRunner {
  readonly #deps: SandboxDeps;
  readonly #options: SandboxOptions;
  readonly #link: SandboxLink;
  readonly #slots = new Map<string, Slot>();
  #profile: SandboxRunnerProfile | undefined;
  /** Resolves the first profile's wait. */
  #gotProfile: (() => void) | undefined;
  #reconciling: Promise<void> = Promise.resolve();
  /** Stops it from within (a profile of another bot); the options' signal from without. */
  readonly #stop = new AbortController();
  readonly #signal: AbortSignal;

  readonly #tracer: Tracer;

  constructor(deps: SandboxDeps, options: SandboxOptions) {
    this.#tracer = deps.tracer ?? new Tracer({ enabled: false });
    // Its git commands in client spans, while tracing.
    const tracer = deps.tracer;
    this.#deps = tracer === undefined ? deps : { ...deps, git: tracedGit(() => tracer, deps.git) };
    this.#options = options;
    this.#signal = AbortSignal.any([options.signal, this.#stop.signal]);
    this.#link = new SandboxLink(
      deps,
      options.profile,
      (profile) => this.#onProfile(profile),
      options.creator,
    );
    this.#link.onControl = (event) => this.#onControl(event);
  }

  /** Whether each slot's briefs are on, as the switchboard said last (by slot key). */
  readonly #briefs = new Map<string, boolean>();

  /** The owner's word on one of its sessions, from the switchboard. */
  #onControl(event: Extract<SessionEvent, { type: "sandbox-control" }>): void {
    const key = event.creator === undefined ? "profile" : String(event.creator);
    if (event.brief !== undefined) {
      this.#briefs.set(key, event.brief);
      this.#slots.get(key)?.briefs?.configure(event.brief);
    }
    if (event.digest !== undefined) {
      const briefs = this.#slots.get(key)?.briefs;
      if (briefs === undefined) {
        // Not running now: what it did is kept for the next digest it makes.
        this.#deps.log(`no digest of ${key}: its session isn't running`);
      } else {
        briefs.requestDigest(event.digest);
      }
    }
  }

  /** The sessions it runs now, by key (a creator's id, or `profile`). */
  get sessions(): string[] {
    return [...this.#slots.keys()];
  }

  /** Runs until the options' signal aborts and every session stopped. Resolves with an exit code. */
  async run(): Promise<number> {
    const signal = this.#signal;
    const linking = this.#link.run(signal);
    let failed = false;
    // The sessions come with the first profile; until then (or a stop) there is nothing to run.
    await new Promise<void>((resolve) => {
      this.#gotProfile = resolve;
      signal.addEventListener("abort", () => resolve(), { once: true });
    });
    const profile = this.#profile;
    if (
      profile !== undefined &&
      this.#options.bot !== undefined &&
      profile.bot !== this.#options.bot
    ) {
      this.#deps.log(
        `sandbox ${profile.profile} is ${profile.bot}'s, not ${this.#options.bot}'s: check the socket and the config's bot`,
      );
      failed = true;
      this.#stop.abort();
    }
    await new Promise<void>((resolve) => {
      if (signal.aborted) {
        resolve();
      }
      signal.addEventListener("abort", () => resolve(), { once: true });
    });
    await this.#reconciling;
    for (const slot of this.#slots.values()) {
      slot.controller.abort();
    }
    await Promise.all([...this.#slots.values()].map((slot) => slot.done));
    await linking;
    return failed ? 1 : 0;
  }

  #onProfile(profile: SandboxRunnerProfile): void {
    if (this.#options.bot !== undefined && profile.bot !== this.#options.bot) {
      this.#profile = profile;
      this.#gotProfile?.();
      return;
    }
    this.#profile = profile;
    // Whether briefs are on, as the switchboard says now (it may have changed while unlinked).
    for (const key of [
      "profile",
      ...profile.creators.map((creator) => String(creator.id)),
      ...this.#slots.keys(),
    ]) {
      this.#briefs.set(key, briefOf(profile, key));
    }
    for (const [key, slot] of this.#slots) {
      slot.briefs?.configure(this.#briefs.get(key) ?? false);
      slot.briefs?.configureDigest(digestCapsOf(profile));
    }
    this.#reconciling = this.#reconciling.then(() => this.#reconcile(profile));
    void this.#reconciling.then(() => this.#gotProfile?.());
  }

  /** Starts the sessions the profile serves that don't run, and stops those it no longer does. */
  async #reconcile(profile: SandboxRunnerProfile): Promise<void> {
    if (this.#signal.aborted) {
      return;
    }
    const wanted = new Map<string, SandboxRunnerProfile["creators"][number] | undefined>(
      profile.per === "profile"
        ? [["profile", undefined]]
        : profile.creators.map((creator) => [String(creator.id), creator]),
    );
    for (const [key, slot] of this.#slots) {
      if (!wanted.has(key)) {
        this.#deps.log(
          `${slot.creator?.name ?? key} is no longer served by the profile: stopping their session`,
        );
        slot.controller.abort();
      }
    }
    for (const [key, creator] of wanted) {
      if (!this.#slots.has(key)) {
        await this.#start(profile, key, creator);
      }
    }
  }

  /** Starts one session: its folder, its repositories, then claude under the supervisor. */
  async #start(
    profile: SandboxRunnerProfile,
    key: string,
    creator: SandboxRunnerProfile["creators"][number] | undefined,
  ): Promise<void> {
    const deps = this.#deps;
    const options = this.#options;
    const who = creator === undefined ? `sandbox ${profile.profile}` : `${creator.name}'s session`;
    const log = (line: string): void => deps.log(`[${creator?.name ?? profile.profile}] ${line}`);
    const controller = new AbortController();
    const signal = AbortSignal.any([this.#signal, controller.signal]);
    const folder = slotFolder(options.workspace, creator?.id);
    const contents = options.contents;
    const tree =
      contents === undefined
        ? undefined
        : worktreeLayout(contents.checkout, contents.worktrees, creator?.id);
    // Its working folder: a worktree of the contents checkout, else a folder of its own.
    const work = tree?.dir ?? path.join(folder, "work");
    // Its repositories: in its working folder, or beside the worktree (added with --add-dir).
    const reposDir = tree === undefined ? work : path.join(folder, "repos");
    const configDir = path.join(folder, "claude");
    const stateFile = path.join(folder, "runner.json");
    const slot: Slot = {
      key,
      ...(creator !== undefined && { creator }),
      controller,
      done: Promise.resolve(),
    };
    this.#slots.set(key, slot);
    // Its start in a span of its own (docs/observability.md#traces): from here to claude's
    // first launch, its folders, worktree, tokens and clones inside it.
    const tracer = this.#tracer;
    const naming = options.traceCreators === true;
    const startSpan = tracer.start("session start", {
      kind: "internal",
      parent: null,
      attributes: {
        "teleclaude.sandbox.profile": profile.profile,
        "teleclaude.sandbox.per": profile.per,
        ...(naming && {
          "teleclaude.session": sandboxSessionName(profile.profile, creator),
          ...(creator !== undefined && { "teleclaude.sandbox.creator": creator.id }),
        }),
      },
    });
    let started = false;
    const startEnded = (outcome: string, error?: string): void => {
      if (started) {
        return;
      }
      started = true;
      startSpan.setAttribute("teleclaude.outcome", outcome);
      if (error !== undefined) {
        startSpan.setAttribute("error.type", error);
        startSpan.fail(error);
      }
      startSpan.end();
    };
    slot.done = (async () => {
      try {
        const tokens = await tracer.run(startSpan, () =>
          this.#prepare(profile, key, creator, {
            configDir,
            work,
            reposDir,
            ...(contents !== undefined && tree !== undefined && { contents, tree }),
            slot,
            signal,
            log,
          }),
        );
        const repos = [...new Set([...profile.repos, ...(creator?.repos ?? [])])];
        // Its life after the start isn't the start's: its turns and reports are spans of their own.
        await tracer.outside(() =>
          this.#supervise(profile, creator, slot, {
            work,
            configDir,
            stateFile,
            signal,
            log,
            addDirs: tree !== undefined && repos.length > 0 ? [reposDir] : [],
            tokens,
            ...(tree !== undefined && { worktree: true }),
            started: () => startEnded("started"),
            // Its first launch's naming and credentials are its start's.
            inStart: (fn) => (started ? fn() : tracer.run(startSpan, fn)),
          }),
        );
        startEnded(signal.aborted ? "stopped" : "ended");
      } catch (error) {
        log(`${who} stopped on an error: ${(error as Error).message}`);
        startEnded("failed", "failed");
      } finally {
        await slot.tokens?.stop();
        if (this.#slots.get(key) === slot) {
          this.#slots.delete(key);
        }
      }
    })();
  }

  /** A session's folders, its worktree, its tokens and its repositories, before claude starts. */
  async #prepare(
    profile: SandboxRunnerProfile,
    key: string,
    creator: SandboxRunnerProfile["creators"][number] | undefined,
    at: {
      configDir: string;
      work: string;
      reposDir: string;
      contents?: { checkout: string };
      tree?: { dir: string; branch: string };
      slot: Slot;
      signal: AbortSignal;
      log: (line: string) => void;
    },
  ): Promise<GitTokenKeeper> {
    const deps = this.#deps;
    const options = this.#options;
    const tracer = this.#tracer;
    const { configDir, work, reposDir, contents, tree, slot, signal, log } = at;
    await deps.files.mkdir(configDir);
    if (contents !== undefined && tree !== undefined) {
      await this.#worktree(contents.checkout, tree, log);
    } else {
      await deps.files.mkdir(work);
    }
    const repos = [...new Set([...profile.repos, ...(creator?.repos ?? [])])];
    if (repos.length > 0) {
      await deps.files.mkdir(reposDir);
    }
    // The session's own tokens, in a file its git's helper reads (no socket in its sandbox).
    const tokens = new GitTokenKeeper(
      {
        ask: async (repo, askSignal) =>
          (
            await this.#link.ask(
              { kind: "token", repo, ...(creator !== undefined && { creator: creator.id }) },
              askSignal,
            )
          ).sandboxRunner?.token,
        mkdir: deps.files.mkdir,
        writeSecret: deps.files.writeSecret,
        remove: deps.files.remove,
        now: deps.now,
        // Its refreshes aren't its start's: spans of their own.
        setTimer: (ms, run) =>
          (
            deps.refreshTimer ??
            ((wait, fn) => {
              const timer = setTimeout(fn, wait);
              timer.unref();
              return { cancel: () => clearTimeout(timer) };
            })
          )(ms, () => tracer.outside(run)),
        log,
      },
      gitTokensDir(options.tokensRoot, profile.profile, key),
      repos,
    );
    slot.tokens = tokens;
    await tokens.start(signal);
    await this.#repositories(profile, creator, reposDir, tokens, signal, log);
    return tokens;
  }

  async #supervise(
    profile: SandboxRunnerProfile,
    creator: SandboxRunnerProfile["creators"][number] | undefined,
    slot: Slot,
    at: {
      work: string;
      configDir: string;
      stateFile: string;
      signal: AbortSignal;
      log: (line: string) => void;
      /** Folders beside the working folder the session may use (its repositories). */
      addDirs: string[];
      /** Its git tokens' file. */
      tokens: GitTokenKeeper;
      /** Its working folder is a worktree of the contents checkout. */
      worktree?: boolean;
      /** Its claude started (the first time): its start's span ends. */
      started?: () => void;
      /** Runs its launch's work in its start's span, until claude started. */
      inStart?: <T>(fn: () => Promise<T>) => Promise<T>;
    },
  ): Promise<void> {
    const deps = this.#deps;
    const options = this.#options;
    const { signal, log } = at;
    const inStart = at.inStart ?? (<T>(fn: () => Promise<T>): Promise<T> => fn());
    /** The running harness session, while there is one. */
    let write: HarnessSession | undefined;
    let expected: string | undefined;
    /** How many times claude started for this slot in this run: restarts are the rest. */
    let launches = 0;
    const report = (action: SandboxRunnerAction): void => {
      // On the runner's signal, not the session's: a report on a session it stops still goes.
      this.#link.ask(action, this.#signal).catch((error: unknown) => {
        deps.debug(`reporting ${action.kind} failed: ${(error as Error).message}`);
      });
    };
    const name = async (session: string): Promise<void> => {
      await this.#link.name(session, creator?.id, signal);
      slot.session = session;
    };
    // Its permission prompts, to the owner over the link (a container's sessions ask none).
    const permissions = profile.container
      ? undefined
      : new SandboxPermissions({
          ask: (action, askSignal) => this.#link.ask(action, askSignal),
          answer: (id, answer) => write?.answer(id, answer),
          session: () => slot.session,
          log,
          debug: deps.debug,
          signal,
        });
    // Its briefs (#409): its own /recap after work, to the owner alone, over the link.
    const briefsFile = path.join(path.dirname(at.stateFile), "briefs.json");
    /** A turn of the session's runs (as its stdout shows it). */
    let running = false;
    /** The runner's own turns written and not ended yet (the connect commands). */
    let ownTurns = 0;
    const briefs = new BriefKeeper(
      {
        submit: () => {
          if (write?.recap === undefined || running) {
            return false;
          }
          write.recap();
          return true;
        },
        idle: () => write !== undefined && !running && ownTurns === 0,
        post: (text, as) => {
          const session = slot.session;
          if (session !== undefined) {
            void this.#link
              .ask({ kind: "brief", session, as, text }, signal)
              .catch((error: unknown) =>
                log(`posting the ${as} failed: ${(error as Error).message}`),
              );
          }
        },
        persist: (state) => {
          // Whether briefs are on is the switchboard's: only what happened since is kept here.
          deps.files
            .writeJson(briefsFile, {
              turns: state.turns,
              ...(state.digest !== undefined && { digest: state.digest }),
            })
            .catch((error: unknown) => {
              deps.debug(`keeping the brief's state failed: ${(error as Error).message}`);
            });
        },
        now: deps.now,
        setTimer:
          deps.setTimer ??
          ((ms, run) => {
            const timer = setTimeout(run, ms);
            timer.unref();
            return { cancel: () => clearTimeout(timer) };
          }),
        log,
      },
      {
        on: this.#briefs.get(slot.key) ?? briefOf(profile, slot.key),
        state: (({ on: _on, ...kept }) => kept)(
          briefStateOf(await deps.files.readJson(briefsFile)),
        ),
        digest: digestCapsOf(profile),
      },
    );
    slot.briefs = briefs;
    const plan = profile.plan;
    const supervisorOptions: SupervisorOptions = {
      executable: options.claude,
      cwd: at.work,
      bot: profile.bot,
      name: sandboxSessionName(profile.profile, creator),
      // Its turns' spans name its creator only with include-user-ids.
      ...(options.traceCreators !== true && { spanName: `sandbox ${profile.profile}` }),
      // The roles the config gives the session (the switchboard holds it to them either way).
      ...((): Partial<SupervisorOptions> => {
        const roles = (creator === undefined ? profile.roles : creator.roles) ?? [];
        const all =
          profile.frontDesk && !roles.includes("front-desk") ? ["front-desk", ...roles] : roles;
        return all.length === 0 ? {} : { roles: new Map([[profile.bot, all]]) };
      })(),
      ...(options.shell !== undefined && { shell: options.shell }),
      env: {
        ...options.clientEnv,
        // Its harness state and transcripts are its own, in its folder.
        CLAUDE_CONFIG_DIR: at.configDir,
        // Its git's helper reads its tokens from this file, never from a socket.
        [GIT_TOKENS_ENV]: at.tokens.file,
        // A worktree's configuration is the contents checkout's: its git is set up here.
        ...(at.worktree === true &&
          gitSessionEnv(
            options.credentialHelper(profile.bot),
            creator?.name ?? `sandbox ${profile.profile}`,
            sandboxEmail(profile.profile, creator?.id),
          )),
      },
      ...(plan !== undefined && {
        launch: async (): Promise<LaunchSettings> => {
          const reply = await inStart(() => this.#link.ask({ kind: "credentials" }, signal)).catch(
            (error: unknown) => {
              throw new Error(`no credentials: ${(error as Error).message}`);
            },
          );
          const credentials = reply.sandboxRunner?.credentials;
          if (credentials === undefined || credentials.plan !== plan) {
            throw new Error(`no credentials: the switchboard gave none for plan ${plan}`);
          }
          return {
            credentials: {
              plan,
              secretEnv: { [OAUTH_TOKEN_ENV]: new Secret(credentials.token) },
            },
          };
        },
      }),
      appendSystemPrompt: SANDBOX_PROMPT,
      configArgs: sandboxClaudeArgs(profile, options.pluginDir, at.addDirs, {
        root: options.tokensRoot,
        own: path.dirname(at.tokens.file),
      }),
      ...(permissions !== undefined && { promptOnStdio: true }),
      ...(options.stopTimeoutMs !== undefined && { stopTimeoutMs: options.stopTimeoutMs }),
      signal,
      newSessionId: () => deps.newId(),
      prepare: async (session) => {
        expected = session;
        await inStart(() => name(session));
      },
      mark: "sandbox",
    };
    await deps.supervise(supervisorOptions, {
      adapter: claudeAdapter,
      spawn: deps.spawn,
      readState: async () => {
        const value = await deps.files.readJson(at.stateFile);
        const sessionId =
          value !== null && typeof value === "object"
            ? (value as Record<string, unknown>).sessionId
            : undefined;
        return typeof sessionId === "string" ? { sessionId } : {};
      },
      writeState: (state) => deps.files.writeJson(at.stateFile, state),
      now: deps.now,
      sleep: deps.sleep,
      log,
      debug: deps.debug,
      tracer: () => this.#tracer,
      hooks: {
        started: (writer, info) => {
          at.started?.();
          write = writer;
          launches += 1;
          running = false;
          ownTurns = info.connecting ? 1 : 0;
        },
        exited: () => {
          write = undefined;
          running = false;
          ownTurns = 0;
          briefs.detached();
          permissions?.dropAll();
        },
        session: (session) => {
          if (session === expected) {
            return;
          }
          // claude started another session than the one named (a resume that failed):
          // named now, then attached again.
          expected = session;
          void name(session).then(
            () => {
              if (write !== undefined) {
                ownTurns += 1;
                for (const connect of claudeAdapter.connect([profile.bot])) {
                  write.send(connect);
                }
              }
            },
            (error: unknown) =>
              log(`naming session ${session} failed: ${(error as Error).message}`),
          );
        },
        output: (event) => {
          if (permissions !== undefined && event.type === "control") {
            permissions.onControlRequest(event.request);
            return;
          }
          if (permissions !== undefined && event.type === "control-cancelled") {
            permissions.onCancel(event.id);
            return;
          }
          const session = slot.session;
          briefs.observe(event);
          if (event.type === "turn-end") {
            running = false;
            // The recap's own turn, the connect, or the session's work.
            const recap = briefs.pending;
            const own = !recap && ownTurns > 0;
            if (own) {
              ownTurns -= 1;
            }
            briefs.turnEnded(event.end, recap || own);
            if (session !== undefined && !recap) {
              report({ kind: "report", session, turn: true });
            }
            return;
          }
          if (TURN_WORK.has(event.type)) {
            running = true;
          }
          if (event.type !== "init" || event.model === undefined) {
            return;
          }
          const model = event.model;
          const problem = modelProblem(profile, model);
          if (problem !== undefined) {
            log(`${problem}: stopping the session (fix the profile's model)`);
            if (session !== undefined) {
              // The creator and the owner are told, in words, by the switchboard.
              report({ kind: "model-refused", session, model });
            }
            slot.controller.abort();
            return;
          }
          if (session !== undefined) {
            report({
              kind: "report",
              session,
              model,
              restarts: Math.max(0, launches - 1),
            });
          }
        },
      },
    });
  }

  /**
   * The session's worktree of the contents checkout: kept when it is there (made by the
   * owner on the host, say, before it was mounted), else added on its branch, which is
   * made from the checkout's HEAD the first time. A failure stops the session from
   * starting: it would otherwise work in a folder that isn't the contents.
   */
  async #worktree(
    contents: string,
    tree: { dir: string; branch: string },
    log: (line: string) => void,
  ): Promise<void> {
    const deps = this.#deps;
    if (await deps.files.isDirectory(tree.dir)) {
      return;
    }
    await deps.files.mkdir(path.dirname(tree.dir));
    const known = await deps.git(
      ["rev-parse", "--verify", "--quiet", `refs/heads/${tree.branch}`],
      { cwd: contents },
    );
    const result = await deps.git(
      known.code === 0
        ? ["worktree", "add", tree.dir, tree.branch]
        : ["worktree", "add", "-b", tree.branch, tree.dir],
      { cwd: contents },
    );
    if (result.code !== 0) {
      throw new Error(
        `adding the worktree ${tree.dir} of ${contents} failed: ${lastLine(result.output)}`,
      );
    }
    log(`added the worktree ${tree.dir} of ${contents}, on ${tree.branch}`);
  }

  /**
   * Clones the session's repositories (the profile's and its creator's) into its working
   * folder at its first start, and fetches them at later ones, with the tokens the switchboard
   * gave for them alone (`tokens`, which logged any it didn't); then points git at
   * `teleclaude git-credential`, which reads the session's token file. Failures are logged:
   * the session still starts.
   */
  async #repositories(
    profile: SandboxRunnerProfile,
    creator: SandboxRunnerProfile["creators"][number] | undefined,
    work: string,
    tokens: GitTokenKeeper,
    signal: AbortSignal,
    log: (line: string) => void,
  ): Promise<void> {
    const repos = [...new Set([...profile.repos, ...(creator?.repos ?? [])])];
    const folders = repoFolders(repos);
    for (const repo of repos) {
      if (signal.aborted) {
        return;
      }
      const dir = path.join(work, folders.get(repo) ?? repo);
      const token = tokens.token(repo);
      const withToken = token === undefined ? [] : TOKEN_HELPER;
      const env: Record<string, string> = {
        GIT_TERMINAL_PROMPT: "0",
        ...(token !== undefined && { TELECLAUDE_GIT_TOKEN: token }),
      };
      const cloned = await this.#deps.files.isDirectory(path.join(dir, ".git"));
      const result = cloned
        ? await this.#deps.git([...withToken, "fetch", "--prune", "origin"], { cwd: dir, env })
        : await this.#deps.git([...withToken, "clone", `https://github.com/${repo}.git`, dir], {
            cwd: work,
            env,
          });
      if (result.code !== 0) {
        log(`${cloned ? "fetching" : "cloning"} ${repo} failed: ${lastLine(result.output)}`);
        continue;
      }
      log(`${cloned ? "fetched" : "cloned"} ${repo}`);
      if (cloned) {
        continue;
      }
      // The session's own pushes and fetches: the session's token, from its token file.
      for (const args of [
        ["config", "--add", "credential.helper", ""],
        ["config", "--add", "credential.helper", this.#options.credentialHelper(profile.bot)],
        ["config", "credential.useHttpPath", "true"],
        ["config", "user.name", creator?.name ?? `sandbox ${profile.profile}`],
        ["config", "user.email", sandboxEmail(profile.profile, creator?.id)],
      ]) {
        const set = await this.#deps.git(args, { cwd: dir });
        if (set.code !== 0) {
          log(`git ${args.slice(0, 2).join(" ")} in ${repo} failed: ${lastLine(set.output)}`);
        }
      }
    }
  }
}

/** A command's last line of output (git's error), short, for a log line. */
function lastLine(output: string): string {
  return (output.trim().split("\n").at(-1) ?? "").slice(0, 300) || "no output";
}
