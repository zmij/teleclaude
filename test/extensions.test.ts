import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ExtensionDefinition, ExtensionSdk, SendOptions } from "../src/extension-sdk/index.js";
import { parseAppSpec } from "../src/shared/apps.js";
import { ConfigError, parseConfig, parseExtensionSections } from "../src/shared/config.js";
import { parseRequest } from "../src/shared/protocol.js";
import { Logger } from "../src/shared/telemetry/logger.js";
import type { WatchBacklogEvent, WatchSessionEvent } from "../src/shared/watch.js";
import { EventRouter } from "../src/switchboard/event-router.js";
import {
  type BundledManifest,
  ExtensionHost,
  extensionKeyboard,
} from "../src/switchboard/extensions.js";
import { MessageStore } from "../src/switchboard/store.js";
import probeExtension, { probe } from "./fixtures/extensions/probe.js";

const TOKEN = "111111:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const CALLER = { identity: "id-1", name: "main", roles: [], maySendTo: () => true };

describe("extensions config", () => {
  it("turns an extension on by its section; false turns it off", () => {
    const bot = parseConfig(`
telegram:
  alpha_bot:
    api-key: "${TOKEN}"
    owner-id: 1001
    extensions:
      probe:
        greeting: hi
      other: true
      gone: false
`).bots.get("alpha_bot");
    expect(bot?.extensions?.map((section) => [section.name, section.value])).toEqual([
      ["probe", { greeting: "hi" }],
      ["other", {}],
    ]);
    expect(bot?.extensions?.[0]?.where).toBe("config: telegram.alpha_bot.extensions.probe");
  });

  it("refuses a name that is not an extension's", () => {
    expect(() => parseExtensionSections({ "Bad Name": {} }, "x.extensions")).toThrow(ConfigError);
  });
});

describe("extension requests", () => {
  it("parses extensions, extension-call and extension-command", () => {
    expect(parseRequest({ type: "extensions", id: 1, sessionId: "s" })).toMatchObject({
      type: "extensions",
    });
    expect(
      parseRequest({
        type: "extension-call",
        id: 2,
        sessionId: "s",
        tool: "probe_remember",
        input: { value: "x" },
      }),
    ).toMatchObject({ type: "extension-call", tool: "probe_remember" });
    expect(() =>
      parseRequest({ type: "extension-call", id: 3, sessionId: "s", tool: "Bad-Name", input: {} }),
    ).toThrow();
    expect(
      parseRequest({
        type: "extension-command",
        id: 4,
        sessionId: "s",
        extension: "probe",
        line: "last",
      }),
    ).toMatchObject({ type: "extension-command", extension: "probe", line: "last" });
  });
});

