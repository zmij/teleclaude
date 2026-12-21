import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ChannelError,
  MAX_CHANNEL_CALLS,
  type PartCallEvent,
  type PartEventEvent,
} from "../shared/extension-channel.js";
import { type ChannelLink, type HeadSide, peerLinks, RunnerChannel } from "./runner-channel.js";

function link(overrides: Partial<ChannelLink> = {}): ChannelLink {
  return {
    connection: 1,
    hosted: "h1",
    identity: "id-front",
    name: "front",
    host: "box",
    user: "me",
    owner: true,
    extensions: [{ name: "github", version: 2 }],
    instance: "one",
    own: true,
    ...overrides,
  };
}

function channel(links: ChannelLink[], head?: HeadSide) {
  const written: { connection: number; event: PartCallEvent | PartEventEvent }[] = [];
  const box = new RunnerChannel({
    bot: () => "tcldbot",
    links: () => links,
    write: (connection, event) => written.push({ connection, event }),
    head: () => head,
    log: () => {},
  });
  return { box, written };
}

const echoHead: HeadSide = {
  has: (extension) => extension === "github",
  call: async (_extension, method, input) => {
    if (method === "slow") {
      return new Promise(() => {});
    }
    if (method === "huge") {
      return "x".repeat(70_000);
    }
    if (method !== "echo") {
      throw new ChannelError("unknown-method", `no ${method}`);
    }
    return input;
  },
  event: () => {},
};

afterEach(() => {
  vi.useRealTimers();
});

describe("peerLinks", () => {
  it("keeps one link per runner process, its own session's first", () => {
    const spawn = link({ connection: 2, hosted: "h2", name: "fix", own: false });
    const own = link();
    const other = link({ connection: 3, hosted: "h3", name: "back", instance: "two" });
    const { instance: _none, ...older } = link({ connection: 4, hosted: "h4", name: "old" });
    expect(peerLinks([spawn, own, other, older]).map((l) => l.name)).toEqual([
      "front",
      "back",
      "old",
    ]);
  });

  it("takes the runner's own link over a spawn's, and its own session's over both", () => {
    const spawn = link({ connection: 2, hosted: "h2", name: "fix", own: false });
    const bare = link({ connection: 5, hosted: "runner:abcdefgh", own: false, bare: true });
    expect(peerLinks([spawn, bare]).map((l) => l.hosted)).toEqual(["runner:abcdefgh"]);
    expect(peerLinks([bare, spawn]).map((l) => l.hosted)).toEqual(["runner:abcdefgh"]);
    expect(peerLinks([bare, spawn, link()]).map((l) => l.hosted)).toEqual(["h1"]);
  });
});

describe("RunnerChannel, runner part to switchboard part", () => {
  it("answers with the result, or why not", async () => {
    const { box } = channel([link()], echoHead);
    expect(
      await box.fromRunner(1, "h1", { extension: "github", method: "echo", input: { a: 1 } }),
    ).toEqual({ result: { a: 1 } });
    expect(
      await box.fromRunner(1, "h1", { extension: "github", method: "nope", input: null }),
    ).toMatchObject({ code: "unknown-method" });
    expect(
      await box.fromRunner(1, "h1", { extension: "github", method: "huge", input: null }),
    ).toMatchObject({ code: "bad-payload" });
    // Another link's session, an unreported part, and no switchboard part.
    expect(
      await box.fromRunner(9, "h1", { extension: "github", method: "echo", input: null }),
    ).toMatchObject({ code: "no-part" });
    const { box: bare } = channel([link()]);
    expect(
      await bare.fromRunner(1, "h1", { extension: "github", method: "echo", input: null }),
    ).toMatchObject({ code: "no-head" });
  });

  it("times out, and refuses past 16 calls in flight", async () => {
    const { box } = channel([link()], echoHead);
    const slow = () =>
      box.fromRunner(1, "h1", { extension: "github", method: "slow", input: null, timeoutMs: 50 });
    const waiting = Array.from({ length: MAX_CHANNEL_CALLS }, slow);
    expect(await slow()).toMatchObject({ code: "busy" });
    for (const answer of await Promise.all(waiting)) {
      expect(answer).toMatchObject({ code: "timeout" });
    }
    // Free again once they ended.
    expect(
      await box.fromRunner(1, "h1", { extension: "github", method: "echo", input: 1 }),
    ).toEqual({ result: 1 });
  });

  it("passes events on, and drops them where there is no switchboard part", () => {
    const heard: unknown[] = [];
    const head: HeadSide = { ...echoHead, event: (...args) => heard.push(args) };
    const { box } = channel([link()], head);
    box.eventFromRunner(1, "h1", { extension: "github", event: "hi", data: 1 });
    box.eventFromRunner(1, "h1", { extension: "gitlab", event: "hi", data: 2 });
    expect(heard).toEqual([["github", "hi", 1, expect.objectContaining({ name: "front" })]]);
  });
});

describe("RunnerChannel, switchboard part to runner parts", () => {
  it("calls a runner part and takes its answer from that link only", async () => {
    const { box, written } = channel([link()]);
    const asked = box.call("github", "id-front", "ping", { n: 1 });
    const [sent] = written;
    expect(sent).toMatchObject({
      connection: 1,
      event: {
        type: "part-call",
        extension: "github",
        method: "ping",
        input: { n: 1 },
        bot: "tcldbot",
      },
    });
    const call = (sent?.event as PartCallEvent | undefined)?.call ?? "";
    expect(box.answer(2, call, { result: "wrong" })).toBe(false);
    expect(box.answer(1, call, { result: "pong" })).toBe(true);
    expect(await asked).toBe("pong");
    expect(box.answer(1, call, { result: "again" })).toBe(false);
  });

  it("rejects for a runner without the part, a late answer, and a runner that goes", async () => {
    vi.useFakeTimers();
    const { box, written } = channel([link()]);
    await expect(box.call("gitlab", "id-front", "ping", {})).rejects.toMatchObject({
      code: "no-part",
    });
    const late = box.call("github", "front", "ping", {}, { timeoutMs: 1000 });
    const check = expect(late).rejects.toMatchObject({ code: "timeout" });
    await vi.advanceTimersByTimeAsync(1001);
    await check;
    const gone = box.call("github", "h1", "ping", {});
    box.closed(1);
    await expect(gone).rejects.toMatchObject({ code: "no-part" });
    expect(written).toHaveLength(2);
  });

  it("emits to every runner part, or to one", () => {
    const back = link({
      connection: 2,
      hosted: "h2",
      identity: "id-back",
      name: "back",
      instance: "two",
    });
    const none = link({
      connection: 3,
      hosted: "h3",
      name: "plain",
      instance: "three",
      extensions: [],
    });
    const { box, written } = channel([link(), back, none]);
    box.emit("github", "pr-merged", { number: 1 });
    expect(written.map((w) => w.connection)).toEqual([1, 2]);
    box.emit("github", "pr-merged", { number: 2 }, "back");
    expect(written.map((w) => w.connection)).toEqual([1, 2, 2]);
    expect(box.peers("github").map((peer) => peer.runner)).toEqual(["id-front", "id-back"]);
  });
});
