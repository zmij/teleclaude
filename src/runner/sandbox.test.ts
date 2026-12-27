import path from "node:path";
import { describe, expect, it } from "vitest";
import { type Reply, SwitchboardError } from "../shared/client.js";
import type { PermissionAction, PermissionState } from "../shared/permission.js";
import type {
  RequestBody,
  SandboxRunnerAction,
  SandboxRunnerProfile,
  SessionEvent,
} from "../shared/protocol.js";
import { type SpanRecord, Tracer } from "../shared/telemetry/traces.js";
import {
  modelProblem,
  repoFolders,
  SANDBOX_PROMPT,
  type SandboxConnection,
  type SandboxDeps,
  type SandboxOptions,
  SandboxRunner,
  sandboxClaudeArgs,
  sandboxSessionName,
  shellWord,
  slotFolder,
  worktreeLayout,
} from "./sandbox.js";
import { type ClaudeProcess, type SpawnRequest, supervise } from "./supervisor.js";
import { tracedLink } from "./traces.js";

/**
 * The runner's sandbox mode (docs/design/sandboxes.md): one session per creator, named to
 * the switchboard before it starts, restarted and resumed; the profile's repositories, plan
 * and models. A fake switchboard, git, file system and claude stand in for the real ones.
 */

const ALICE = 2001;
const BOB = 2002;
const WORKSPACE = "/workspace";
const TOKENS = "/run/user/1000/teleclaude/sandbox-tokens";

function playground(extra: Partial<SandboxRunnerProfile> = {}): SandboxRunnerProfile {
  return {
    bot: "mybot",
    profile: "playground",
    per: "creator",
    frontDesk: false,
    container: true,
    repos: ["me/shared"],
    creators: [
      { id: ALICE, name: "Alice", repos: [] },
      { id: BOB, name: "Bob", repos: ["me/bob"] },
    ],
    model: "claude-sonnet-4-5",
    models: { allow: ["claude-sonnet-*"] },
    ...extra,
  };
}

/** A fake claude: the test emits its stdout and ends it. */
class FakeClaude implements ClaudeProcess {
  written: string[] = [];
  inputEnded = false;
  #queue: string[] = [];
  #wake: (() => void) | undefined;
  #done = false;
  #exit!: (code: number | null) => void;
  exited = new Promise<number | null>((resolve) => {
    this.#exit = resolve;
  });

  constructor(readonly request: SpawnRequest) {}

  write(line: string): void {
    this.written.push(line);
  }
  endInput(): void {
    this.inputEnded = true;
    this.exit(0);
  }
  kill(): void {
    this.exit(null);
  }
  emit(value: unknown): void {
    this.#queue.push(JSON.stringify(value));
    this.#wake?.();
  }
  exit(code: number | null): void {
    if (this.#done) {
      return;
    }
    this.#done = true;
    this.#wake?.();
    this.#exit(code);
  }
  get lines(): AsyncIterable<string> {
    const self = this;
    return {
      async *[Symbol.asyncIterator]() {
        for (;;) {
          const line = self.#queue.shift();
          if (line !== undefined) {
            yield line;
            continue;
          }
          if (self.#done) {
            return;
          }
          await new Promise<void>((resolve) => {
            self.#wake = resolve;
          });
        }
      },
    };
  }
  /** The value of a flag in its arguments. */
  arg(flag: string): string | undefined {
    const index = this.request.argv.indexOf(flag);
    return index === -1 ? undefined : this.request.argv[index + 1];
  }
}

/** The switchboard as the runner sees it on the profile's socket. */
class FakeSwitchboard {
  readonly requests: RequestBody[] = [];
  /** Everything that happened, in order: requests and claude starts. */
  readonly events: string[] = [];
  readonly connections: FakeConnection[] = [];
  profile: SandboxRunnerProfile;
  /** Repositories it gives no token for. */
  readonly noToken = new Set<string>();
  /** What each permission `wait` answers, in turn; `pending` once they run out. */
  readonly permissionStates: PermissionState[] = [];
  /** The permission requests the runner made. */
  readonly permissions: PermissionAction[] = [];
  /** The briefs and flags the runner posted. */
  readonly briefs: Extract<SandboxRunnerAction, { kind: "brief" }>[] = [];

  constructor(profile: SandboxRunnerProfile) {
    this.profile = profile;
  }

  connect = async (): Promise<SandboxConnection> => {
    const connection = new FakeConnection(this);
    this.connections.push(connection);
    return connection;
  };