describe("ExtensionHost", () => {
  let dir: string;
  let store: MessageStore;
  let logs: string[];
  let delivered: (WatchSessionEvent | WatchBacklogEvent)[];
  let posts: { chatId: number; text: string; extra: unknown }[];
  let sent: { chatId: number; text: string; options: SendOptions }[];
  let attached: boolean;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-ext-"));
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    logs = [];
    delivered = [];
    posts = [];
    sent = [];
    attached = true;
    probe.presses.length = 0;
  });

  afterEach(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  async function host(
    sections: Record<string, unknown>,
    known = true,
    bundled?: ReadonlyMap<string, BundledManifest>,
  ) {
    const events = new Logger({
      level: "info",
      sinks: [(record) => logs.push(JSON.stringify(record))],
    });
    const router = new EventRouter({
      store: store.watch,
      events,
      toSession: (event) => {
        if (!attached) {
          return false;
        }
        delivered.push(event);
        return true;
      },
      post: async (chatId, _threadId, text, extra) => {
        posts.push({ chatId, text: text.text, extra });
      },
    });
    const extensions = new ExtensionHost({
      bot: { name: "alpha_bot", ownerId: 1001, fileKey: "alpha_bot" },
      sections: parseExtensionSections(sections, "telegram.alpha_bot.extensions"),
      load: async (name) =>
        known && name === "probe" ? (probeExtension as unknown as ExtensionDefinition) : undefined,
      events,
      dataDir: dir,
      router,
      ...(bundled !== undefined && { bundled }),
      telegram: {
        send: async (chatId, text, options) => {
          sent.push({ chatId, text, options });
          return [1];
        },
      },
    });
    await extensions.start();
    return { extensions, router };
  }

  it("offers tools, skill, commands, endpoints and route types once on", async () => {
    const { extensions } = await host({ probe: { greeting: "hi" } });
    expect(extensions.tools().map((tool) => tool.name)).toEqual(["probe_remember"]);
    expect(extensions.skill()).toContain("probe_remember");
    expect(extensions.telegramCommands()).toEqual([
      { name: "probe", extension: "probe", description: "Says hello.", access: "access" },
    ]);
    expect(extensions.endpoint("/probe")).toBeDefined();
    expect(extensions.appRouteType("probe-echo")).toBeDefined();
    expect(extensions.describe()).toEqual(["extension probe: on", "  greeting: hi"]);
    expect(extensions.health()).toEqual([{ extension: "probe", ok: true, message: "on" }]);
    await extensions.stop();
  });

  it("knows the route types of bundled extensions that are off, and serves its app pages", async () => {
    const bundled = new Map<string, BundledManifest>([
      ["probe", { routeTypes: { "probe-echo": { methods: ["GET"] } } }],
      ["sleepy", { routeTypes: { "sleepy-read": { methods: ["GET", "POST"] } } }],
    ]);
    const { extensions } = await host({ probe: { greeting: "hi" } }, true, bundled);
    const known = extensions.knownRouteTypes();
    // On: its own definition, which checks params.
    expect(known.get("probe-echo")?.off).toBeUndefined();
    expect(known.get("probe-echo")?.check({})).toEqual(["tag is text"]);
    // Off on this bot: known, unchecked, and marked with its extension.
    expect(known.get("sleepy-read")).toMatchObject({ methods: ["GET", "POST"], off: "sleepy" });
    expect(known.get("sleepy-read")?.check({ any: 1 })).toEqual([]);
    expect(known.has("nobody")).toBe(false);
    expect(extensions.appPage("probe", "hello")?.session).toBe(false);
    expect(extensions.appPage("probe", "nope")).toBeUndefined();
    await extensions.stop();
  });

  it("runs a tool with the caller, keeps its storage, and answers a session command", async () => {
    const { extensions } = await host({ probe: {} });
    expect(await extensions.callTool("probe_remember", { value: "x" }, CALLER)).toEqual({
      text: "kept x",
    });
    expect(await extensions.callTool("probe_remember", { value: 1 }, CALLER)).toEqual({
      text: "value is text",
      error: true,
    });
    expect(await extensions.callTool("probe_nothing", {}, CALLER)).toMatchObject({ error: true });
    expect(await extensions.runSessionCommand("probe", "last", CALLER)).toBe(
      JSON.stringify({ value: "x", by: "id-1" }),
    );
    expect(await extensions.runSessionCommand("probe", "", CALLER)).toContain(
      "/teleclaude probe last",
    );
    expect(existsSync(path.join(dir, "alpha_bot.ext", "probe", "storage.sqlite"))).toBe(true);
    await extensions.stop();
  });

  it("runs its Telegram command", async () => {
    const { extensions } = await host({ probe: { greeting: "hey" } });
    expect(
      await extensions.runTelegramCommand("probe", { chatId: 5, user: { id: 7 }, args: "there" }),
    ).toEqual({ answer: "hey, 7: there" });
    expect(
      await extensions.runTelegramCommand("other", { chatId: 5, user: { id: 7 }, args: "" }),
    ).toBeUndefined();
    await extensions.stop();
  });

  it("routes its source's events to the session, and queues them while none is attached", async () => {
    const { extensions, router } = await host({ probe: {} });
    await probe.feed?.emit({ target: "watched", at: 1000, summary: "a thing happened" });
    await probe.feed?.emit({ target: "ignored", at: 1001, summary: "nobody cares" });
    expect(delivered).toEqual([
      {
        type: "watch-event",
        watch: expect.objectContaining({ source: "probe-feed", target: "watched", route: "agent" }),
        event: { source: "probe-feed", target: "watched", at: 1000, summary: "a thing happened" },
      },
    ]);
    attached = false;
    await probe.feed?.emit({
      target: "watched",
      at: 2000,
      summary: "while away",
      data: { repo: "a/b", number: 7, summary: "not this one" },
    });
    expect(probe.feed?.queue("watched").queued).toBe(1);
    attached = true;
    await router.flushQueue();
    expect(delivered).toHaveLength(2);
    // Its typed data goes along, flat beside the common fields (which win), queued or not.
    expect((delivered[1] as WatchSessionEvent).event).toEqual({
      source: "probe-feed",
      target: "watched",
      at: 2000,
      summary: "while away",
      repo: "a/b",
      number: 7,
    });
    expect(probe.feed?.queue("watched").queued).toBe(0);
    await extensions.stop();
  });

  it("posts a deterministic watch with its buttons, and hands presses back", async () => {
    const { extensions } = await host({ probe: { route: "deterministic", chat: -100 } });
    await probe.feed?.emit({
      target: "watched",
      at: 1000,
      summary: "built",
      fields: { color: "green" },
      data: { shade: "dark" },
    });
    expect(posts).toEqual([
      {
        chatId: -100,
        text: "built (green, dark)",
        extra: [[{ text: "Ack", data: "x:probe:ack" }]],
      },
    ]);
    expect(extensionKeyboard(posts[0]?.extra as never)).toEqual({
      inline_keyboard: [[{ text: "Ack", callback_data: "x:probe:ack" }]],
    });
    const answers: (string | undefined)[] = [];
    const handled = await extensions.onPress(
      "x:probe:ack",
      { chatId: -100, messageId: 9, user: { id: 7 } },
      async (text) => void answers.push(text),
    );
    expect(handled).toBe(true);
    expect(probe.presses).toEqual(["ack"]);
    expect(answers).toEqual(["pressed ack"]);
    expect(
      await extensions.onPress(
        "w:other",
        { chatId: 1, messageId: 1, user: { id: 1 } },
        async () => {},
      ),
    ).toBe(false);
    await extensions.stop();
  });

  it("reports an extension that fails to start, and drops what it registered", async () => {
    const { extensions } = await host({ probe: { fail: true } });
    expect(extensions.tools()).toEqual([]);
    expect(extensions.endpoint("/probe")).toBeUndefined();
    expect(extensions.appRouteType("probe-echo")).toBeUndefined();
    expect(extensions.describe()).toEqual(["extension probe: off (asked to fail)"]);
    expect(extensions.health()).toEqual([
      { extension: "probe", ok: false, message: "off: asked to fail" },
    ]);
    expect(logs.some((line) => line.includes("extension.failed"))).toBe(true);
    await extensions.stop();
  });

  it("reports a config section the extension refuses, and an unknown extension", async () => {
    const { extensions } = await host({ probe: { greeting: 5 }, nothing: {} });
    expect(extensions.describe()).toEqual([
      "extension probe: off (telegram.alpha_bot.extensions.probe: greeting is text)",
      "extension nothing: off (there is no extension named nothing)",
    ]);
    await extensions.stop();
  });
});

