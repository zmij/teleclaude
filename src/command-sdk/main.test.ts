import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { CallFailed, connect } from "./main.js";

/** The sidecar's side of the pipes: what the handler wrote, and a way to answer. */
function pipes() {
  const toHandler = new PassThrough();
  const fromHandler = new PassThrough();
  const written: Record<string, unknown>[] = [];
  let buffer = "";
  fromHandler.setEncoding("utf8");
  fromHandler.on("data", (chunk: string) => {
    buffer += chunk;
    let newline = buffer.indexOf("\n");
    while (newline >= 0) {
      written.push(JSON.parse(buffer.slice(0, newline)));
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf("\n");
    }
  });
  const answer = (value: unknown) => toHandler.write(`${JSON.stringify(value)}\n`);
  return { toHandler, fromHandler, written, answer };
}

const invocation = {
  v: 1,
  kind: "command",
  command: "cat",
  args: "",
  chat: { id: 5, type: "private" },
  user: { id: 5, access: "owner" },
  message: 9,
  stateDir: "/tmp/state",
};

describe("the command SDK", () => {
  it("reads the call first and turns helpers into wire calls", async () => {
    const { toHandler, fromHandler, written, answer } = pipes();
    answer(invocation);
    const client = await connect(toHandler, fromHandler);
    expect(client.invocation).toEqual(invocation);

    const replied = client.reply("hi", { buttons: [[{ text: "More" }]] });
    const counted = client.storage.incr("n", 2, "user");
    await expect.poll(() => written.length).toBe(2);
    expect(written).toEqual([
      { id: 1, call: "send", args: { text: "hi", buttons: [[{ text: "More" }]], reply: true } },
      { id: 2, call: "storage", args: { op: "incr", key: "n", by: 2, scope: "user" } },
    ]);
    answer({ id: 2, ok: true, result: { value: 2 } });
    answer({ id: 1, ok: true, result: { messages: [10] } });
    await expect(replied).resolves.toEqual({ messages: [10] });
    await expect(counted).resolves.toEqual({ value: 2 });
    client.close();
  });

  it("turns chatAction into a wire call, null into a stop", async () => {
    const { toHandler, fromHandler, written, answer } = pipes();
    answer(invocation);
    const client = await connect(toHandler, fromHandler);
    const shown = client.chatAction("choose_sticker", { durationMs: 30_000 });
    const stopped = client.chatAction(null);
    await expect.poll(() => written.length).toBe(2);
    expect(written).toEqual([
      { id: 1, call: "chatAction", args: { action: "choose_sticker", durationMs: 30_000 } },
      { id: 2, call: "chatAction", args: { stop: true } },
    ]);
    answer({ id: 1, ok: true, result: {} });
    answer({ id: 2, ok: true, result: {} });
    await expect(shown).resolves.toBeUndefined();
    await expect(stopped).resolves.toBeUndefined();
    client.close();
  });

  it("asks about the owner's chat and sends there", async () => {
    const { toHandler, fromHandler, written, answer } = pipes();
    answer(invocation);
    const client = await connect(toHandler, fromHandler);
    const dm = client.owner.dm();
    const topic = client.owner.topic("Errors");
    const sent = client.send("boom", { to: "owner", thread: 77 });
    await expect.poll(() => written.length).toBe(3);
    expect(written).toEqual([
      { id: 1, call: "owner", args: { op: "dm" } },
      { id: 2, call: "owner", args: { op: "topic", name: "Errors" } },
      { id: 3, call: "send", args: { text: "boom", to: "owner", thread: 77 } },
    ]);
    answer({ id: 1, ok: true, result: { threaded: true } });
    answer({ id: 2, ok: true, result: { thread: 77 } });
    answer({ id: 3, ok: true, result: { messages: [5] } });
    await expect(dm).resolves.toEqual({ threaded: true });
    await expect(topic).resolves.toBe(77);
    await expect(sent).resolves.toEqual({ messages: [5] });
    client.close();
  });

  it("rejects a failed call with the sidecar's reason", async () => {
    const { toHandler, fromHandler, answer } = pipes();
    answer(invocation);
    const client = await connect(toHandler, fromHandler);
    const pushed = client.push("agent", "Say hi", { wait: true });
    answer({ id: 1, ok: false, error: "no Claude session is connected to answer it" });
    await expect(pushed).rejects.toThrow(CallFailed);
    client.close();
    await expect(client.send("late")).rejects.toThrow(/closed/);
  });

  it("fails clearly when nothing called it", async () => {
    const { toHandler, fromHandler } = pipes();
    const connecting = connect(toHandler, fromHandler);
    toHandler.end();
    await expect(connecting).rejects.toThrow(/no call came/);
  });
});
