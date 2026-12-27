import { describe, expect, it } from "vitest";
import {
  type ControlledConversation,
  type ControlledSession,
  controlSpawn,
  listSpawns,
  type SpawnControlDeps,
} from "./spawn-control.js";
import type { SpawnRecord } from "./spawns.js";

class FakeConversation implements ControlledConversation {
  stopped = false;
  stopping = false;
  busy = false;
  running = true;
  reportedModel: string | undefined = undefined;
  readonly calls: string[] = [];
  refuseModel: string | undefined;

  restart(): void {
    this.calls.push("restart");
  }
  clear(): void {
    this.calls.push("clear");
  }
  stop(): void {
    this.calls.push("stop");
    this.stopping = true;
  }
  start(): void {
    this.calls.push("start");
    this.stopped = false;
    this.stopping = false;
  }
  async switchModel(model: string): Promise<string | undefined> {
    this.calls.push(`model ${model}`);
    return this.refuseModel;
  }
}

function record(name: string, overrides: Partial<SpawnRecord> = {}): SpawnRecord {
  return {
    name,
    cwd: `/w/spawns/${name}`,
    lifetime: "persistent",
    created: true,
    at: "2026-12-17T10:00:00.000Z",
    spawnId: `spawn-id-${name}`,
    ...overrides,
  };
}

function setup(options: { records?: SpawnRecord[]; running?: string[] } = {}) {
  let records = options.records ?? [record("fix-42", { label: "worktree on feat/42" })];
  const conversations = new Map<string, FakeConversation>();
  const sessions = new Map<string, ControlledSession>();
  for (const name of ["main", ...(options.running ?? records.map((entry) => entry.name))]) {
    const conversation = new FakeConversation();
    conversations.set(name, conversation);
    const spawned = records.find((entry) => entry.name === name);
    sessions.set(name, {
      conversation,
      launch: {
        provider: spawned?.provider ?? "anthropic",
        ...(spawned?.model !== undefined && { model: spawned.model }),
      },
    });
  }
  const ended: string[] = [];
  const revived: string[] = [];
  const deps: SpawnControlDeps = {
    own: { name: "main", cwd: "/w/main" },
    sessions: () => sessions,
    records: () => records,
    defaultModel: "opus",
    defaultProvider: "anthropic",
    end: async (name) => {
      const found = records.find((entry) => entry.name === name);
      records = records.filter((entry) => entry.name !== name);
      sessions.delete(name);
      ended.push(name);
      return found?.spawnId;
    },
    revive: async (name) => {
      revived.push(name);
    },
    log: () => {},
  };
  return { deps, conversations, sessions, ended, revived, records: () => records };
}

describe("listSpawns", () => {
  it("lists the runner's own session first, then its spawns, with their state", () => {
    const { deps, conversations } = setup({
      records: [
        record("fix-42", { label: "worktree on feat/42", model: "sonnet" }),
        record("scratch", { lifetime: "transient", provider: "codex", model: "gpt-5" }),
      ],
    });
    const fix = conversations.get("fix-42") as FakeConversation;
    fix.busy = true;
    const scratch = conversations.get("scratch") as FakeConversation;
    scratch.stopped = true;
    scratch.running = false;
    expect(listSpawns(deps).sessions).toEqual([
      {
        name: "main",
        own: true,
        running: true,
        model: "opus",
        provider: "anthropic",
        folder: "/w/main",
      },
      {
        name: "fix-42",
        lifetime: "persistent",
        running: true,
        busy: true,
        model: "sonnet",
        provider: "anthropic",
        folder: "/w/spawns/fix-42",
        label: "worktree on feat/42",
      },
      {
        name: "scratch",
        lifetime: "transient",
        running: false,
        stopped: true,
        model: "gpt-5",
        provider: "codex",
        folder: "/w/spawns/scratch",
      },
    ]);
  });

  it("lists a recorded spawn that couldn't start as not running, from its record", () => {
    const { deps } = setup({
      records: [record("codex-1", { provider: "codex", model: "gpt-5" })],
      running: [],
    });
    expect(listSpawns(deps).sessions[1]).toEqual({
      name: "codex-1",
      lifetime: "persistent",
      running: false,
      model: "gpt-5",
      provider: "codex",
      folder: "/w/spawns/codex-1",
    });
  });

  it("lists only the spawns of a runner without a session of its own (session: false)", async () => {
    const { deps } = setup({ running: [] });
    delete deps.own;
    expect(listSpawns(deps).sessions.map((entry) => entry.name)).toEqual(["fix-42"]);
    expect(await controlSpawn(deps, { name: "main", action: "stop" })).toEqual({
      ok: false,
      reason: "this runner has no session main",
    });
  });

  it("falls back on the model claude reported when neither the config nor a switch names one", () => {
    const { deps, conversations } = setup();
    delete deps.defaultModel;
    (conversations.get("main") as FakeConversation).reportedModel = "claude-opus-4-7";
    expect(listSpawns(deps).sessions[0]?.model).toBe("claude-opus-4-7");
  });
});

