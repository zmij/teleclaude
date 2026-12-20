import { describe, expect, it } from "vitest";
import type { ExtensionAnswer } from "../shared/protocol.js";
import {
  GitTokenKeeper,
  gitTokensDir,
  gitTokensRoot,
  NO_EXPIRY_REFRESH_MS,
  REFRESH_BEFORE_MS,
  RETRY_MS,
  tokenFromFile,
} from "./git-tokens.js";

const START = Date.parse("2026-12-20T12:00:00Z");
const HOUR = 60 * 60_000;
const DIR = "/run/user/1000/teleclaude/sandbox-tokens/playground/2001";
const FILE = `${DIR}/tokens.json`;

/** A keeper over fakes: a clock the test moves, timers it runs, and a switchboard it scripts. */
function keeper(repos: string[], answer: (repo: string, n: number) => ExtensionAnswer | Error) {
  let now = START;
  const timers: { at: number; run: () => void }[] = [];
  const asked: string[] = [];
  const files = new Map<string, string>();
  const logs: string[] = [];
  const removed: string[] = [];
  const counts = new Map<string, number>();
  const tokens = new GitTokenKeeper(
    {
      ask: async (repo) => {
        asked.push(repo);
        const n = (counts.get(repo) ?? 0) + 1;
        counts.set(repo, n);
        const given = answer(repo, n);
        if (given instanceof Error) {
          throw given;
        }
        return given;
      },
      mkdir: async () => {},
      writeSecret: async (file, text) => {
        files.set(file, text.reveal());
      },
      remove: async (dir) => {
        removed.push(dir);
        files.clear();
      },
      now: () => now,
      setTimer: (ms, run) => {
        const entry = { at: now + ms, run };
        timers.push(entry);
        return {
          cancel: () => {
            const at = timers.indexOf(entry);
            if (at !== -1) {
              timers.splice(at, 1);
            }
          },
        };
      },
      log: (line) => logs.push(line),
    },
    DIR,
    repos,
  );
  /** Moves the clock to the next timer and runs it, then lets its round finish. */
  const tick = async (): Promise<number> => {
    timers.sort((a, b) => a.at - b.at);
    const next = timers.shift();
    if (next === undefined) {
      throw new Error("no timer");
    }
    now = next.at;
    next.run();
    for (let round = 0; round < 10; round++) {
      await Promise.resolve();
    }
    return now;
  };
  const read = (): Record<string, { token?: string; expiresAt?: string; error?: string }> =>
    (JSON.parse(files.get(FILE) ?? "{}") as { repos: never }).repos;
  return {
    tokens,
    asked,
    files,
    logs,
    removed,
    timers,
    tick,
    read,
    now: () => now,
  };
}

const minted = (token: string, expires: number): ExtensionAnswer => ({
  text: "a token",
  data: { token, expiresAt: new Date(expires).toISOString() },
});

