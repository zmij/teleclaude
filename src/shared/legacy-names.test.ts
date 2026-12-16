import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  adoptLegacyStateFile,
  findLegacySidecar,
  type LegacyHost,
  legacyScopeUnit,
  stopLegacySidecar,
} from "./legacy-names.js";

const PID = 4242;

describe("the handover from an old sidecar", () => {
  let dir: string;
  let paths: { socket: string; lock: string };
  let stopped: string[];

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-legacy-"));
    paths = { socket: path.join(dir, "bot.sock"), lock: path.join(dir, "bot.lock") };
    stopped = [];
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const host = (over: Partial<LegacyHost> = {}): LegacyHost => ({
    commandLine: async () => ["/usr/bin/node", "--no-deprecation", "/p/0.1.247/dist/sidecar.mjs"],
    cgroup: async () => undefined,
    alive: (pid) => pid === PID,
    stopScope: async (unit) => {
      stopped.push(unit);
      return true;
    },
    legacyScopes: async () => [],
    stop: async () => {
      stopped.push("process");
      return { stopped: "requested", pid: PID };
    },
    ...over,
  });

  it("names the old scope unit as the sidecar did", () => {
    expect(legacyScopeUnit("my-bot")).toBe("teleclaude-sidecar-my\\x2dbot.scope");
  });

  it("finds a sidecar by the script it runs, or by its old scope", async () => {
    await writeFile(paths.lock, `${PID}\n`);
    expect(await findLegacySidecar(paths.lock, host())).toEqual({ pid: PID });
    const scoped = host({
      commandLine: async () => ["node", "whatever.mjs"],
      cgroup: async () => "0::/user.slice/app.slice/teleclaude-sidecar-bot.scope\n",
    });
    expect(await findLegacySidecar(paths.lock, scoped)).toEqual({
      pid: PID,
      scope: "teleclaude-sidecar-bot.scope",
    });
  });

  it("leaves a switchboard, a dead holder and a missing lock alone", async () => {
    expect(await findLegacySidecar(paths.lock, host())).toBeUndefined();
    await writeFile(paths.lock, `${PID}\n`);
    const switchboard = host({
      commandLine: async () => ["node", "/p/dist/switchboard.mjs", "--bot", "bot"],
      cgroup: async () => "0::/user.slice/app.slice/teleclaude-switchboard-bot.scope\n",
    });
    expect(await findLegacySidecar(paths.lock, switchboard)).toBeUndefined();
    expect(await findLegacySidecar(paths.lock, host({ alive: () => false }))).toBeUndefined();
    expect(await stopLegacySidecar("bot", paths, switchboard)).toBeUndefined();
    expect(stopped).toEqual([]);
  });

  it("stops the sidecar, then its scope if that is still there", async () => {
    await writeFile(paths.lock, `${PID}\n`);
    expect(await stopLegacySidecar("bot", paths, host())).toBe(
      "stopped the old sidecar of bot (pid 4242) on request",
    );
    expect(stopped).toEqual(["process"]);
    stopped = [];
    const lingering = host({
      cgroup: async () => "0::/app.slice/teleclaude-sidecar-bot.scope\n",
      legacyScopes: async () => ["teleclaude-sidecar-bot.scope"],
      stop: async () => {
        stopped.push("process");
        return { stopped: "signalled", pid: PID, reason: "it did not answer (ECONNREFUSED)" };
      },
    });
    expect(await stopLegacySidecar("bot", paths, lingering)).toBe(
      "stopped the old sidecar of bot (pid 4242, teleclaude-sidecar-bot.scope) with SIGTERM (it did not answer (ECONNREFUSED)); stopped teleclaude-sidecar-bot.scope",
    );
    expect(stopped).toEqual(["process", "teleclaude-sidecar-bot.scope"]);
  });
});

describe("the runner's state file under its old name", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-legacy-state-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("is taken over when only the old file is there", async () => {
    const file = path.join(dir, "runner-proj-123.json");
    await writeFile(path.join(dir, "wrapper-proj-123.json"), '{"sessionId":"s"}');
    expect(await adoptLegacyStateFile(file)).toBe(true);
    expect(await readFile(file, "utf8")).toBe('{"sessionId":"s"}');
    expect(await adoptLegacyStateFile(file)).toBe(false);
  });

  it("leaves both alone when the new file is there, and does nothing without the old", async () => {
    const file = path.join(dir, "runner-proj-123.json");
    expect(await adoptLegacyStateFile(file)).toBe(false);
    await writeFile(file, "new");
    await writeFile(path.join(dir, "wrapper-proj-123.json"), "old");
    expect(await adoptLegacyStateFile(file)).toBe(false);
    expect(await readFile(file, "utf8")).toBe("new");
  });
});