describe("controlSpawn", () => {
  it("stops, starts, restarts and clears through the session's conversation", async () => {
    const { deps, conversations } = setup();
    const fix = conversations.get("fix-42") as FakeConversation;
    expect(await controlSpawn(deps, { name: "fix-42", action: "stop" })).toEqual({ ok: true });
    expect(await controlSpawn(deps, { name: "fix-42", action: "stop" })).toEqual({
      ok: false,
      reason: "it is stopped already",
    });
    expect(await controlSpawn(deps, { name: "fix-42", action: "start" })).toEqual({ ok: true });
    expect(await controlSpawn(deps, { name: "fix-42", action: "start" })).toEqual({
      ok: false,
      reason: "it isn't stopped",
    });
    expect(await controlSpawn(deps, { name: "fix-42", action: "restart" })).toEqual({ ok: true });
    expect(await controlSpawn(deps, { name: "fix-42", action: "clear" })).toEqual({ ok: true });
    expect(fix.calls).toEqual(["stop", "start", "restart", "clear"]);
  });

  it("stops and starts the runner's own session too", async () => {
    const { deps, conversations } = setup();
    expect(await controlSpawn(deps, { name: "main", action: "stop" })).toEqual({ ok: true });
    expect((conversations.get("main") as FakeConversation).calls).toEqual(["stop"]);
  });

  it("switches the model, and says why when the session refuses it", async () => {
    const { deps, conversations } = setup();
    const fix = conversations.get("fix-42") as FakeConversation;
    expect(await controlSpawn(deps, { name: "fix-42", action: "model", model: "haiku" })).toEqual({
      ok: true,
    });
    fix.refuseModel = "no provider offers nope here";
    expect(await controlSpawn(deps, { name: "fix-42", action: "model", model: "nope" })).toEqual({
      ok: false,
      reason: "no provider offers nope here",
    });
    expect(fix.calls).toEqual(["model haiku", "model nope"]);
  });

  it("ends a spawn and reports its spawn id; never the runner's own session", async () => {
    const { deps, ended, records } = setup();
    expect(await controlSpawn(deps, { name: "main", action: "end" })).toEqual({
      ok: false,
      reason: "the runner's own session can't be ended: stop it instead",
    });
    expect(await controlSpawn(deps, { name: "fix-42", action: "end" })).toEqual({
      ok: true,
      ended: "spawn-id-fix-42",
    });
    expect(ended).toEqual(["fix-42"]);
    expect(records()).toEqual([]);
    expect(await controlSpawn(deps, { name: "fix-42", action: "end" })).toEqual({
      ok: false,
      reason: "this runner has no session fix-42",
    });
  });

  it("ends a spawn without an id with none reported", async () => {
    const { spawnId: _id, ...old } = record("old");
    const { deps } = setup({ records: [old] });
    expect(await controlSpawn(deps, { name: "old", action: "end" })).toEqual({ ok: true });
  });

  it("starts a recorded spawn that couldn't start; refuses the rest for it", async () => {
    const { deps, revived } = setup({ records: [record("codex-1")], running: [] });
    expect(await controlSpawn(deps, { name: "codex-1", action: "stop" })).toEqual({
      ok: false,
      reason: "it isn't running here: it couldn't start (Start tries again)",
    });
    expect(await controlSpawn(deps, { name: "codex-1", action: "start" })).toEqual({ ok: true });
    expect(revived).toEqual(["codex-1"]);
    deps.revive = async () => {
      throw new Error("the Codex proxy isn't installed here");
    };
    expect(await controlSpawn(deps, { name: "codex-1", action: "restart" })).toEqual({
      ok: false,
      reason: "the Codex proxy isn't installed here",
    });
  });

  it("checks the control off the wire", async () => {
    const { deps } = setup();
    await expect(controlSpawn(deps, { name: "fix-42", action: "explode" })).rejects.toThrow(
      /control.action/,
    );
    await expect(controlSpawn(deps, { name: "fix-42", action: "model" })).rejects.toThrow(
      /control.model/,
    );
    await expect(
      controlSpawn(deps, { name: "fix-42", action: "stop", model: "haiku" }),
    ).rejects.toThrow(/only with the model action/);
  });
});

describe("controlSpawn: restart-runner", () => {
  function restarting(answer: "now" | "later" | "stopping") {
    const { deps } = setup();
    const asked: { when: string; by: string }[] = [];
    const lines: string[] = [];
    const withRestart: SpawnControlDeps = {
      ...deps,
      restartRunner: (when, by) => {
        asked.push({ when, by });
        return answer;
      },
      log: (line) => lines.push(line),
    };
    return { deps: withRestart, asked, lines };
  }

  it("asks the whole runner to restart, whichever session was named, and logs who asked", async () => {
    const { deps, asked, lines } = restarting("later");
    expect(
      await controlSpawn(deps, {
        name: "fix-42",
        action: "restart-runner",
        when: "idle",
        by: "session dev",
      }),
    ).toEqual({ ok: true, restart: "later" });
    expect(asked).toEqual([{ when: "idle", by: "session dev" }]);
    expect(lines).toEqual(["restart asked by session dev through runner_restart (when idle)"]);
  });

  it("restarts now when asked to, and takes idle when when is left out", async () => {
    const { deps, asked } = restarting("now");
    expect(
      await controlSpawn(deps, { name: "main", action: "restart-runner", when: "now", by: "x" }),
    ).toEqual({ ok: true, restart: "now" });
    await controlSpawn(deps, { name: "main", action: "restart-runner" });
    expect(asked).toEqual([
      { when: "now", by: "x" },
      { when: "idle", by: "the owner" },
    ]);
  });

  it("refuses without a restart to ask, and checks the control", async () => {
    const { deps } = setup();
    expect(await controlSpawn(deps, { name: "main", action: "restart-runner" })).toEqual({
      ok: false,
      reason: "this runner can't restart itself on request",
    });
    await expect(
      controlSpawn(deps, { name: "main", action: "restart-runner", when: "soon" }),
    ).rejects.toThrow(/control.when/);
    await expect(controlSpawn(deps, { name: "main", action: "stop", when: "now" })).rejects.toThrow(
      /only with the restart-runner action/,
    );
  });
});
