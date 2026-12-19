import { describe, expect, it } from "vitest";
import { Secret } from "../shared/config.js";
import {
  type ClaudeProcess,
  claudeArgs,
  FIRST_BACKOFF_MS,
  HEALTHY_RUN_MS,
  KILL_GRACE_MS,
  MAX_BACKOFF_MS,
  MAX_FAILED_RESUMES,
  nextBackoff,
  parseOutputLine,
  Relaunch,
  type RunnerState,
  rolesEnv,
  type SpawnRequest,
  StopSwitch,
  type SupervisorDeps,
  supervise,
  userMessage,
} from "./supervisor.js";

/** A fake claude: lines are pushed by the test, and it exits when told to. */
class FakeClaude implements ClaudeProcess {
  written: string[] = [];
  inputEnded = false;
  killed: string[] = [];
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
  }
  kill(signal: "SIGTERM" | "SIGKILL"): void {
    this.killed.push(signal);
  }
  emit(value: unknown): void {
    this.#queue.push(typeof value === "string" ? value : JSON.stringify(value));
    this.#wake?.();
  }
  exit(code: number | null): void {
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
}

/** Deps with a manual clock: sleeps wait until the test advances time. */
function harness(initial: RunnerState = {}) {
  let now = 0;
  let state: RunnerState = { ...initial };
  const children: FakeClaude[] = [];
  const sleeps: { until: number; ms: number; resolve: () => void }[] = [];
  const logs: string[] = [];
  const debugs: string[] = [];
  let spawned: (() => void) | undefined;
  const deps: SupervisorDeps = {
    spawn: (request) => {
      const child = new FakeClaude(request);
      children.push(child);
      spawned?.();
      return child;
    },
    readState: async () => ({ ...state }),
    writeState: async (next) => {
      state = { ...next };
    },
    now: () => now,
    sleep: (ms, signal) =>
      new Promise<void>((resolve) => {
        const entry = { until: now + ms, ms, resolve };
        sleeps.push(entry);
        signal.addEventListener("abort", () => resolve(), { once: true });
      }),
    log: (line) => logs.push(line),
    debug: (line) => debugs.push(line),
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  return {
    deps,
    children,
    sleeps,
    logs,
    debugs,
    state: () => state,
    settle,
    /** Moves the clock on, waking the sleeps that are due. */
    async advance(ms: number) {
      now += ms;
      for (const sleep of sleeps.splice(0)) {
        if (sleep.until <= now) {
          sleep.resolve();
        } else {
          sleeps.push(sleep);
        }
      }
      await settle();
    },
    /** Waits for the next claude to start. */
    nextChild(): Promise<FakeClaude> {
      return this.childAt(children.length);
    },
    /** Waits for the claude started `index`th (from 0). */
    childAt(index: number): Promise<FakeClaude> {
      return new Promise((resolve) => {
        const check = () => {
          const child = children[index];
          if (child !== undefined) {
            spawned = undefined;
            resolve(child);
          } else {
            spawned = check;
          }
        };
        check();
      });
    },
  };
}

const base = { claude: "/bin/claude", cwd: "/proj" };

describe("claudeArgs", () => {
  it("runs claude headless with JSON in and out, the teleclaude tools allowed", () => {
    const controller = new AbortController();
    expect(
      claudeArgs(
        {
          ...base,
          extraArgs: ["--permission-mode", "auto", "--model", "x"],
          partialMessages: true,
          promptOnStdio: true,
          signal: controller.signal,
        },
        "abc",
      ),
    ).toEqual([
      "/bin/claude",
      "-p",
      "--input-format",
      "stream-json",
      "--output-format",
      "stream-json",
      "--allowedTools",
      "mcp__teleclaude__*",
      "--verbose",
      "--replay-user-messages",
      "--include-partial-messages",
      "--permission-prompt-tool",
      "stdio",
      "--resume",
      "abc",
      "--permission-mode",
      "auto",
      "--model",
      "x",
    ]);
  });

  it("puts the runner config's arguments ahead of a flag of its own, before the ones after --", () => {
    const controller = new AbortController();
    const args = claudeArgs(
      {
        ...base,
        configArgs: ["--disallowedTools", "Bash", "WebFetch", "--model", "opus"],
        extraArgs: ["--effort", "low"],
        signal: controller.signal,
      },
      undefined,
    );
    const at = args.indexOf("--disallowedTools");
    expect(args.slice(at, at + 6)).toEqual([
      "--disallowedTools",
      "Bash",
      "WebFetch",
      "--model",
      "opus",
      "--verbose",
    ]);
    expect(args.slice(-2)).toEqual(["--effort", "low"]);
  });
});

describe("parseOutputLine", () => {
  it("reads the type, subtype and session id, and keeps the record for the conversion", () => {
    const init = { type: "system", subtype: "init", session_id: "s1", cwd: "/x" };
    expect(parseOutputLine(JSON.stringify(init))).toEqual({
      type: "system",
      subtype: "init",
      sessionId: "s1",
      record: init,
    });
    const assistant = { type: "assistant", message: { content: "hi" } };
    expect(parseOutputLine(JSON.stringify(assistant))).toEqual({
      type: "assistant",
      record: assistant,
    });
    expect(parseOutputLine("not json")).toEqual({ type: "unparsed" });
    expect(parseOutputLine("  ")).toBeUndefined();
  });
});

describe("rolesEnv", () => {
  it("writes each bot's roles, leaving out bots without any", () => {
    expect(
      rolesEnv(
        new Map([
          ["a", ["x", "y"]],
          ["b", []],
          ["c", ["z"]],
        ]),
      ),
    ).toBe("a=x,y;c=z");
    expect(rolesEnv(new Map([["a", []]]))).toBeUndefined();
  });
});

describe("nextBackoff", () => {
  it("starts at 5 s, doubles to 5 min, and starts over after a healthy run", () => {
    expect(nextBackoff(undefined, 0)).toBe(FIRST_BACKOFF_MS);
    expect(nextBackoff(FIRST_BACKOFF_MS, 1000)).toBe(2 * FIRST_BACKOFF_MS);
    expect(nextBackoff(MAX_BACKOFF_MS, 1000)).toBe(MAX_BACKOFF_MS);
    expect(nextBackoff(4 * 60_000, 1000)).toBe(MAX_BACKOFF_MS);
    expect(nextBackoff(MAX_BACKOFF_MS, HEALTHY_RUN_MS)).toBe(FIRST_BACKOFF_MS);
  });
});

describe("supervise", () => {
  it("attaches a fresh session, keeps its id and resumes it after an exit", async () => {
    const h = harness();
    const controller = new AbortController();
    const done = supervise(
      {
        ...base,
        bot: "my_bot",
        name: "api",
        others: ["side_bot", "plain_bot"],
        roles: new Map([
          ["my_bot", ["front-desk", "designer"]],
          ["side_bot", ["reviewer"]],
          ["plain_bot", []],
        ]),
        shell: "/bin/bash",
        signal: controller.signal,
      },
      h.deps,
    );

    const first = await h.nextChild();
    expect(first.request.env).toEqual({
      TELECLAUDE_BOT: "my_bot",
      TELECLAUDE_NAME: "api",
      TELECLAUDE_ROLES: "my_bot=front-desk,designer;side_bot=reviewer",
      SHELL: "/bin/bash",
      TELECLAUDE_RUNNER: "1",
    });
    expect(first.request.cwd).toBe("/proj");
    expect(first.request.argv).not.toContain("--resume");
    const connects = [
      userMessage("/teleclaude connect my_bot"),
      userMessage("/teleclaude connect side_bot"),
      userMessage("/teleclaude connect plain_bot"),
    ];
    expect(first.written).toEqual(connects);

    first.emit({ type: "system", subtype: "init", session_id: "sess-1" });
    first.emit({ type: "assistant", message: { content: "secret text" } });
    await h.settle();
    expect(h.state()).toEqual({ sessionId: "sess-1" });
    expect(h.debugs.join("\n")).not.toContain("secret");

    await h.advance(HEALTHY_RUN_MS + 1);
    first.exit(1);
    await h.settle();
    expect(h.sleeps.map((sleep) => sleep.ms)).toEqual([FIRST_BACKOFF_MS]);

    const secondStarted = h.nextChild();
    await h.advance(FIRST_BACKOFF_MS);
    const second = await secondStarted;
    expect(second.request.argv.slice(-2)).toEqual(["--resume", "sess-1"]);
    // A resumed session prints nothing until its first input: it connects too (#216).
    expect(second.written).toEqual(connects);

    controller.abort();
    expect(second.inputEnded).toBe(true);
    second.exit(0);
    await done;
    expect(h.children).toHaveLength(2);
  });

  it("connects to the project's bot when none is named", async () => {
    const h = harness();
    const controller = new AbortController();
    const done = supervise({ ...base, signal: controller.signal }, h.deps);
    const child = await h.nextChild();
    expect(child.written).toEqual([userMessage("/teleclaude connect")]);
    expect(child.request.env).toEqual({ TELECLAUDE_RUNNER: "1" });
    // A spawn's id the runner itself inherited never reaches its session: removed.
    expect(Object.hasOwn(child.request.env, "TELECLAUDE_SPAWN")).toBe(true);
    expect(child.request.env.TELECLAUDE_SPAWN).toBeUndefined();
    controller.abort();
    child.exit(0);
    await done;
  });

  it("adds the options' environment, where undefined takes a variable away", async () => {
    const h = harness();
    const controller = new AbortController();
    const done = supervise(
      {
        ...base,
        env: { ANTHROPIC_BASE_URL: "http://127.0.0.1:8317", ANTHROPIC_API_KEY: undefined },
        signal: controller.signal,
      },
      h.deps,
    );
    const child = await h.nextChild();
    expect(child.request.env).toEqual({
      ANTHROPIC_BASE_URL: "http://127.0.0.1:8317",
      ANTHROPIC_API_KEY: undefined,
      TELECLAUDE_RUNNER: "1",
    });
    expect("ANTHROPIC_API_KEY" in child.request.env).toBe(true);
    controller.abort();
    child.exit(0);
    await done;
  });

  it("doubles the back-off while claude keeps failing fast", async () => {
    const h = harness();
    const controller = new AbortController();
    const done = supervise({ ...base, signal: controller.signal }, h.deps);
    const waits: number[] = [];
    for (let run = 0; run < 4; run++) {
      const child = await h.childAt(run);
      child.exit(1);
      await h.settle();
      const wait = h.sleeps.at(-1)?.ms ?? 0;
      waits.push(wait);
      await h.advance(wait);
    }
    controller.abort();
    (await h.childAt(4)).exit(0);
    await done;
    expect(waits).toEqual([5_000, 10_000, 20_000, 40_000]);
  });

  it("drops a stored session that keeps failing to resume, and starts a new one", async () => {
    const h = harness({ sessionId: "gone" });
    const controller = new AbortController();
    const done = supervise({ ...base, bot: "b", signal: controller.signal }, h.deps);
    for (let attempt = 0; attempt < MAX_FAILED_RESUMES; attempt++) {
      const child = await h.childAt(attempt);
      expect(child.request.argv.slice(-2)).toEqual(["--resume", "gone"]);
      child.exit(1);
      await h.settle();
      await h.advance(h.sleeps.at(-1)?.ms ?? 0);
    }
    const fresh = await h.childAt(MAX_FAILED_RESUMES);
    expect(fresh.request.argv).not.toContain("--resume");
    expect(fresh.written).toEqual([userMessage("/teleclaude connect b")]);
    expect(h.logs.some((line) => line.includes("did not resume"))).toBe(true);
    controller.abort();
    fresh.exit(0);
    await done;
  });

  it("on stop, lets the turn finish, then ends claude after the timeout", async () => {
    const h = harness({ sessionId: "s" });
    const controller = new AbortController();
    const done = supervise({ ...base, stopTimeoutMs: 30_000, signal: controller.signal }, h.deps);
    const child = await h.nextChild();
    controller.abort();
    await h.settle();
    expect(child.inputEnded).toBe(true);
    expect(child.killed).toEqual([]);
    await h.advance(30_000);
    expect(child.killed).toEqual(["SIGTERM"]);
    await h.advance(KILL_GRACE_MS);
    expect(child.killed).toEqual(["SIGTERM", "SIGKILL"]);
    child.exit(null);
    await done;
    expect(h.children).toHaveLength(1);
  });

  it("does not end claude when it finishes within the stop timeout", async () => {
    const h = harness({ sessionId: "s" });
    const controller = new AbortController();
    const done = supervise({ ...base, signal: controller.signal }, h.deps);
    const child = await h.nextChild();
    controller.abort();
    await h.settle();
    child.exit(0);
    await done;
    await h.advance(10 * 60_000);
    expect(child.killed).toEqual([]);
  });

  it("hands each process's stdin and output to the conversion hooks", async () => {
    const h = harness();
    const seen: string[] = [];
    const writers: ((line: string) => void)[] = [];
    h.deps.hooks = {
      started: (write, info) => {
        writers.push(write);
        seen.push(`started connecting=${info.connecting}`);
      },
      output: (record) => seen.push(`output ${String(record.type)}`),
      session: (id) => seen.push(`session ${id}`),
      exited: () => seen.push("exited"),
      stopping: () => seen.push("stopping"),
    };
    const controller = new AbortController();
    const done = supervise(
      { ...base, appendSystemPrompt: "be brief", signal: controller.signal },
      h.deps,
    );
    const child = await h.nextChild();
    expect(child.request.argv).toEqual(
      expect.arrayContaining(["--append-system-prompt", "be brief"]),
    );
    writers[0]?.("hello");
    expect(child.written.at(-1)).toBe("hello");
    child.emit({ type: "system", subtype: "init", session_id: "s1" });
    child.emit({ type: "result", subtype: "success" });
    await h.settle();
    controller.abort();
    child.exit(0);
    await done;
    expect(seen).toEqual([
      "started connecting=true",
      "session s1",
      "output system",
      "output result",
      // Before claude's stdin closes: nothing more may go in.
      "stopping",
      "exited",
    ]);
  });

  it("links a resumed session at once with its stored id, and again if claude starts afresh", async () => {
    const h = harness({ sessionId: "stored" });
    const seen: string[] = [];
    h.deps.hooks = {
      started: (_write, info) => seen.push(`started connecting=${info.connecting}`),
      session: (id) => seen.push(`session ${id}`),
    };
    const controller = new AbortController();
    const done = supervise({ ...base, bot: "b", signal: controller.signal }, h.deps);
    const child = await h.nextChild();
    expect(child.request.argv.slice(-2)).toEqual(["--resume", "stored"]);
    expect(child.written).toEqual([userMessage("/teleclaude connect b")]);
    // Before any output: linked with the stored id (#216).
    expect(seen).toEqual(["started connecting=true", "session stored"]);
    child.emit({ type: "system", subtype: "init", session_id: "fresh" });
    await h.settle();
    expect(seen.at(-1)).toBe("session fresh");
    expect(h.state()).toEqual({ sessionId: "fresh" });
    controller.abort();
    child.exit(0);
    await done;
  });

  it("asks for the launch's credentials at each start and hands them over as secrets", async () => {
    const h = harness({ sessionId: "s" });
    const controller = new AbortController();
    let asked = 0;
    const done = supervise(
      {
        ...base,
        env: { KEEP: "1" },
        launch: async () => {
          asked += 1;
          return {
            credentials: {
              plan: "sfp",
              secretEnv: { CLAUDE_CODE_OAUTH_TOKEN: new Secret(`fake-token-${asked}`) },
            },
          };
        },
        signal: controller.signal,
      },
      h.deps,
    );
    const first = await h.nextChild();
    expect(first.request.secretEnv?.CLAUDE_CODE_OAUTH_TOKEN?.reveal()).toBe("fake-token-1");
    // Never among the plain variables, nor in what is logged.
    expect(JSON.stringify(first.request)).not.toContain("fake-token");
    expect(first.request.env.KEEP).toBe("1");
    // The plan's name goes in claude's environment, so its bridge doesn't poll /usage.
    expect(first.request.env.TELECLAUDE_PLAN).toBe("sfp");
    first.exit(1);
    await h.settle();
    await h.advance(h.sleeps.at(-1)?.ms ?? 0);
    const second = await h.childAt(1);
    // A new launch takes the plan's token as it is now.
    expect(second.request.secretEnv?.CLAUDE_CODE_OAUTH_TOKEN?.reveal()).toBe("fake-token-2");
    expect([...h.logs, ...h.debugs].join("\n")).not.toContain("fake-token");
    controller.abort();
    second.exit(0);
    await done;
  });

  it("starts no claude without its credentials, and keeps the stored session meanwhile", async () => {
    const h = harness({ sessionId: "kept" });
    const controller = new AbortController();
    let failures = MAX_FAILED_RESUMES + 1;
    const done = supervise(
      {
        ...base,
        launch: async () => {
          if (failures > 0) {
            failures -= 1;
            throw new Error("no credentials: there is no plan sfp");
          }
          return {
            credentials: {
              plan: "sfp",
              secretEnv: { CLAUDE_CODE_OAUTH_TOKEN: new Secret("fake-token") },
            },
          };
        },
        signal: controller.signal,
      },
      h.deps,
    );
    for (let attempt = 0; attempt <= MAX_FAILED_RESUMES; attempt++) {
      await h.settle();
      expect(h.children).toHaveLength(0);
      await h.advance(h.sleeps.at(-1)?.ms ?? 0);
    }
    const child = await h.childAt(0);
    expect(child.request.argv.slice(-2)).toEqual(["--resume", "kept"]);
    expect(h.logs.some((line) => line.includes("no credentials: there is no plan sfp"))).toBe(true);
    expect(h.logs.some((line) => line.includes("did not resume"))).toBe(false);
    controller.abort();
    child.exit(0);
    await done;
  });
});

describe("relaunching", () => {
  it("starts claude again at once, resumed on the plan chosen by then", async () => {
    const h = harness({ sessionId: "s" });
    const controller = new AbortController();
    const relaunch = new Relaunch();
    let plan = "sfp";
    const plans: (string | undefined)[] = [];
    h.deps.hooks = { started: (_write, info) => plans.push(info.plan) };
    const done = supervise(
      {
        ...base,
        launch: async () => ({
          credentials: {
            plan,
            secretEnv: { CLAUDE_CODE_OAUTH_TOKEN: new Secret(`fake-${plan}`) },
          },
        }),
        relaunch,
        signal: controller.signal,
      },
      h.deps,
    );
    const first = await h.childAt(0);
    first.emit({ type: "system", subtype: "init", session_id: "s" });
    await h.settle();
    plan = "max2";
    relaunch.request();
    // Its input ends: it finishes what it does and exits.
    expect(first.inputEnded).toBe(true);
    first.exit(0);
    const second = await h.childAt(1);
    // No back-off, the same session, the other plan's token.
    expect(h.logs.some((line) => line.includes("starting it again in"))).toBe(false);
    expect(second.request.argv.slice(-2)).toEqual(["--resume", "s"]);
    expect(second.request.secretEnv?.CLAUDE_CODE_OAUTH_TOKEN?.reveal()).toBe("fake-max2");
    expect(second.request.env.TELECLAUDE_PLAN).toBe("max2");
    expect(plans).toEqual(["sfp", "max2"]);
    controller.abort();
    second.exit(0);
    await done;
  });

  it("cuts a back-off short, and leaves a stop a stop", async () => {
    const h = harness({ sessionId: "s" });
    const controller = new AbortController();
    const relaunch = new Relaunch();
    let fail = true;
    const done = supervise(
      {
        ...base,
        launch: async () => {
          if (fail) {
            throw new Error("plan sfp has no token");
          }
          return {
            credentials: {
              plan: "max2",
              secretEnv: { CLAUDE_CODE_OAUTH_TOKEN: new Secret("fake") },
            },
          };
        },
        relaunch,
        signal: controller.signal,
      },
      h.deps,
    );
    await h.settle();
    expect(h.children).toHaveLength(0);
    fail = false;
    relaunch.request();
    const child = await h.childAt(0);
    expect(child.request.env.TELECLAUDE_PLAN).toBe("max2");
    controller.abort();
    relaunch.request();
    child.exit(0);
    await done;
    expect(h.children).toHaveLength(1);
  });
  it("takes each launch's arguments and environment, and keeps the options' where it gives none", async () => {
    const h = harness({ sessionId: "s" });
    const controller = new AbortController();
    const relaunch = new Relaunch();
    let model: string | undefined;
    const done = supervise(
      {
        ...base,
        env: { KEEP: "1" },
        configArgs: ["--model", "opus", "--add-dir", "/x"],
        extraArgs: ["--debug"],
        launch: async () =>
          model === undefined
            ? {}
            : {
                configArgs: ["--add-dir", "/x", "--model", model],
                extraArgs: [],
                env: { ANTHROPIC_BASE_URL: "http://127.0.0.1:1", ANTHROPIC_MODEL: model },
              },
        relaunch,
        signal: controller.signal,
      },
      h.deps,
    );
    const first = await h.childAt(0);
    expect(first.request.argv).toContain("opus");
    expect(first.request.argv).toContain("--debug");
    expect(first.request.env.KEEP).toBe("1");
    expect(first.request.env.ANTHROPIC_BASE_URL).toBeUndefined();
    first.emit({ type: "system", subtype: "init", session_id: "s" });
    await h.settle();
    model = "gpt-5.5";
    relaunch.request();
    first.exit(0);
    const second = await h.childAt(1);
    const argv = second.request.argv;
    expect(argv.slice(argv.indexOf("--model"), argv.indexOf("--model") + 2)).toEqual([
      "--model",
      "gpt-5.5",
    ]);
    expect(argv).not.toContain("opus");
    expect(argv).not.toContain("--debug");
    expect(argv.slice(-2)).toEqual(["--resume", "s"]);
    // The launch's environment replaces the options' own.
    expect(second.request.env.KEEP).toBeUndefined();
    expect(second.request.env.ANTHROPIC_BASE_URL).toBe("http://127.0.0.1:1");
    expect(second.request.env.TELECLAUDE_RUNNER).toBe("1");
    controller.abort();
    second.exit(0);
    await done;
  });

  it("starts a new conversation on a fresh launch, then goes on with it", async () => {
    const h = harness({ sessionId: "old" });
    const controller = new AbortController();
    const relaunch = new Relaunch();
    let fresh = false;
    const done = supervise(
      {
        ...base,
        launch: async () => {
          const settings = fresh ? { fresh: true } : {};
          fresh = false;
          return settings;
        },
        relaunch,
        newSessionId: () => "new",
        signal: controller.signal,
      },
      h.deps,
    );
    const first = await h.childAt(0);
    expect(first.request.argv.slice(-2)).toEqual(["--resume", "old"]);
    first.emit({ type: "system", subtype: "init", session_id: "old" });
    await h.settle();
    fresh = true;
    relaunch.request();
    first.exit(0);
    const second = await h.childAt(1);
    expect(second.request.argv).not.toContain("--resume");
    expect(second.request.argv.slice(-2)).toEqual(["--session-id", "new"]);
    expect(h.state()).toEqual({});
    second.emit({ type: "system", subtype: "init", session_id: "new" });
    await h.settle();
    expect(h.state()).toEqual({ sessionId: "new" });
    relaunch.request();
    second.exit(0);
    const third = await h.childAt(2);
    expect(third.request.argv.slice(-2)).toEqual(["--resume", "new"]);
    controller.abort();
    third.exit(0);
    await done;
  });
});

describe("stopping and starting a session's claude", () => {
  it("ends claude on a stop, starts none while stopped, and resumes on a start", async () => {
    const h = harness({ sessionId: "s" });
    const controller = new AbortController();
    const stopSwitch = new StopSwitch();
    const done = supervise({ ...base, stopSwitch, signal: controller.signal }, h.deps);
    const first = await h.childAt(0);
    first.emit({ type: "system", subtype: "init", session_id: "s" });
    await h.settle();
    stopSwitch.stop();
    expect(first.inputEnded).toBe(true);
    first.exit(0);
    await h.settle();
    // No back-off and no new claude: it waits to be started.
    await h.advance(MAX_BACKOFF_MS * 2);
    expect(h.children).toHaveLength(1);
    expect(h.logs.some((line) => line.includes("starting it again in"))).toBe(false);
    stopSwitch.start();
    const second = await h.childAt(1);
    expect(second.request.argv.slice(-2)).toEqual(["--resume", "s"]);
    controller.abort();
    second.exit(0);
    await done;
  });

  it("starts stopped, and the runner's stop ends it while stopped", async () => {
    const h = harness({ sessionId: "s" });
    const controller = new AbortController();
    const done = supervise(
      { ...base, stopSwitch: new StopSwitch(true), signal: controller.signal },
      h.deps,
    );
    await h.settle();
    expect(h.children).toHaveLength(0);
    controller.abort();
    await done;
    expect(h.children).toHaveLength(0);
  });

  it("cuts a back-off short on a stop, and keeps claude stopped", async () => {
    const h = harness({ sessionId: "s" });
    const controller = new AbortController();
    const stopSwitch = new StopSwitch();
    const done = supervise({ ...base, stopSwitch, signal: controller.signal }, h.deps);
    const first = await h.childAt(0);
    first.exit(1);
    await h.settle();
    expect(h.sleeps).toHaveLength(1);
    stopSwitch.stop();
    await h.settle();
    await h.advance(MAX_BACKOFF_MS);
    expect(h.children).toHaveLength(1);
    stopSwitch.start();
    const second = await h.childAt(1);
    controller.abort();
    second.exit(0);
    await done;
  });
});