describe("ExtensionHost: the channel to runner parts and the helpers", () => {
  let dir: string;
  let store: MessageStore;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-ext-parts-"));
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
  });

  afterEach(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  const from = { runner: "id-1", name: "front", host: "box", user: "me", owner: true, version: 1 };

  it("hands a switchboard part its runner parts, methods, events and helpers", async () => {
    const events = new Logger({ level: "warn", sinks: [] });
    const router = new EventRouter({
      store: store.watch,
      events,
      toSession: () => true,
      post: async () => {},
    });
    let sdk: ExtensionSdk | undefined;
    const heard: unknown[] = [];
    const definition: ExtensionDefinition = {
      name: "parts",
      activate: (given) => {
        sdk = given;
        given.methods.register("echo", async (input, peer) => ({ input, peer: peer.name }));
        given.on("hello", (data) => heard.push(data));
        expect(() => given.methods.register("Bad Name", async () => 1)).toThrow(/method name/);
        expect(() => given.methods.register("echo", async () => 1)).toThrow(/twice/);
      },
    };
    const channelCalls: unknown[][] = [];
    const asks: unknown[][] = [];
    const extensions = new ExtensionHost({
      bot: { name: "alpha_bot", ownerId: 1001, fileKey: "alpha_bot" },
      sections: parseExtensionSections({ parts: {} }, "telegram.alpha_bot.extensions"),
      load: async () => definition,
      events,
      dataDir: dir,
      router,
      telegram: { send: async () => [1] },
      runners: () => ({
        peers: (extension) => (extension === "parts" ? [from] : []),
        call: async (...args) => {
          channelCalls.push(args);
          return "pong";
        },
        emit: (...args) => void channelCalls.push(["emit", ...args]),
      }),
      ask: async (...args) => {
        asks.push(args);
        return { text: "answer" };
      },
    });
    await extensions.start();
    const head = extensions.partsHead();
    expect(head.has("parts")).toBe(true);
    expect(head.has("other")).toBe(false);
    expect(await head.call("parts", "echo", { a: 1 }, from)).toEqual({
      input: { a: 1 },
      peer: "front",
    });
    await expect(head.call("parts", "nope", null, from)).rejects.toMatchObject({
      code: "unknown-method",
    });
    head.event("parts", "hello", 1, from);
    head.event("parts", "other", 2, from);
    expect(heard).toEqual([1]);
    expect(sdk?.runners.list()).toEqual([from]);
    expect(await sdk?.runners.call("id-1", "ping", {})).toBe("pong");
    sdk?.runners.emit("merged", { n: 1 });
    expect(channelCalls).toEqual([
      ["parts", "id-1", "ping", {}, undefined],
      ["emit", "parts", "merged", { n: 1 }, undefined],
    ]);
    expect(await sdk?.helpers.ask({ task: "t", data: { title: "x" }, timeoutMs: 8000 })).toEqual({
      text: "answer",
    });
    expect(asks).toEqual([["parts", { task: "t", data: { title: "x" }, timeoutMs: 8000 }]]);
    await expect(sdk?.helpers.ask({ task: "t", timeoutMs: 120_000 })).rejects.toThrow(/timeoutMs/);
    await extensions.stop();
  });
});