describe("GitTokenKeeper", () => {
  it("writes the session's tokens and replaces each before GitHub's expiry", async () => {
    const k = keeper(["Me/Shared", "me/bob"], (repo, n) =>
      minted(`ghs_${repo}_${n}`, START + n * HOUR),
    );
    await k.tokens.start(new AbortController().signal);
    expect(k.tokens.file).toBe(FILE);
    expect(k.read()).toEqual({
      "me/shared": { token: "ghs_me/shared_1", expiresAt: new Date(START + HOUR).toISOString() },
      "me/bob": { token: "ghs_me/bob_1", expiresAt: new Date(START + HOUR).toISOString() },
    });
    expect(k.tokens.token("ME/SHARED")).toBe("ghs_me/shared_1");
    // One timer, at the earliest refresh: the margin before the expiry.
    expect(k.timers).toHaveLength(1);
    expect(await k.tick()).toBe(START + HOUR - REFRESH_BEFORE_MS);
    expect(k.asked).toEqual(["me/shared", "me/bob", "me/shared", "me/bob"]);
    expect(k.read()["me/shared"]?.token).toBe("ghs_me/shared_2");
    expect(await k.tick()).toBe(START + 2 * HOUR - REFRESH_BEFORE_MS);
    expect(k.logs).toEqual([]);
    await k.tokens.stop();
    expect(k.timers).toEqual([]);
    expect(k.removed).toEqual([DIR]);
  });

  it("keeps the token it has when a refresh fails, says why, and retries with a back-off", async () => {
    let failing = false;
    const k = keeper(["me/shared"], (_repo, n) =>
      failing ? { text: "GitHub answered 502", error: true } : minted(`ghs_${n}`, START + n * HOUR),
    );
    await k.tokens.start(new AbortController().signal);
    failing = true;
    const first = await k.tick();
    expect(k.read()).toEqual({
      "me/shared": {
        token: "ghs_1",
        expiresAt: new Date(START + HOUR).toISOString(),
        error: "GitHub answered 502",
      },
    });
    expect(k.logs).toEqual(["no token for me/shared: GitHub answered 502"]);
    expect((await k.tick()) - first).toBe(RETRY_MS[0]);
    // The same problem is logged once.
    expect(k.logs).toHaveLength(1);
    failing = false;
    await k.tick();
    expect(k.read()["me/shared"]).toEqual({
      token: "ghs_4",
      expiresAt: new Date(START + 4 * HOUR).toISOString(),
    });
    expect(k.logs.at(-1)).toBe("got a token for me/shared again");
    await k.tokens.stop();
  });

  it("records a repository it got no token for, and a link that failed", async () => {
    const k = keeper(["me/shared", "me/bob"], (repo) =>
      repo === "me/bob" ? new Error("the runner is stopping") : minted("ghs_1", START + HOUR),
    );
    await k.tokens.start(new AbortController().signal);
    expect(k.read()["me/bob"]).toEqual({ error: "the runner is stopping" });
    expect(k.tokens.token("me/bob")).toBeUndefined();
    // The retry comes first.
    expect(await k.tick()).toBe(START + RETRY_MS[0]);
    expect(k.asked).toEqual(["me/shared", "me/bob", "me/bob"]);
    await k.tokens.stop();
  });

  it("asks again soon for a token without an expiry, or one about to expire", async () => {
    const k = keeper(["me/a", "me/b"], (repo) =>
      repo === "me/a"
        ? { text: "a token", data: { token: "ghs_a" } }
        : minted("ghs_b", START + REFRESH_BEFORE_MS),
    );
    await k.tokens.start(new AbortController().signal);
    expect(k.read()["me/a"]).toEqual({ token: "ghs_a" });
    // The one given is within the margin: not kept, asked again after the back-off.
    expect(k.read()["me/b"]?.token).toBeUndefined();
    expect(k.logs.some((line) => line.includes("too soon"))).toBe(true);
    expect(await k.tick()).toBe(START + RETRY_MS[0]);
    await k.tokens.stop();
    const later = keeper(["me/a"], () => ({ text: "a token", data: { token: "ghs_a" } }));
    await later.tokens.start(new AbortController().signal);
    expect(await later.tick()).toBe(START + NO_EXPIRY_REFRESH_MS);
    await later.tokens.stop();
  });

  it("stops with the session's signal, and never writes after", async () => {
    const k = keeper(["me/shared"], () => minted("ghs_1", START + HOUR));
    const controller = new AbortController();
    await k.tokens.start(controller.signal);
    controller.abort();
    await k.tokens.stop();
    expect(k.files.size).toBe(0);
    expect(k.timers).toEqual([]);
  });
});

describe("tokenFromFile", () => {
  const text = JSON.stringify({
    repos: { "me/shared": { token: "ghs_1", expiresAt: "2026-12-20T13:00:00Z" } },
  });

  it("gives the repository's token while it lasts", () => {
    expect(tokenFromFile(text, FILE, "Me/Shared", START)).toEqual({ token: "ghs_1" });
    expect(tokenFromFile(text, FILE, "me/shared", START + 2 * HOUR)).toEqual({
      problem: expect.stringContaining("expired at 2026-12-20T13:00:00Z"),
    });
  });

  it("names what is missing, never a token", () => {
    for (const [given, repo, says] of [
      [undefined, "me/shared", "no token file"],
      ["{", "me/shared", "isn't JSON"],
      [text, undefined, "name the repository"],
      [text, "me/other", "only for its repositories (me/shared)"],
    ] as const) {
      const got = tokenFromFile(given, FILE, repo, START);
      expect(got).toEqual({ problem: expect.stringContaining(says) });
      expect(JSON.stringify(got)).not.toContain("ghs_");
    }
  });
});

describe("gitTokensDir", () => {
  it("puts each session's folder under one root per OS user", () => {
    expect(gitTokensDir(gitTokensRoot("/run/user/1000/teleclaude"), "playground", "2001")).toBe(
      DIR,
    );
  });
});
