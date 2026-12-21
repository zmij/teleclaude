import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { CallFailed, connect, dispatch } from "./main.js";

/** The switchboard's side of the pipes: what the handler wrote, and a way to answer. */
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

  it("waits for calls the handler didn't await, and reports those that failed", async () => {
    const { toHandler, fromHandler, written, answer } = pipes();
    answer(invocation);
    const client = await connect(toHandler, fromHandler);
    void client.log("not awaited");
    client.send("also not awaited").catch(() => {});
    await expect.poll(() => written.length).toBe(2);
    const settled = client.settled();
    answer({ id: 1, ok: true, result: {} });
    answer({ id: 2, ok: false, error: "no such chat" });
    const errors = await settled;
    expect(errors.map((error) => error.message)).toEqual(["no such chat"]);
    await expect(client.settled()).resolves.toEqual([]);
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

  it("sends to a topic, and to the owner's chat through owner.send", async () => {
    const { toHandler, fromHandler, written, answer } = pipes();
    answer(invocation);
    const client = await connect(toHandler, fromHandler);
    const here = client.send("hi", { topic: "Cats" });
    const owner = client.owner.send("boom", { topic: "Errors", silent: true });
    await expect.poll(() => written.length).toBe(2);
    expect(written).toEqual([
      { id: 1, call: "send", args: { text: "hi", topic: "Cats" } },
      { id: 2, call: "send", args: { text: "boom", topic: "Errors", silent: true, to: "owner" } },
    ]);
    answer({ id: 1, ok: true, result: { messages: [4], note: "the chat has no topics" } });
    answer({ id: 2, ok: true, result: { messages: [5], thread: 77 } });
    await expect(here).resolves.toEqual({ messages: [4], note: "the chat has no topics" });
    await expect(owner).resolves.toEqual({ messages: [5], thread: 77 });
    client.close();
  });

  it("calls the handler for the kind of call, answering inline queries it has none for", async () => {
    const ran: string[] = [];
    const handlers = {
      command: () => {
        ran.push("command");
      },
      inline: async (tc: Awaited<ReturnType<typeof connect>>) => {
        ran.push(`inline ${tc.invocation.inline?.query}`);
        await tc.inline.answer(
          [
            {
              type: "sticker",
              id: "s1",
              stash: "s1",
              buttons: [[{ text: "More", switchInline: "cat" }]],
            },
          ],
          { cacheTime: 5 },
        );
      },
    };
    const inline = { ...invocation, kind: "inline", chat: undefined, inline: { query: "fluffy" } };
    const first = pipes();
    first.answer(inline);
    const client = await connect(first.toHandler, first.fromHandler);
    const done = dispatch(client, handlers);
    await expect.poll(() => first.written.length).toBe(1);
    expect(first.written[0]).toEqual({
      id: 1,
      call: "inline",
      args: {
        op: "answer",
        results: [
          {
            type: "sticker",
            id: "s1",
            stash: "s1",
            buttons: [[{ text: "More", switchInline: "cat" }]],
          },
        ],
        cacheTime: 5,
      },
    });
    first.answer({ id: 1, ok: true, result: { results: 1 } });
    await done;
    client.close();

    const second = pipes();
    second.answer({ ...inline, kind: "inline" });
    const bare = await connect(second.toHandler, second.fromHandler);
    const empty = dispatch(bare, { command: handlers.command });
    await expect.poll(() => second.written.length).toBe(1);
    expect(second.written[0]).toMatchObject({ call: "inline", args: { results: [] } });
    second.answer({ id: 1, ok: true, result: { results: 0 } });
    await empty;
    bare.close();

    const third = pipes();
    third.answer(invocation);
    const plain = await connect(third.toHandler, third.fromHandler);
    await dispatch(plain, handlers);
    plain.close();
    expect(ran).toEqual(["inline fluffy", "command"]);
  });

  it("opens, sets and ends a dialog, and sends prompts", async () => {
    const { toHandler, fromHandler, written, answer } = pipes();
    answer(invocation);
    const client = await connect(toHandler, fromHandler);
    const started = client.dialog.start({ state: { step: 1 }, timeout: 300 });
    const set = client.dialog.set({ step: 2 });
    const ended = client.dialog.end();
    const prompt = client.send("Name?", { forceReply: { placeholder: "a name" } });
    await expect.poll(() => written.length).toBe(4);
    expect(written).toEqual([
      { id: 1, call: "dialog", args: { op: "start", state: { step: 1 }, timeout: 300 } },
      { id: 2, call: "dialog", args: { op: "set", state: { step: 2 } } },
      { id: 3, call: "dialog", args: { op: "end" } },
      { id: 4, call: "send", args: { text: "Name?", forceReply: { placeholder: "a name" } } },
    ]);
    answer({ id: 1, ok: true, result: { started: "s", expires: "e" } });
    answer({ id: 2, ok: true, result: {} });
    answer({ id: 3, ok: true, result: { ended: true } });
    answer({ id: 4, ok: true, result: { messages: [12] } });
    await expect(started).resolves.toEqual({ started: "s", expires: "e" });
    await expect(set).resolves.toBeUndefined();
    await expect(ended).resolves.toEqual({ ended: true });
    await expect(prompt).resolves.toEqual({ messages: [12] });
    client.close();
  });

  it("calls the message and dialogEnd handlers for their kinds", async () => {
    const ran: string[] = [];
    const handlers = {
      command: () => {
        ran.push("command");
      },
      dialogMessage: (tc: { invocation: { text?: string } }) => {
        ran.push(`message ${tc.invocation.text}`);
      },
      dialogEnd: (tc: { invocation: { dialog?: { reason?: string } } }) => {
        ran.push(`end ${tc.invocation.dialog?.reason}`);
      },
    };
    for (const extra of [
      { kind: "dialog-message", text: "Tom" },
      { kind: "dialog-end", dialog: { started: "", expires: "", reason: "timeout" } },
    ]) {
      const { toHandler, fromHandler, answer } = pipes();
      answer({ ...invocation, ...extra });
      const client = await connect(toHandler, fromHandler);
      await dispatch(client, handlers);
      client.close();
    }
    expect(ran).toEqual(["message Tom", "end timeout"]);
  });

  it("rejects a failed call with the switchboard's reason", async () => {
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

  const appRequest = {
    v: 1,
    kind: "app-request",
    command: "app-game",
    args: "",
    user: { id: 5, access: "group" },
    app: {
      id: "game",
      title: "Game",
      version: 1,
      url: "https://x/apps/game/",
      route: "draw",
      method: "POST",
      request: "r1",
    },
    stateDir: "/tmp/state",
  };

  it("turns an app's server code's helpers into wire calls", async () => {
    const { toHandler, fromHandler, written, answer } = pipes();
    answer(appRequest);
    const client = await connect(toHandler, fromHandler);
    const set = client.app.storage.set("secret", "word", "cat", { user: 7 });
    const listed = client.app.storage.list("secret", { prefix: "w" });
    const pushed = client.app.push("app", "round", { n: 1 });
    const answered = client.answer({ error: { code: "busy" } }, 422);
    await expect.poll(() => written.length).toBe(4);
    expect(written).toEqual([
      {
        id: 1,
        call: "appStorage",
        args: { op: "set", ns: "secret", key: "word", value: "cat", user: 7 },
      },
      { id: 2, call: "appStorage", args: { op: "list", ns: "secret", prefix: "w" } },
      { id: 3, call: "appPush", args: { channel: "app", type: "round", data: { n: 1 } } },
      { id: 4, call: "answer", args: { body: { error: { code: "busy" } }, status: 422 } },
    ]);
    for (const id of [1, 2, 3, 4]) {
      answer({ id, ok: true, result: {} });
    }
    await Promise.all([set, listed, pushed, answered]);
    client.close();
  });

  it("answers an app request with what its handler returns, unless it answered", async () => {
    const { toHandler, fromHandler, written, answer } = pipes();
    answer(appRequest);
    const client = await connect(toHandler, fromHandler);
    const done = dispatch(client, { appRequest: () => ({ word: "cat" }) });
    await expect.poll(() => written.length).toBe(1);
    expect(written[0]).toEqual({ id: 1, call: "answer", args: { body: { word: "cat" } } });
    answer({ id: 1, ok: true, result: {} });
    await done;

    const again = dispatch(client, async (tc) => {
      await tc.answer({ early: true });
      return { late: true };
    });
    await expect.poll(() => written.length).toBe(2);
    answer({ id: 2, ok: true, result: {} });
    await expect.poll(() => written.length).toBe(3);
    answer({ id: 3, ok: false, error: "the request was answered already" });
    await again;
    client.close();
  });
});
