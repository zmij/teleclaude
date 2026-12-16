import { describe, expect, it } from "vitest";
import type { ChannelAnswer } from "../shared/extension-channel.js";
import { type ChannelSender, RunnerPartChannel } from "./part-channel.js";

function sender(answer: ChannelAnswer) {
  const calls: unknown[][] = [];
  const events: unknown[][] = [];
  const link: ChannelSender = {
    call: async (...args) => {
      calls.push(args);
      return answer;
    },
    emit: (...args) => void events.push(args),
  };
  return { link, calls, events };
}

describe("RunnerPartChannel", () => {
  it("calls the switchboard part over a linked link, and rejects with the reason", async () => {
    const ok = sender({ result: { items: [] } });
    const box = new RunnerPartChannel({ sender: () => ok.link, log: () => {} });
    const sdk = box.sdkFor("github");
    expect(await sdk.head.call("open-items", { repo: "a/b" })).toEqual({ items: [] });
    expect(ok.calls).toEqual([["github", "open-items", { repo: "a/b" }, 10_000]]);
    await sdk.head.call("open-items", null, { timeoutMs: 600_000 });
    expect(ok.calls[1]?.[3]).toBe(60_000);
    sdk.head.emit("hello", { a: 1 });
    expect(ok.events).toEqual([["github", "hello", { a: 1 }]]);

    const off = sender({ error: "off", code: "no-head" });
    const offBox = new RunnerPartChannel({ sender: () => off.link, log: () => {} });
    await expect(offBox.sdkFor("github").head.call("open-items", {})).rejects.toMatchObject({
      code: "no-head",
    });
    const unlinked = new RunnerPartChannel({ sender: () => undefined, log: () => {} });
    await expect(unlinked.sdkFor("github").head.call("x", {})).rejects.toMatchObject({
      code: "no-head",
    });
    await expect(sdk.head.call("Bad Name", {})).rejects.toMatchObject({ code: "unknown-method" });
    await expect(sdk.head.call("x", "y".repeat(70_000))).rejects.toMatchObject({
      code: "bad-payload",
    });
  });

  it("answers the switchboard part's calls with what the part registered", async () => {
    const box = new RunnerPartChannel({ sender: () => undefined, log: () => {} });
    const sdk = box.sdkFor("github");
    sdk.methods.register("ping", async (input, from) => ({ input, from }));
    sdk.methods.register("boom", async () => {
      throw new Error("it broke");
    });
    expect(() => sdk.methods.register("ping", async () => 1)).toThrow(/twice/);
    const call = (method: string, extension = "github") =>
      box.onCall(
        {
          type: "part-call",
          call: "c1",
          extension,
          method,
          input: { n: 1 },
          bot: "tcldbot",
          deadline: Date.now() + 1000,
        },
        Date.now(),
      );
    expect(await call("ping")).toEqual({
      result: { input: { n: 1 }, from: { bot: "tcldbot" } },
    });
    expect(await call("boom")).toEqual({ error: "it broke", code: "failed" });
    expect(await call("nope")).toMatchObject({ code: "unknown-method" });
    expect(await call("ping", "gitlab")).toMatchObject({ code: "no-part" });
  });

  it("passes the switchboard part's events to the part's handlers", () => {
    const lines: string[] = [];
    const box = new RunnerPartChannel({ sender: () => undefined, log: (line) => lines.push(line) });
    const heard: unknown[] = [];
    const sdk = box.sdkFor("github");
    sdk.on("pr-merged", (data, from) => heard.push([data, from]));
    sdk.on("pr-merged", () => {
      throw new Error("bad handler");
    });
    box.onEvent({ type: "part-event", extension: "github", event: "pr-merged", data: 1, bot: "b" });
    box.onEvent({ type: "part-event", extension: "github", event: "other", data: 2, bot: "b" });
    expect(heard).toEqual([[1, { bot: "b" }]]);
    expect(lines.join("\n")).toMatch(/bad handler/);
    box.forget("github");
    box.onEvent({ type: "part-event", extension: "github", event: "pr-merged", data: 3, bot: "b" });
    expect(heard).toHaveLength(1);
  });
});