  async answer(body: RequestBody): Promise<Reply> {
    this.requests.push(body);
    if (body.type !== "sandbox-runner") {
      throw new SwitchboardError("bad-request", `unexpected ${body.type}`);
    }
    const { action } = body;
    if (action.kind === "report" || action.kind === "model-refused") {
      // What the runner saw of its sessions: kept in the requests, not the events.
      return {};
    }
    if (action.kind === "brief") {
      this.briefs.push(action);
      return {};
    }
    if (action.kind === "permission") {
      const asked = action.action;
      this.permissions.push(asked);
      if (asked.kind === "ask") {
        return { permission: { kind: "asked", requestId: 7, timeoutMs: 600_000 } };
      }
      if (asked.kind === "wait") {
        const state = this.permissionStates.shift();
        if (state === undefined) {
          // Pending: a short real wait, so the runner's loop doesn't spin.
          await new Promise((resolve) => setTimeout(resolve, 2));
        }
        return { permission: { kind: "state", requestId: 7, state: state ?? "pending" } };
      }
      return { permission: { kind: "state", requestId: 7, state: "closed" } };
    }
    this.events.push(
      `${action.kind}${"session" in action ? ` ${action.session}` : ""}${"creator" in action && action.creator !== undefined ? ` ${action.creator}` : ""}${"repo" in action ? ` ${action.repo}` : ""}`,
    );
    switch (action.kind) {
      case "claim":
        return {
          sandboxRunner: {
            profile:
              action.creator === undefined
                ? this.profile
                : {
                    ...this.profile,
                    creator: action.creator,
                    creators: this.profile.creators.filter((c) => c.id === action.creator),
                  },
          },
        };
      case "session":
        return {};
      case "credentials":
        if (this.profile.plan === undefined) {
          throw new SwitchboardError("sandbox-refused", "no plan");
        }
        return { sandboxRunner: { credentials: { plan: this.profile.plan, token: "sk-plan" } } };
      case "token":
        if (this.noToken.has(action.repo)) {
          return { sandboxRunner: { token: { text: "not installed there", error: true } } };
        }
        return { sandboxRunner: { token: { text: "ok", data: { token: `ghs_${action.repo}` } } } };
    }
  }

  /** The creators named for sessions, by session id. */
  named(): Map<string, number | undefined> {
    const named = new Map<string, number | undefined>();
    for (const body of this.requests) {
      if (body.type === "sandbox-runner" && body.action.kind === "session") {
        named.set(body.action.session, body.action.creator);
      }
    }
    return named;
  }
}

class FakeConnection implements SandboxConnection {
  readonly #board: FakeSwitchboard;
  readonly #listeners: (() => void)[] = [];
  readonly #events: ((event: SessionEvent) => void)[] = [];
  closed = false;

  constructor(board: FakeSwitchboard) {
    this.#board = board;
  }
  request(body: RequestBody): Promise<Reply> {
    if (this.closed) {
      return Promise.reject(new Error("closed"));
    }
    return this.#board.answer(body);
  }
  onClose(listener: () => void): void {
    this.#listeners.push(listener);
  }
  onEvent(listener: (event: SessionEvent) => void): void {
    this.#events.push(listener);
  }
  /** The switchboard pushes an event. */
  push(event: SessionEvent): void {
    for (const listener of this.#events) {
      listener(event);
    }
  }
  close(): void {
    if (!this.closed) {
      this.closed = true;
      for (const listener of this.#listeners) {
        listener();
      }
    }
  }
}