describe("extension app route types", () => {
  const routeTypes = new Map([
    [
      "probe-echo",
      {
        check: (params: Record<string, unknown>) =>
          typeof params.tag === "string" ? [] : ["tag is text"],
      },
    ],
  ]);

  it("accepts a route of a registered type and checks its params", () => {
    const parsed = parseAppSpec(
      { routes: { echo: { handler: { type: "probe-echo", tag: "a" } } } },
      { id: "demo", title: "Demo", access: "owner" },
      { folder: "demo", now: 0, allowPublic: false, routeTypes },
    );
    expect("errors" in parsed ? parsed.errors : parsed.routes.echo?.handler).toEqual({
      type: "extension",
      routeType: "probe-echo",
      params: { tag: "a" },
    });
    const bad = parseAppSpec(
      { routes: { echo: { handler: { type: "probe-echo", tag: 1 } } } },
      { id: "demo", title: "Demo", access: "owner" },
      { folder: "demo", now: 0, allowPublic: false, routeTypes },
    );
    expect("errors" in bad && bad.errors.join(" ")).toContain("tag is text");
  });

  it("refuses a type no extension registered", () => {
    const parsed = parseAppSpec(
      { routes: { echo: { handler: { type: "probe-echo", tag: "a" } } } },
      { id: "demo", title: "Demo", access: "owner" },
      { folder: "demo", now: 0, allowPublic: false },
    );
    expect("errors" in parsed).toBe(true);
  });
});
