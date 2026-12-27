import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DATA_FILE } from "./data.js";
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

describe("a program's own data", () => {
  let stateDir: string;
  beforeEach(async () => {
    stateDir = await mkdtemp(path.join(tmpdir(), "teleclaude-sdk-"));
  });
  afterEach(async () => {
    await rm(stateDir, { recursive: true, force: true });
  });

  it("opens the program's database in its state folder, in its own process", async () => {
    const { toHandler, fromHandler, written, answer } = pipes();
    answer({ ...invocation, stateDir: path.join(stateDir, "app-game") });
    const client = await connect(toHandler, fromHandler);
    const db = client.db();
    expect(client.db()).toBe(db);
    db.exec("CREATE TABLE moves (n INTEGER)");
    db.prepare("INSERT INTO moves VALUES (?)").run(7);
    client.close();
    // No call went to the switchboard: the file is the program's alone.
    expect(written).toEqual([]);
    const again = new DatabaseSync(path.join(stateDir, "app-game", DATA_FILE));
    expect(again.prepare("SELECT n FROM moves").all()).toEqual([{ n: 7 }]);
    again.close();
  });

  it("keeps the older storage helper's answers, in the program's database", async () => {
    const { toHandler, fromHandler, answer } = pipes();
    answer({ ...invocation, stateDir });
    const client = await connect(toHandler, fromHandler);
    await expect(client.storage.incr("n", 2, "user")).resolves.toEqual({ value: 2 });
    await expect(client.storage.get("n", "user")).resolves.toEqual({ value: 2, found: true });
    await expect(client.storage.get("n")).rejects.toThrow(/not_found: no key n/);
    await expect(client.storage.append("log", "a")).resolves.toEqual({ length: 1 });
    await expect(client.storage.list()).resolves.toEqual({ items: [{ key: "log", value: ["a"] }] });
    expect(client.kv("user:5").get("n")).toBe(2);
    client.close();
  });
});

describe("the command SDK", () => {
  it("reads the call first and turns helpers into wire calls", async () => {
    const { toHandler, fromHandler, written, answer } = pipes();
    answer(invocation);
    const client = await connect(toHandler, fromHandler);
    expect(client.invocation).toEqual(invocation);

    const replied = client.reply("hi", { buttons: [[{ text: "More" }]] });
    const logged = client.log("done");
    await expect.poll(() => written.length).toBe(2);
    expect(written).toEqual([
      { id: 1, call: "send", args: { text: "hi", buttons: [[{ text: "More" }]], reply: true } },
      { id: 2, call: "log", args: { text: "done" } },
    ]);
    answer({ id: 2, ok: true, result: {} });
    answer({ id: 1, ok: true, result: { messages: [10] } });
    await expect(replied).resolves.toEqual({ messages: [10] });
    await logged;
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

  it("turns the inline card edits into wire calls", async () => {
    const { toHandler, fromHandler, written, answer } = pipes();
    answer(invocation);
    const client = await connect(toHandler, fromHandler);
    const text = client.inline.editText("won", {
      format: "markdown",
      buttons: [[{ text: "Again", label: "again", toast: "New game" }]],
    });
    const markup = client.inline.editMarkup(null);
    await expect.poll(() => written.length).toBe(2);
    expect(written).toEqual([
      {
        id: 1,
        call: "inline",
        args: {
          op: "editText",
          text: "won",
          format: "markdown",
          buttons: [[{ text: "Again", label: "again", toast: "New game" }]],
        },
      },
      { id: 2, call: "inline", args: { op: "editMarkup", buttons: null } },
    ]);
    answer({ id: 1, ok: true, result: {} });
    answer({ id: 2, ok: false, error: "inline.editMarkup is for runs of an inline card" });
    await expect(text).resolves.toBeUndefined();
    await expect(markup).rejects.toThrow(/for runs of an inline card/);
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
    const pushed = client.app.push("app", "round", { n: 1 });
    const answered = client.answer({ error: { code: "busy" } }, 422);
    await expect.poll(() => written.length).toBe(2);
    expect(written).toEqual([
      { id: 1, call: "appPush", args: { channel: "app", type: "round", data: { n: 1 } } },
      { id: 2, call: "answer", args: { body: { error: { code: "busy" } }, status: 422 } },
    ]);
    for (const id of [1, 2]) {
      answer({ id, ok: true, result: {} });
    }
    await Promise.all([pushed, answered]);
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