/** Everything the runner touches, faked; the real supervisor runs on top. */
function harness(
  board: FakeSwitchboard,
  files = new Map<string, unknown>(),
  extra: Partial<SandboxOptions> & { gitCode?: (args: string[]) => number; tracer?: Tracer } = {},
) {
  const { gitCode, tracer, ...more } = extra;
  const children: FakeClaude[] = [];
  const git: { args: string[]; cwd: string; env?: Record<string, string> }[] = [];
  const dirs = new Set<string>();
  const logs: string[] = [];
  /** The token files written (their text), and the folders removed. */
  const secrets = new Map<string, string>();
  const removed: string[] = [];
  /** The tokens' refreshes, waiting. */
  const refreshes: { ms: number; run: () => void }[] = [];
  /** The briefs' idle waits, run by the test. */
  const timers: (() => void)[] = [];
  const controller = new AbortController();
  let ids = 0;
  const deps: SandboxDeps = {
    // As the runner does: its requests and the switchboard's events traced.
    connect:
      tracer === undefined
        ? board.connect
        : async () => tracedLink(() => tracer, await board.connect()),
    ...(tracer !== undefined && { tracer }),
    sleep: (_ms, signal) =>
      new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 1);
        signal.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true },
        );
      }),
    log: (line) => logs.push(line),
    debug: () => {},
    files: {
      mkdir: async (dir) => {
        dirs.add(dir);
      },
      isDirectory: async (dir) => dirs.has(dir),
      readJson: async (file) => files.get(file),
      writeJson: async (file, value) => {
        files.set(file, value);
      },
      writeSecret: async (file, text) => {
        secrets.set(file, text.reveal());
      },
      remove: async (dir) => {
        removed.push(dir);
        for (const file of [...secrets.keys()]) {
          if (file.startsWith(`${dir}/`)) {
            secrets.delete(file);
          }
        }
      },
    },
    git: async (args, options) => {
      git.push({ args, cwd: options.cwd, ...(options.env !== undefined && { env: options.env }) });
      const clone = args.indexOf("clone");
      if (clone !== -1) {
        dirs.add(path.join(args[clone + 2] as string, ".git"));
      }
      return { code: gitCode?.(args) ?? 0, output: "" };
    },
    supervise,
    spawn: (request) => {
      const child = new FakeClaude(request);
      children.push(child);
      board.events.push(`spawn ${request.cwd}`);
      return child;
    },
    now: () => 0,
    newId: () => `id-${++ids}`,
    refreshTimer: (ms, run) => {
      const entry = { ms, run };
      refreshes.push(entry);
      return {
        cancel: () => {
          const at = refreshes.indexOf(entry);
          if (at !== -1) {
            refreshes.splice(at, 1);
          }
        },
      };
    },
    setTimer: (_ms, run) => {
      timers.push(run);
      return {
        cancel: () => {
          const at = timers.indexOf(run);
          if (at !== -1) {
            timers.splice(at, 1);
          }
        },
      };
    },
  };
  const runner = new SandboxRunner(deps, {
    profile: "playground",
    bot: "mybot",
    workspace: WORKSPACE,
    claude: "claude",
    pluginDir: "/opt/teleclaude",
    credentialHelper: (bot) => `!teleclaude git-credential --bot=${bot}`,
    tokensRoot: TOKENS,
    clientEnv: {
      TELECLAUDE_SOCKET: "/run/teleclaude/playground.sock",
      TELECLAUDE_SANDBOX: "playground",
    },
    stopTimeoutMs: 10,
    signal: controller.signal,
    ...more,
  });
  const settle = async (rounds = 20): Promise<void> => {
    for (let round = 0; round < rounds; round++) {
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
  };
  /** Waits until `count` claude processes started. */
  const started = async (count: number): Promise<void> => {
    for (let round = 0; round < 500 && children.length < count; round++) {
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    expect(children.length).toBeGreaterThanOrEqual(count);
  };
  return {
    runner,
    children,
    git,
    dirs,
    logs,
    files,
    controller,
    settle,
    started,
    timers,
    secrets,
    removed,
    refreshes,
  };
}

describe("sandboxSessionName", () => {
  it("names a creator's session after the profile and the creator", () => {
    expect(sandboxSessionName("playground", { id: ALICE, name: "Alice Smith" })).toBe(
      "playground-alice-smith",
    );
    expect(sandboxSessionName("playground", { id: ALICE, name: "Алиса" })).toBe(
      `playground-${ALICE}`,
    );
    expect(sandboxSessionName("lobby", undefined)).toBe("lobby");
  });
});

describe("repoFolders", () => {
  it("clones each repository under its name, or owner-name when names clash", () => {
    expect([...repoFolders(["me/shared", "me/app", "you/app"])]).toEqual([
      ["me/shared", "shared"],
      ["me/app", "me-app"],
      ["you/app", "you-app"],
    ]);
  });
});

describe("sandboxClaudeArgs", () => {
  it("runs without prompts in a container, and in the harness's sandbox otherwise", () => {
    const inside = sandboxClaudeArgs(playground(), "/opt/teleclaude");
    expect(inside).toEqual([
      "--plugin-dir",
      "/opt/teleclaude",
      "--model",
      "claude-sonnet-4-5",
      "--permission-mode",
      "bypassPermissions",
      "--disallowedTools",
      "AskUserQuestion",
    ]);
    const outside = sandboxClaudeArgs(playground({ container: false }), "/opt/teleclaude");
    expect(outside).not.toContain("bypassPermissions");
    // Auto mode: what it still leaves to a person goes to the owner (the prompt tool).
    expect(outside[outside.indexOf("--permission-mode") + 1]).toBe("auto");
    const settings = outside[outside.indexOf("--settings") + 1] as string;
    expect(JSON.parse(settings)).toEqual({
      sandbox: { enabled: true, allowUnsandboxedCommands: false },
    });
  });

  it("closes every session's token folder to the sandbox's commands but its own", () => {
    const args = sandboxClaudeArgs(playground({ container: false }), "/opt/teleclaude", [], {
      root: TOKENS,
      own: `${TOKENS}/playground/2001`,
    });
    expect(JSON.parse(args[args.indexOf("--settings") + 1] as string)).toEqual({
      sandbox: {
        enabled: true,
        allowUnsandboxedCommands: false,
        filesystem: { denyRead: [TOKENS], allowRead: [`${TOKENS}/playground/2001`] },
      },
      permissions: { deny: [`Read(/${TOKENS}/**)`] },
    });
    // In a container the container is the boundary: no harness settings.
    expect(
      sandboxClaudeArgs(playground(), "/opt/teleclaude", [], { root: TOKENS, own: TOKENS }),
    ).not.toContain("--settings");
  });
});

describe("modelProblem", () => {
  it("holds a session to the profile's models, deny winning", () => {
    const profile = playground({
      models: { allow: ["claude-sonnet-*", "claude-haiku-*"], deny: ["claude-haiku-3*"] },
    });
    expect(modelProblem(profile, "claude-sonnet-4-5")).toBeUndefined();
    expect(modelProblem(profile, "claude-opus-4-1")).toMatch(/outside sandbox playground's models/);
    expect(modelProblem(profile, "claude-haiku-3-5")).toBeDefined();
    const { models: _none, ...open } = profile;
    expect(modelProblem(open, "claude-opus-4-1")).toBeUndefined();
  });
});

describe("worktreeLayout", () => {
  it("puts a creator's worktree beside the contents checkout, on a branch of their own", () => {
    expect(worktreeLayout("/srv/settings/.teleclaude/contents", undefined, ALICE)).toEqual({
      dir: `/srv/settings/.teleclaude/contents.wt/${ALICE}`,
      branch: `${ALICE}/main`,
    });
    expect(worktreeLayout("/srv/contents", "/srv/trees", undefined)).toEqual({
      dir: "/srv/trees/profile",
      branch: "profile/main",
    });
  });
});

describe("shellWord", () => {
  it("quotes for git's ! helpers", () => {
    expect(shellWord("/a b/it's")).toBe(`'/a b/it'\\''s'`);
  });
});

describe("SandboxRunner", () => {
  it("runs one session per creator, each named to the switchboard before it starts", async () => {
    const board = new FakeSwitchboard(playground());
    const { runner, children, controller, started } = harness(board);
    const done = runner.run();
    await started(2);
    expect(runner.sessions.sort()).toEqual([String(ALICE), String(BOB)]);
    const byCreator = new Map(children.map((child) => [child.request.cwd, child]));
    const alice = byCreator.get(path.join(slotFolder(WORKSPACE, ALICE), "work"));
    const bob = byCreator.get(path.join(slotFolder(WORKSPACE, BOB), "work"));
    expect(alice).toBeDefined();
    expect(bob).toBeDefined();
    // Its own session id, named with its creator before claude started.
    const aliceId = alice?.arg("--session-id") as string;
    expect(board.named().get(aliceId)).toBe(ALICE);
    expect(board.named().get(bob?.arg("--session-id") as string)).toBe(BOB);
    expect(board.events.indexOf(`session ${aliceId} ${ALICE}`)).toBeLessThan(
      board.events.indexOf(`spawn ${alice?.request.cwd}`),
    );
    // Its environment: the profile's socket, its own harness folder, the sandbox mark.
    expect(alice?.request.env).toMatchObject({
      TELECLAUDE_SOCKET: "/run/teleclaude/playground.sock",
      TELECLAUDE_SANDBOX: "playground",
      TELECLAUDE_BOT: "mybot",
      TELECLAUDE_NAME: "playground-alice",
      TELECLAUDE_RUNNER: "sandbox",
      CLAUDE_CONFIG_DIR: path.join(slotFolder(WORKSPACE, ALICE), "claude"),
    });
    expect(alice?.request.env.TELECLAUDE_CREATOR).toBeUndefined();
    expect(alice?.arg("--model")).toBe("claude-sonnet-4-5");
    expect(alice?.arg("--append-system-prompt")).toBe(SANDBOX_PROMPT);
    expect(alice?.request.argv).not.toContain("--permission-prompt-tool");
    // It attaches itself, through the plugin.
    expect(alice?.written[0]).toContain("/teleclaude connect mybot");
    controller.abort();
    expect(await done).toBe(0);
  });

  it("runs one session for a per-profile profile, the front desk's with its role", async () => {
    const board = new FakeSwitchboard(
      playground({ profile: "playground", per: "profile", frontDesk: true, creators: [] }),
    );
    const { runner, children, controller, started, settle } = harness(board);
    const done = runner.run();
    await started(1);
    await settle();
    expect(children).toHaveLength(1);
    const [only] = children;
    expect(only?.request.cwd).toBe(path.join(WORKSPACE, "profile", "work"));
    expect(board.named().get(only?.arg("--session-id") as string)).toBeUndefined();
    expect([...board.named().keys()]).toEqual([only?.arg("--session-id")]);
    expect(only?.request.env.TELECLAUDE_ROLES).toBe("mybot=front-desk");
    expect(only?.request.env.TELECLAUDE_NAME).toBe("playground");
    controller.abort();
    await done;
  });

  it("restarts a session that exits, resuming it, and resumes it in the next run", async () => {
    const board = new FakeSwitchboard(
      playground({ creators: [{ id: ALICE, name: "Alice", repos: [] }] }),
    );
    const files = new Map<string, unknown>();
    const first = harness(board, files);
    const done = first.runner.run();
    await first.started(1);
    const [claude] = first.children;
    const id = claude?.arg("--session-id") as string;
    claude?.emit({ type: "system", subtype: "init", session_id: id, model: "claude-sonnet-4-5" });
    await first.settle();
    expect(files.get(path.join(slotFolder(WORKSPACE, ALICE), "runner.json"))).toEqual({
      sessionId: id,
    });
    claude?.exit(1);
    await first.started(2);
    expect(first.children[1]?.arg("--resume")).toBe(id);
    expect(first.children[1]?.arg("--session-id")).toBeUndefined();
    first.controller.abort();
    await done;

    // The next run (a restarted container): the same session, named again before it resumes.
    const before = board.named().size;
    const second = harness(board, files);
    const again = second.runner.run();
    await second.started(1);
    expect(second.children[0]?.arg("--resume")).toBe(id);
    expect(board.named().get(id)).toBe(ALICE);
    expect(
      board.requests.filter((r) => r.type === "sandbox-runner" && r.action.kind === "session")
        .length,
    ).toBeGreaterThan(before);
    second.controller.abort();
    await again;
  });

  it("names a session again when claude started another one, and attaches it again", async () => {
    const board = new FakeSwitchboard(
      playground({ creators: [{ id: ALICE, name: "Alice", repos: [] }] }),
    );
    const { runner, children, controller, started, settle } = harness(board);
    const done = runner.run();
    await started(1);
    const [claude] = children;
    claude?.emit({
      type: "system",
      subtype: "init",
      session_id: "other",
      model: "claude-sonnet-4-5",
    });
    await settle();
    expect(board.named().get("other")).toBe(ALICE);
    expect(claude?.written.filter((line) => line.includes("/teleclaude connect"))).toHaveLength(2);
    controller.abort();
    await done;
  });

  it("names its sessions again after the link drops", async () => {
    const board = new FakeSwitchboard(
      playground({ creators: [{ id: ALICE, name: "Alice", repos: [] }] }),
    );
    const { runner, children, controller, started, settle } = harness(board);
    const done = runner.run();
    await started(1);
    const id = children[0]?.arg("--session-id") as string;
    const named = () =>
      board.requests.filter(
        (r) =>
          r.type === "sandbox-runner" && r.action.kind === "session" && r.action.session === id,
      ).length;
    expect(named()).toBe(1);
    board.connections[0]?.close();
    await settle(40);
    expect(board.connections.length).toBeGreaterThan(1);
    expect(named()).toBe(2);
    // The session itself runs on.
    expect(children).toHaveLength(1);
    controller.abort();
    await done;
  });

  it("stops a session whose model is outside the profile's, and doesn't start it again", async () => {
    const board = new FakeSwitchboard(
      playground({ creators: [{ id: ALICE, name: "Alice", repos: [] }] }),
    );
    const { runner, children, controller, started, settle, logs } = harness(board);
    const done = runner.run();
    await started(1);
    const [claude] = children;
    claude?.emit({
      type: "system",
      subtype: "init",
      session_id: claude?.arg("--session-id"),
      model: "claude-opus-4-1",
    });
    await settle(40);
    expect(claude?.inputEnded).toBe(true);
    expect(children).toHaveLength(1);
    expect(runner.sessions).toEqual([]);
    expect(logs.some((line) => line.includes("outside sandbox playground's models"))).toBe(true);
    controller.abort();
    await done;
  });

  it("runs on the profile's plan, its token in claude's environment only", async () => {
    const board = new FakeSwitchboard(
      playground({ plan: "main", creators: [{ id: ALICE, name: "Alice", repos: [] }] }),
    );
    const { runner, children, controller, started } = harness(board);
    const done = runner.run();
    await started(1);
    const [claude] = children;
    expect(claude?.request.secretEnv?.CLAUDE_CODE_OAUTH_TOKEN?.reveal()).toBe("sk-plan");
    expect(claude?.request.env.TELECLAUDE_PLAN).toBe("main");
    expect(JSON.stringify(claude?.request.argv)).not.toContain("sk-plan");
    expect(JSON.stringify(claude?.request.env)).not.toContain("sk-plan");
    controller.abort();
    await done;
  });

  it("clones the creator's repositories at the first start and fetches them later", async () => {
    const board = new FakeSwitchboard(
      playground({ creators: [{ id: BOB, name: "Bob", repos: ["me/bob"] }] }),
    );
    board.noToken.add("me/bob");
    const first = harness(board);
    const done = first.runner.run();
    await first.started(1);
    const work = path.join(slotFolder(WORKSPACE, BOB), "work");
    const clones = first.git.filter((call) => call.args.includes("clone"));
    expect(clones.map((call) => call.args.slice(-2))).toEqual([
      ["https://github.com/me/shared.git", path.join(work, "shared")],
      ["https://github.com/me/bob.git", path.join(work, "bob")],
    ]);
    // The token for one command, in its environment, never in its arguments.
    const shared = clones[0];
    expect(shared?.env?.TELECLAUDE_GIT_TOKEN).toBe("ghs_me/shared");
    expect(shared?.args.join(" ")).not.toContain("ghs_");
    // No token: cloned without one (a public repository), and logged.
    expect(clones[1]?.env?.TELECLAUDE_GIT_TOKEN).toBeUndefined();
    expect(first.logs.some((line) => line.includes("no token for me/bob"))).toBe(true);
    // The tokens asked for are the creator's.
    expect(board.events).toContain(`token ${BOB} me/shared`);
    // The session's token file: its own tokens, named in its environment, its folder alone
    // readable from its sandbox.
    const file = `${TOKENS}/playground/${BOB}/tokens.json`;
    expect(JSON.parse(first.secrets.get(file) ?? "{}")).toEqual({
      repos: {
        "me/shared": { token: "ghs_me/shared" },
        "me/bob": { error: "not installed there" },
      },
    });
    const [claude] = first.children;
    expect(claude?.request.env.TELECLAUDE_GIT_TOKENS).toBe(file);
    expect(JSON.stringify(claude?.request.env)).not.toContain("ghs_");
    expect(JSON.stringify(claude?.request.argv)).not.toContain("ghs_");
    // The session's git asks over the link, as the session.
    const helper = first.git.find(
      (call) => call.cwd === path.join(work, "shared") && call.args.includes("credential.helper"),
    );
    expect(helper).toBeDefined();
    expect(
      first.git.some(
        (call) =>
          call.args.join(" ") ===
          "config --add credential.helper !teleclaude git-credential --bot=mybot",
      ),
    ).toBe(true);
    first.controller.abort();
    await done;
    // Gone with the session.
    expect(first.removed).toEqual([`${TOKENS}/playground/${BOB}`]);
    expect(first.secrets.size).toBe(0);

    // The next start fetches what is there.
    board.noToken.clear();
    const second = harness(board);
    for (const dir of first.dirs) {
      await second.dirs.add(dir);
    }
    const again = second.runner.run();
    await second.started(1);
    expect(second.git.filter((call) => call.args.includes("clone"))).toEqual([]);
    expect(
      second.git.filter((call) => call.args.includes("fetch")).map((call) => call.cwd),
    ).toEqual([path.join(work, "shared"), path.join(work, "bob")]);
    second.controller.abort();
    await again;
  });

  it("starts a session for a creator the profile gains, and stops one it loses", async () => {
    const board = new FakeSwitchboard(
      playground({ creators: [{ id: ALICE, name: "Alice", repos: [] }] }),
    );
    const { runner, children, controller, started, settle } = harness(board);
    const done = runner.run();
    await started(1);
    board.profile = playground({ creators: [{ id: BOB, name: "Bob", repos: [] }] });
    board.connections[0]?.close();
    await started(2);
    await settle(40);
    expect(children[0]?.inputEnded).toBe(true);
    expect(runner.sessions).toEqual([String(BOB)]);
    controller.abort();
    await done;
  });

  it("refuses a profile of another bot than the config's", async () => {
    const board = new FakeSwitchboard(playground({ bot: "otherbot" }));
    const { runner, children, logs } = harness(board);
    expect(await runner.run()).toBe(1);
    expect(children).toEqual([]);
    expect(logs.some((line) => line.includes("otherbot's, not mybot's"))).toBe(true);
  });
  it("claims one creator alone with --creator, and runs only their session", async () => {
    const board = new FakeSwitchboard(playground());
    const { runner, children, controller, started, settle } = harness(board, undefined, {
      creator: BOB,
    });
    const done = runner.run();
    await started(1);
    await settle();
    expect(board.events[0]).toBe(`claim ${BOB}`);
    expect(children).toHaveLength(1);
    expect(runner.sessions).toEqual([String(BOB)]);
    controller.abort();
    await done;
  });

  it("asks on stdio outside a container and puts each prompt to the owner over the link", async () => {
    const board = new FakeSwitchboard(
      playground({ container: false, creators: [{ id: ALICE, name: "Alice", repos: [] }] }),
    );
    board.permissionStates.push("pending", "allowed", "denied");
    const { runner, children, controller, started, settle } = harness(board);
    const done = runner.run();
    await started(1);
    const child = children[0] as FakeClaude;
    expect(child.arg("--permission-prompt-tool")).toBe("stdio");
    expect(child.arg("--permission-mode")).toBe("auto");
    const id = child.arg("--session-id") as string;
    const ask = (requestId: string, input: Record<string, unknown>): void =>
      child.emit({
        type: "control_request",
        request_id: requestId,
        request: { subtype: "can_use_tool", tool_name: "Bash", input },
      });
    const answers = (): unknown[] =>
      child.written
        .map((line) => JSON.parse(line) as { type: string; response?: unknown })
        .filter((record) => record.type === "control_response")
        .map((record) => record.response);
    ask("r1", { command: "git push" });
    await settle(40);
    expect(board.permissions[0]).toEqual({ kind: "ask", tool: "Bash", preview: "git push" });
    const asks = board.requests.filter(
      (r) => r.type === "sandbox-runner" && r.action.kind === "permission",
    );
    expect(
      asks.every(
        (r) => r.type === "sandbox-runner" && "session" in r.action && r.action.session === id,
      ),
    ).toBe(true);
    expect(answers()).toEqual([
      {
        subtype: "success",
        request_id: "r1",
        response: { behavior: "allow", updatedInput: { command: "git push" } },
      },
    ]);
    ask("r2", { command: "rm -r build" });
    await settle(40);
    expect(answers()[1]).toEqual({
      subtype: "success",
      request_id: "r2",
      response: { behavior: "deny", message: "The owner denied this in Telegram." },
    });
    // A request claude cancels is closed at the switchboard, and not answered.
    ask("r3", { command: "make" });
    await settle(10);
    child.emit({ type: "control_cancel_request", request_id: "r3" });
    await settle(40);
    expect(board.permissions.at(-1)).toEqual({ kind: "close", requestId: 7, reason: "cancelled" });
    expect(answers()).toHaveLength(2);
    controller.abort();
    await done;
  });

  it("asks nothing on stdio in a container", async () => {
    const board = new FakeSwitchboard(
      playground({ creators: [{ id: ALICE, name: "Alice", repos: [] }] }),
    );
    const { runner, children, controller, started } = harness(board);
    const done = runner.run();
    await started(1);
    expect(children[0]?.request.argv).not.toContain("--permission-prompt-tool");
    expect(children[0]?.arg("--permission-mode")).toBe("bypassPermissions");
    controller.abort();
    await done;
  });

  it("reports its sessions' model, restarts and turns; and a refused model", async () => {
    const board = new FakeSwitchboard(
      playground({ creators: [{ id: ALICE, name: "Alice", repos: [] }] }),
    );
    const { runner, children, controller, started, settle } = harness(board);
    const done = runner.run();
    await started(1);
    const id = children[0]?.arg("--session-id") as string;
    children[0]?.emit({
      type: "system",
      subtype: "init",
      session_id: id,
      model: "claude-sonnet-4-5",
    });
    children[0]?.emit({ type: "result", subtype: "success", session_id: id });
    await settle();
    children[0]?.exit(1);
    await started(2);
    children[1]?.emit({
      type: "system",
      subtype: "init",
      session_id: id,
      model: "claude-opus-4-1",
    });
    await settle(40);
    const reports = board.requests
      .filter((r) => r.type === "sandbox-runner")
      .map((r) => (r as { action: { kind: string } }).action)
      .filter((action) => action.kind === "report" || action.kind === "model-refused");
    expect(reports).toEqual([
      { kind: "report", session: id, model: "claude-sonnet-4-5", restarts: 0 },
      { kind: "report", session: id, turn: true },
      { kind: "model-refused", session: id, model: "claude-opus-4-1" },
    ]);
    controller.abort();
    await done;
  });

  it("traces a session's start, its git and requests inside it, and its turns", async () => {
    const board = new FakeSwitchboard(
      playground({ creators: [{ id: ALICE, name: "Alice", repos: [] }] }),
    );
    const spans: SpanRecord[] = [];
    const tracer = new Tracer({ enabled: true, sink: (span) => spans.push(span) });
    const { runner, children, controller, started, settle } = harness(board, new Map(), {
      tracer,
    });
    const done = runner.run();
    await started(1);
    const id = children[0]?.arg("--session-id") as string;
    children[0]?.emit({
      type: "system",
      subtype: "init",
      session_id: id,
      model: "claude-sonnet-4-5",
    });
    children[0]?.emit({ type: "result", subtype: "success", session_id: id });
    await settle();
    controller.abort();
    await done;
    const start = spans.find((span) => span.name === "session start");
    expect(start).toMatchObject({
      kind: "internal",
      attributes: {
        "teleclaude.sandbox.profile": "playground",
        "teleclaude.sandbox.per": "creator",
        "teleclaude.outcome": "started",
      },
    });
    expect(start?.parentSpanId).toBeUndefined();
    // Its clone, its token and its naming are its start's.
    const clone = spans.find((span) => span.name === "git clone");
    expect(clone).toMatchObject({
      kind: "client",
      parentSpanId: start?.spanId,
      attributes: { "teleclaude.git.command": "clone", "process.exit.code": 0 },
    });
    const contextOf = (span: SpanRecord) => `00-${span.traceId}-${span.spanId}-01`;
    const named = board.requests.find(
      (body) => body.type === "sandbox-runner" && body.action.kind === "session",
    );
    expect(spans.find((span) => contextOf(span) === named?.traceparent)).toMatchObject({
      name: "ipc sandbox-runner",
      kind: "client",
      traceId: start?.traceId,
      parentSpanId: start?.spanId,
    });
    // Its turns: spans of their own, the profile's name on them without include-user-ids.
    expect(spans.find((span) => span.name.startsWith("invoke_agent"))).toMatchObject({
      name: "invoke_agent sandbox playground",
      kind: "client",
      attributes: {
        "gen_ai.operation.name": "invoke_agent",
        "gen_ai.agent.name": "sandbox playground",
        "gen_ai.request.model": "claude-sonnet-4-5",
        "teleclaude.harness": "claude",
        "teleclaude.outcome": "ok",
      },
    });
    // Its turn's report isn't its start's.
    const report = board.requests.find(
      (body) => body.type === "sandbox-runner" && body.action.kind === "report",
    );
    const reporting = spans.find((span) => contextOf(span) === report?.traceparent);
    expect(reporting).toBeDefined();
    expect(reporting?.parentSpanId).not.toBe(start?.spanId);
    // Alice's id as a whole number only: random trace and span ids and timestamps may hold "2001".
    expect(JSON.stringify(spans)).not.toMatch(/alice|\b2001\b|ghs_/i);
  });

  it("names the creator on its spans with include-user-ids", async () => {
    const board = new FakeSwitchboard(
      playground({ creators: [{ id: ALICE, name: "Alice", repos: [] }] }),
    );
    const spans: SpanRecord[] = [];
    const tracer = new Tracer({ enabled: true, sink: (span) => spans.push(span) });
    const { runner, controller, started } = harness(board, new Map(), {
      tracer,
      traceCreators: true,
    });
    const done = runner.run();
    await started(1);
    controller.abort();
    await done;
    expect(spans.find((span) => span.name === "session start")).toMatchObject({
      attributes: {
        "teleclaude.session": "playground-alice",
        "teleclaude.sandbox.creator": ALICE,
      },
    });
  });

  it("posts a session's brief over the link after work, never as the session's answer", async () => {
    const board = new FakeSwitchboard(
      playground({ creators: [{ id: ALICE, name: "Alice", repos: [], brief: true }] }),
    );
    const { runner, children, controller, started, settle, timers, files } = harness(board);
    const done = runner.run();
    await started(1);
    const claude = children[0] as FakeClaude;
    const id = claude.arg("--session-id") as string;
    // The connect is the runner's own turn: nothing to brief.
    claude.emit({ type: "system", subtype: "init", session_id: id, model: "claude-sonnet-4-5" });
    claude.emit({ type: "result", subtype: "success", session_id: id });
    await settle();
    expect(timers).toHaveLength(0);
    // A turn of the session's (a creator's message through the plugin), and a flag.
    claude.emit({ type: "assistant", message: { content: [{ type: "text", text: "done" }] } });
    claude.emit({ type: "result", subtype: "success", session_id: id });
    claude.emit({ type: "system", subtype: "post_turn_summary", needs_action: "pick a colour" });
    await settle();
    expect(timers).toHaveLength(1);
    timers.shift()?.();
    expect(claude.written.at(-1)).toBe(
      JSON.stringify({ type: "user", message: { role: "user", content: "/recap" } }),
    );
    claude.emit({ type: "assistant", message: { content: [{ type: "text", text: "recap" }] } });
    claude.emit({ type: "result", subtype: "success", result: "Building a game; next: levels." });
    await settle();
    expect(board.briefs.map(({ as, text }) => ({ as, text }))).toEqual([
      { as: "flag", text: "pick a colour" },
      { as: "brief", text: "Building a game; next: levels." },
    ]);
    // The recap's turn is no turn of the session's for the owner's health view.
    const turns = board.requests.filter(
      (r) => r.type === "sandbox-runner" && r.action.kind === "report" && r.action.turn === true,
    );
    expect(turns).toHaveLength(2);
    // Its turn is kept for the digest, with Claude Code's note on it.
    expect(files.get(path.join(WORKSPACE, String(ALICE), "briefs.json"))).toEqual({
      turns: 0,
      digest: { turns: [{ at: 0 }], dropped: 0 },
    });

    // The owner turns them off: the next turn makes none.
    board.connections.at(-1)?.push({ type: "sandbox-control", creator: ALICE, brief: false });
    claude.emit({ type: "assistant", message: { content: [{ type: "text", text: "more" }] } });
    claude.emit({ type: "result", subtype: "success", session_id: id });
    claude.emit({ type: "system", subtype: "post_turn_summary", recent_action: "Added levels" });
    await settle();
    expect(timers).toHaveLength(0);

    // The owner's /digest: the session is idle, so its recap goes now, and the digest follows.
    board.connections.at(-1)?.push({ type: "sandbox-control", creator: ALICE, digest: "demand" });
    await settle();
    expect(claude.written.at(-1)).toBe(
      JSON.stringify({ type: "user", message: { role: "user", content: "/recap" } }),
    );
    claude.emit({ type: "result", subtype: "success", result: "A maze game with levels." });
    await settle();
    const digest = board.briefs.at(-1);
    expect(digest?.as).toBe("digest");
    expect(digest?.text).toBe(
      [
        "2 turns since 1970-01-01 00:00 UTC.",
        "A maze game with levels.",
        "• 1970-01-01 00:00",
        "• 1970-01-01 00:00: Added levels",
      ].join("\n"),
    );
    controller.abort();
    await done;
  });

  it("works in a worktree of the shared contents checkout, its git set up through its environment", async () => {
    const board = new FakeSwitchboard(
      playground({ repos: [], creators: [{ id: BOB, name: "Bob", repos: ["me/bob"] }] }),
    );
    const contents = "/srv/settings/.teleclaude/contents";
    const { runner, children, controller, started, git } = harness(board, undefined, {
      contents: { checkout: contents },
      // No branch of Bob's yet.
      gitCode: (args) => (args[0] === "rev-parse" ? 1 : 0),
    });
    const done = runner.run();
    await started(1);
    const tree = `/srv/settings/.teleclaude/contents.wt/${BOB}`;
    expect(git.find((call) => call.args[0] === "worktree")).toEqual({
      args: ["worktree", "add", "-b", `${BOB}/main`, tree],
      cwd: contents,
    });
    const [claude] = children;
    expect(claude?.request.cwd).toBe(tree);
    // Its repositories beside the worktree, added to the session.
    const repos = path.join(slotFolder(WORKSPACE, BOB), "repos");
    expect(claude?.arg("--add-dir")).toBe(repos);
    expect(git.find((call) => call.args.includes("clone"))?.args.at(-1)).toBe(
      path.join(repos, "bob"),
    );
    // Nothing written into the worktree's shared configuration; git is set up per session.
    expect(git.some((call) => call.cwd === tree)).toBe(false);
    const env = claude?.request.env ?? {};
    expect(env.GIT_AUTHOR_NAME).toBe("Bob");
    expect(env.GIT_COMMITTER_EMAIL).toBe(`playground-${BOB}@sandbox.invalid`);
    expect(env.GIT_CONFIG_COUNT).toBe("3");
    expect(env.GIT_CONFIG_VALUE_1).toBe("!teleclaude git-credential --bot=mybot");
    controller.abort();
    await done;
  });

  it("keeps a worktree that is there, and takes a branch that is", async () => {
    const board = new FakeSwitchboard(
      playground({ repos: [], creators: [{ id: ALICE, name: "Alice", repos: [] }] }),
    );
    const first = harness(board, undefined, {
      contents: { checkout: "/c/contents", worktrees: "/c/trees" },
    });
    const done = first.runner.run();
    await first.started(1);
    expect(first.git.find((call) => call.args[0] === "worktree")?.args).toEqual([
      "worktree",
      "add",
      `/c/trees/${ALICE}`,
      `${ALICE}/main`,
    ]);
    first.controller.abort();
    await done;
    const second = harness(board, undefined, {
      contents: { checkout: "/c/contents", worktrees: "/c/trees" },
    });
    second.dirs.add(`/c/trees/${ALICE}`);
    const again = second.runner.run();
    await second.started(1);
    expect(second.git.filter((call) => call.args[0] === "worktree")).toEqual([]);
    expect(second.children[0]?.request.cwd).toBe(`/c/trees/${ALICE}`);
    second.controller.abort();
    await again;
  });
});
