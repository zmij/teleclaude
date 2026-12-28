import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
  ButtonPress,
  Caller,
  EnvoyPeerAction,
  ExtensionDefinition,
  ExtensionSdk,
  ModerationAction,
  ScreenAnswer,
  ScreenInput,
  ScreenMark,
  SendOptions,
} from "../src/extension-sdk/index.js";
import { parseAppSpec } from "../src/shared/apps.js";
import { ConfigError, parseConfig, parseExtensionSections } from "../src/shared/config.js";
import { parseRequest } from "../src/shared/protocol.js";
import { Logger } from "../src/shared/telemetry/logger.js";
import { MetricsRegistry } from "../src/shared/telemetry/metrics.js";
import { type SpanRecord, Tracer } from "../src/shared/telemetry/traces.js";
import type { WatchBacklogEvent, WatchSessionEvent } from "../src/shared/watch.js";
import { EventRouter } from "../src/switchboard/event-router.js";
import {
  type BundledManifest,
  boundedAttributes,
  ExtensionHost,
  type ExtensionHostDeps,
  extensionKeyboard,
  type PressedMessageEdit,
  readHistory,
  withExtensionPaths,
  withPathManifests,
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

describe("extensions from a folder the owner names (extension-paths)", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-ext-path-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("loads a named extension from its folder's index.mjs, the others as before", async () => {
    const folder = path.join(dir, "mine");
    await mkdir(folder);
    await writeFile(
      path.join(folder, "index.mjs"),
      'export default { name: "mine", activate() {} };\n',
    );
    const bundled: string[] = [];
    const load = withExtensionPaths(new Map([["mine", folder]]), async (name) => {
      bundled.push(name);
      return undefined;
    });
    expect((await load("mine"))?.name).toBe("mine");
    expect(await load("other")).toBeUndefined();
    expect(bundled).toEqual(["other"]);
  });

  it("refuses a folder without its module, or one exporting no extension", async () => {
    const empty = path.join(dir, "empty");
    const wrong = path.join(dir, "wrong");
    await mkdir(empty);
    await mkdir(wrong);
    await writeFile(path.join(wrong, "index.mjs"), "export default 42;\n");
    const load = withExtensionPaths(
      new Map([
        ["empty", empty],
        ["wrong", wrong],
      ]),
      async () => probeExtension as unknown as ExtensionDefinition,
    );
    await expect(load("empty")).rejects.toThrow(
      /index\.mjs is not there \(extension-paths\.empty\)/,
    );
    await expect(load("wrong")).rejects.toThrow(/exports no extension/);
  });

  it("reads a named folder's route types over a bundled extension's", async () => {
    const folder = path.join(dir, "probe");
    await mkdir(folder);
    await writeFile(
      path.join(folder, "extension.json"),
      JSON.stringify({ routeTypes: { mine: { methods: ["GET"] } } }),
    );
    const bundled = new Map<string, BundledManifest>([
      ["probe", { routeTypes: { probe: {} } }],
      ["github", { routeTypes: { github: {} } }],
    ]);
    const manifests = withPathManifests(
      new Map([
        ["probe", folder],
        ["bare", path.join(dir, "bare")],
      ]),
      bundled,
    );
    expect(manifests.get("probe")).toEqual({ routeTypes: { mine: { methods: ["GET"] } } });
    expect(manifests.get("github")).toEqual({ routeTypes: { github: {} } });
    expect(manifests.has("bare")).toBe(false);
    expect(withPathManifests(undefined, bundled)).toBe(bundled);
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
  let followed: { source: string; target: string; type: string; data: unknown }[];

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-ext-"));
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    logs = [];
    delivered = [];
    posts = [];
    sent = [];
    attached = true;
    followed = [];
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
      apps: () => ({
        push: () => {},
        notify: async () => {},
        get: () => undefined,
        canOpen: async () => false,
        directLink: () => undefined,
        follow: (source, target, event) => followed.push({ source, target, ...event }),
      }),
    });
    await extensions.start();
    return { extensions, router };
  }

  const APP = {
    id: "board",
    title: "Board",
    mountPath: "/tlc/board/",
    url: "https://example.test/tlc/board/",
    isolation: "path" as const,
  };

  function methodRequest(params: Record<string, unknown>, method: "GET" | "POST", body?: unknown) {
    return {
      app: APP,
      route: { name: "call", params },
      method,
      path: [],
      query: new URLSearchParams("repo=a/b&kind=pr"),
      headers: {},
      ...(body !== undefined && { body }),
      person: { userId: 1001 },
    };
  }

  it("calls an extension's app methods through the core's method route type", async () => {
    const { extensions } = await host({ probe: {} });
    const type = extensions.appRouteType("method");
    expect(type?.methods).toEqual(["POST", "GET"]);
    expect(extensions.knownRouteTypes().has("method")).toBe(true);
    expect(type?.check({ extension: "probe", method: "echo" })).toEqual([]);
    expect(type?.check({ extension: "Probe", method: "echo", extra: 1 })).toEqual([
      "unknown extra (type, extension, method)",
      "extension must name an extension",
    ]);
    // POST: the JSON body is the input; the caller says which app and who.
    expect(
      await type?.handle(methodRequest({ extension: "probe", method: "echo" }, "POST", { n: 1 })),
    ).toEqual({ status: 200, json: { input: { n: 1 }, app: "board", user: 1001 } });
    // GET: the query, as strings.
    expect(
      await type?.handle(methodRequest({ extension: "probe", method: "echo" }, "GET")),
    ).toMatchObject({ status: 200, json: { input: { repo: "a/b", kind: "pr" } } });
    expect(
      await type?.handle(methodRequest({ extension: "probe", method: "nope" }, "POST")),
    ).toMatchObject({ status: 404 });
    expect(
      await type?.handle(methodRequest({ extension: "sleepy", method: "echo" }, "POST")),
    ).toMatchObject({ status: 503 });
    // A throw is the route's failure (the server answers 500, the detail only in its log).
    await expect(
      type?.handle(methodRequest({ extension: "probe", method: "broken" }, "POST")),
    ).rejects.toThrow("inside detail");
    await extensions.stop();
  });

  it("hands its source's events to the apps that follow the source", async () => {
    const { extensions } = await host({ probe: {} });
    await probe.feed?.emit({
      target: "watched",
      at: 1000,
      summary: "a thing happened",
      url: "https://example.test/1",
      data: { number: 1 },
    });
    expect(followed).toEqual([
      {
        source: "probe-feed",
        target: "watched",
        type: "source.probe-feed",
        data: {
          source: "probe-feed",
          target: "watched",
          at: 1000,
          summary: "a thing happened",
          url: "https://example.test/1",
          data: { number: 1 },
        },
      },
    ]);
    await extensions.stop();
  });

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

  it("names the session a watch is held by, by its identity, and refuses a muddled watch", async () => {
    const { extensions } = await host({ probe: {} });
    await probe.feed?.emit({ target: "mine", at: 1000, summary: "for one session" });
    await probe.feed?.emit({ target: "muddled", at: 1001, summary: "for whom?" });
    expect(delivered).toEqual([
      {
        type: "watch-event",
        watch: expect.objectContaining({ target: "mine", route: "agent", identity: "id-9" }),
        event: { source: "probe-feed", target: "mine", at: 1000, summary: "for one session" },
      },
    ]);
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

  it("edits the pressed message as a press answers, and logs an edit that fails", async () => {
    const { extensions } = await host({ probe: {} });
    const answers: (string | undefined)[] = [];
    const edits: PressedMessageEdit[] = [];
    const press = (data: string, edit?: (change: PressedMessageEdit) => Promise<void>) =>
      extensions.onPress(
        `x:probe:${data}`,
        { chatId: -100, messageId: 9, user: { id: 7 } },
        async (text) => void answers.push(text),
        undefined,
        edit,
      );
    const record = async (change: PressedMessageEdit) => void edits.push(change);
    expect(await press("answer", record)).toBe(true);
    expect(await press("close", record)).toBe(true);
    // A press that edits nothing leaves the message alone.
    expect(await press("ack", record)).toBe(true);
    expect(edits).toEqual([
      {
        text: "answered",
        keyboard: { inline_keyboard: [[{ text: "Undo", callback_data: "x:probe:undo" }]] },
      },
      // No text: the text stays; no buttons: they all go.
      { keyboard: { inline_keyboard: [] } },
    ]);
    expect(answers).toEqual(["pressed answer", "pressed close", "pressed ack"]);
    // A failed edit is logged, and the toast still answers.
    expect(
      await press("answer", async () => {
        throw new Error("message to edit not found");
      }),
    ).toBe(true);
    expect(answers.at(-1)).toBe("pressed answer");
    expect(
      logs.some(
        (line) =>
          line.includes("extension.press_edit_failed") &&
          line.includes("message to edit not found"),
      ),
    ).toBe(true);
    // A host that can't edit logs that too, and still answers.
    expect(await press("close")).toBe(true);
    expect(answers.at(-1)).toBe("pressed close");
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
    // Side work goes without a deadline.
    expect(await sdk?.helpers.ask({ task: "s", side: true })).toEqual({ text: "answer" });
    expect(asks.at(-1)).toEqual(["parts", { task: "s", side: true }]);
    await extensions.stop();
  });

  it("hands an extension's permission checks to the switchboard, checked first", async () => {
    const events = new Logger({ level: "warn", sinks: [] });
    const router = new EventRouter({
      store: store.watch,
      events,
      toSession: () => true,
      post: async () => {},
    });
    let sdk: ExtensionSdk | undefined;
    const checks: unknown[][] = [];
    const extensions = new ExtensionHost({
      bot: { name: "alpha_bot", ownerId: 1001, fileKey: "alpha_bot" },
      sections: parseExtensionSections({ images: {} }, "telegram.alpha_bot.extensions"),
      load: async () => ({
        name: "images",
        activate: (given) => {
          sdk = given;
        },
      }),
      events,
      dataDir: dir,
      router,
      telegram: { send: async () => [1] },
      permissions: async (...args) => {
        checks.push(args);
        return { outcome: "allowed", reason: "config", text: "allowed", for: "Ann (5)" };
      },
    });
    await extensions.start();
    const caller = { identity: "id-1", roles: [], maySendTo: () => false };
    const request = {
      capability: "images.generate",
      attribution: { session: caller },
      ask: { what: "🎨 Image", details: ["1 image"], preview: "A harbour" },
      timeoutMs: 60_000,
    };
    expect(await sdk?.permissions.check(request)).toMatchObject({ outcome: "allowed" });
    expect(checks).toEqual([["images", request]]);
    const app = { id: "board", title: "Board", mountPath: "/b/", url: "https://x/b/" };
    await sdk?.permissions.check({
      capability: "images.generate",
      attribution: { app: { app: { ...app, isolation: "path" }, person: { userId: 5 } } },
      ask: { what: "🎨 Image" },
    });
    expect(checks).toHaveLength(2);
    // Malformed checks never reach the switchboard.
    await expect(sdk?.permissions.check({ ...request, attribution: {} as never })).rejects.toThrow(
      /names the session's caller or the app's call/,
    );
    await expect(sdk?.permissions.check({ ...request, ask: { what: "" } })).rejects.toThrow(
      /ask has what/,
    );
    await expect(sdk?.permissions.check({ ...request, timeoutMs: -1 })).rejects.toThrow(
      /timeoutMs/,
    );
    expect(checks).toHaveLength(2);
    await extensions.stop();
  });

  it("tells only the extensions that observe what the bot sees, a throw going no further", async () => {
    const events = new Logger({ level: "warn", sinks: [] });
    const router = new EventRouter({
      store: store.watch,
      events,
      toSession: () => true,
      post: async () => {},
    });
    const seen: string[] = [];
    const definitions: Record<string, ExtensionDefinition> = {
      quiet: { name: "quiet", activate: () => {} },
      noting: {
        name: "noting",
        activate: (sdk) => {
          sdk.observe.on(() => {
            throw new Error("broken");
          });
          sdk.observe.on((event) => seen.push(event.type));
        },
      },
    };
    const host = (names: Record<string, unknown>) =>
      new ExtensionHost({
        bot: { name: "alpha_bot", ownerId: 1001, fileKey: "alpha_bot" },
        sections: parseExtensionSections(names, "telegram.alpha_bot.extensions"),
        load: async (name) => definitions[name],
        events,
        dataDir: dir,
        router,
        telegram: { send: async () => [1] },
      });
    const quiet = host({ quiet: {} });
    await quiet.start();
    expect(quiet.observed).toBe(false);
    const noting = host({ quiet: {}, noting: {} });
    await noting.start();
    expect(noting.observed).toBe(true);
    noting.observe({ type: "topic-closed", chatId: -1, threadId: 2, at: 3 });
    expect(seen).toEqual(["topic-closed"]);
    await quiet.stop();
    await noting.stop();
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

describe("ExtensionHost: the settings API (docs/design/extensions.md#editing-settings)", () => {
  let dir: string;
  let store: MessageStore;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-ext-settings-"));
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
  });

  afterEach(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  /** An extension that edits its `limit` (a number) and may set a role's github-app. */
  async function start(
    editable = true,
    extra: Partial<ConstructorParameters<typeof ExtensionHost>[0]> = {},
  ) {
    let sdk: ExtensionSdk<{ limit?: number }> | undefined;
    const definition: ExtensionDefinition<{ limit?: number }> = {
      name: "keeper",
      coreSettings: ["roles.*.github-app"],
      parseConfig: (section) => {
        const value = (section ?? {}) as { limit?: unknown };
        if (value.limit !== undefined && typeof value.limit !== "number") {
          throw new Error("limit must be a number");
        }
        return value as { limit?: number };
      },
      activate: (given) => {
        sdk = given;
      },
    };
    const written: { path: readonly string[]; value?: unknown }[][] = [];
    let reloads = 0;
    const events = new Logger({ level: "warn", sinks: [] });
    const host = new ExtensionHost({
      bot: { name: "alpha_bot", ownerId: 1001, fileKey: "alpha_bot" },
      sections: parseExtensionSections({ keeper: { limit: 1 } }, "telegram.alpha_bot.extensions"),
      load: async () => definition as unknown as ExtensionDefinition,
      events,
      dataDir: dir,
      router: new EventRouter({
        store: store.watch,
        events,
        toSession: () => true,
        staleAfterMs: () => 0,
        post: async () => {},
        now: () => Date.now(),
      }),
      telegram: { send: async () => [1] },
      reloadConfig: async () => {
        reloads++;
        return { unchanged: false, applied: ["extensions.keeper"], restart: [] };
      },
      ...(editable && {
        editSettings: async (edits, check) => {
          // The section as the edits leave it, as the config's parser would give it.
          const limit = edits.find((edit) => edit.path.join(".") === "extensions.keeper.limit");
          check({
            extensions: [
              {
                name: "keeper",
                value: { limit: limit === undefined ? 1 : limit.value },
                where: "config: telegram.alpha_bot.extensions.keeper",
              },
            ],
          } as never);
          written.push(edits.map((edit) => ({ path: edit.path, value: edit.value })));
          return { files: ["/config.yaml"], backups: ["/config.yaml.bak"] };
        },
      }),
      ...extra,
    });
    await host.start();
    if (sdk === undefined) {
      throw new Error("not activated");
    }
    return { host, sdk, written, reloads: () => reloads };
  }

  const ADMIN = { ...CALLER, roles: ["admin"], settings: true };

  it("refuses a member lookup where the switchboard gives none", async () => {
    const { sdk } = await start();
    await expect(sdk.telegram.member(-100, 5)).rejects.toThrow(/can't look up group members/);
  });

  it("edits the extension's own section and its allowed core keys for a settings role, then reloads", async () => {
    const { host, sdk, written, reloads } = await start();
    const outcome = await sdk.settings.edit(ADMIN, [
      { path: ["limit"], value: 5 },
      { scope: "core", path: ["roles", "dev", "github-app"], value: "slave" },
    ]);
    expect(outcome).toEqual({
      files: ["/config.yaml"],
      backups: ["/config.yaml.bak"],
      reload: { unchanged: false, applied: ["extensions.keeper"], restart: [] },
    });
    expect(written).toEqual([
      [
        { path: ["extensions", "keeper", "limit"], value: 5 },
        { path: ["roles", "dev", "github-app"], value: "slave" },
      ],
    ]);
    expect(reloads()).toBe(1);
    // The owner's own word needs no role.
    await sdk.settings.edit("owner", [{ path: ["limit"], value: 6 }]);
    expect(written).toHaveLength(2);
    await host.stop();
  });

  it("refuses a session without a settings role, a core key not allowed, and an invalid section", async () => {
    const { host, sdk, written, reloads } = await start();
    await expect(sdk.settings.edit(CALLER, [{ path: ["limit"], value: 5 }])).rejects.toThrow(
      /none of its roles has settings: true/,
    );
    await expect(
      sdk.settings.edit(ADMIN, [
        { scope: "core", path: ["roles", "dev", "settings"], value: true },
      ]),
    ).rejects.toThrow(
      /may not edit roles\.dev\.settings \(its core settings: roles\.\*\.github-app\)/,
    );
    await expect(sdk.settings.edit(ADMIN, [{ path: ["limit"], value: "many" }])).rejects.toThrow(
      /limit must be a number/,
    );
    // Where extensions load from is the owner's alone, whatever an extension declares.
    await expect(
      sdk.settings.edit("owner", [
        { scope: "core", path: ["extension-paths", "keeper"], value: "/tmp/x" },
      ]),
    ).rejects.toThrow(/extension-paths is the owner's alone/);
    expect(written).toEqual([]);
    expect(reloads()).toBe(0);
    await host.stop();
  });

  it("refuses a settings tool to a caller without a settings role, and where nothing can be edited", async () => {
    const { host, sdk } = await start(false);
    sdk.tools.register({
      name: "tune",
      settings: true,
      description: "Tunes the limit.",
      handle: async (_input, caller) => {
        await sdk.settings.edit(caller, [{ path: ["limit"], value: 2 }]);
        return { text: "tuned" };
      },
    });
    expect(host.settingsTool("keeper_tune")).toBe(true);
    expect(await host.callTool("keeper_tune", {}, CALLER)).toMatchObject({ error: true });
    expect(await host.callTool("keeper_tune", {}, ADMIN)).toMatchObject({
      error: true,
      text: expect.stringContaining("can't be edited here"),
    });
    await host.stop();
  });

  it("refuses an owner-only tool and session command to the others before their handlers run", async () => {
    const { host, sdk } = await start();
    const ran: string[] = [];
    sdk.tools.register({
      name: "mint",
      owner: true,
      description: "Acts for the owner.",
      handle: async () => {
        ran.push("tool");
        return { text: "minted" };
      },
    });
    sdk.commands.session({
      name: "reset",
      owner: true,
      description: "Resets for the owner.",
      handle: async () => {
        ran.push("command");
        return "reset";
      },
    });
    sdk.commands.session({ name: "show", description: "Shows.", handle: async () => "shown" });
    expect(host.ownerTool("keeper_mint")).toBe(true);
    expect(host.ownerTool("keeper_tune")).toBe(false);
    // A settings role is no owner.
    for (const caller of [CALLER, ADMIN, { ...CALLER, owner: false, sandbox: true }]) {
      expect(await host.callTool("keeper_mint", {}, caller)).toEqual({
        text: expect.stringContaining("keeper_mint acts for the owner: only for the owner's own"),
        error: true,
      });
      expect(await host.runSessionCommand("keeper", "reset", caller)).toMatch(
        /^keeper reset acts for the owner/,
      );
      const help = await host.runSessionCommand("keeper", "", caller);
      expect(help).toContain("/teleclaude keeper show");
      expect(help).not.toContain("reset");
    }
    expect(ran).toEqual([]);
    const owner = { ...CALLER, owner: true };
    expect(await host.callTool("keeper_mint", {}, owner)).toEqual({ text: "minted" });
    expect(await host.runSessionCommand("keeper", "reset", owner)).toBe("reset");
    expect(await host.runSessionCommand("keeper", "", owner)).toContain("/teleclaude keeper reset");
    expect(ran).toEqual(["tool", "command"]);
    await host.stop();
  });

  it("gives the secretary role's tools to its holders only, and their report and block to the call being handled", async () => {
    const asked: { extension: string; session: unknown; action: unknown }[] = [];
    const { host, sdk } = await start(true, {
      envoy: {
        status: async () => ({ linked: false }),
        peerAction: async () => ({ status: "refused", summary: "no" }),
        session: async (extension, session, action) => {
          asked.push({ extension, session, action });
          return { status: "done", summary: "done", actionId: 5 };
        },
      },
    });
    const ran: string[] = [];
    let kept: Caller | undefined;
    sdk.tools.register({
      name: "block",
      secretary: true,
      description: "Reports and blocks.",
      handle: async (_input, caller) => {
        ran.push(caller.identity);
        kept = caller;
        // The extension changing its caller doesn't change what the core recorded.
        caller.identity = "someone-else";
        const outcome = await sdk.envoy.sessionAction(caller, {
          chatId: 7,
          actions: ["report-spam", "block"],
        });
        return { text: outcome.status };
      },
    });
    expect(host.secretaryTool("keeper_block")).toBe(true);
    expect(host.secretaryTool("keeper_tune")).toBe(false);
    for (const caller of [CALLER, ADMIN, { ...CALLER, owner: true }]) {
      expect(await host.callTool("keeper_block", {}, caller)).toEqual({
        text: "keeper_block is the secretary role's: only for a session holding it",
        error: true,
      });
    }
    expect(ran).toEqual([]);
    const secretary = { ...CALLER, roles: ["secretary"], secretary: true };
    expect(await host.callTool("keeper_block", {}, secretary)).toEqual({ text: "done" });
    expect(asked).toEqual([
      {
        extension: "keeper",
        session: { identity: "id-1", name: "main" },
        action: { chatId: 7, actions: ["report-spam", "block"] },
      },
    ]);
    // Outside the call, or for a caller it never had, nothing goes.
    await expect(
      sdk.envoy.sessionAction(kept as Caller, { chatId: 7, actions: ["block"] }),
    ).rejects.toThrow(/the tool call being handled/);
    await expect(
      sdk.envoy.sessionAction(secretary, { chatId: 7, actions: ["block"] }),
    ).rejects.toThrow(/the tool call being handled/);
    expect(asked).toHaveLength(1);
    await host.stop();
  });
});

describe("sdk.history (docs/design/extensions.md#reading-the-stored-history)", () => {
  it("reads the store back as observe would have told it, never a stranger's message", () => {
    const rows = [
      {
        seq: 1,
        chatId: -5,
        chatType: "supergroup",
        threadId: 3,
        messageId: 10,
        at: 1000,
        senderId: 7,
        senderName: "Ann",
        text: "for the bot",
        action: "forward",
      },
      {
        seq: 2,
        chatId: -5,
        chatType: "supergroup",
        messageId: 11,
        at: 1001,
        senderId: 8,
        text: "a stranger",
        action: "ignore",
      },
      {
        seq: 3,
        chatId: -5,
        chatType: "supergroup",
        messageId: 12,
        at: 1002,
        senderId: 7,
        text: "watched",
        action: "tagged",
        forwarded: true,
      },
      {
        seq: 4,
        chatId: -5,
        messageId: 13,
        at: 1003,
        text: "a session's",
        action: "sent",
        sentBy: "session a",
      },
      {
        seq: 5,
        chatId: -5,
        messageId: 14,
        at: 1004,
        text: "a notice",
        action: "sent",
        sentBy: "switchboard",
      },
      {
        seq: 6,
        chatId: -5,
        chatType: "supergroup",
        messageId: 15,
        at: 1005,
        senderId: 1,
        text: "the owner's chatter",
        action: "ignore",
      },
    ];
    const queries: unknown[] = [];
    const messages = readHistory(
      {
        bot: { name: "b", ownerId: 1, fileKey: "b" },
        hasAccess: (id) => id === 7,
        history: (query) => {
          queries.push(query);
          return rows;
        },
      },
      { since: 500, chats: [-5], limit: 10 },
    );
    expect(queries).toEqual([
      {
        since: 500,
        until: undefined,
        chats: [-5],
        excludeChats: undefined,
        after: undefined,
        limit: 10,
      },
    ]);
    expect(messages.map((m) => [m.text, m.via, m.switchboard ?? false])).toEqual([
      ["for the bot", "addressed", false],
      ["watched", "watch", false],
      ["a session's", "own", false],
      ["a notice", "own", true],
      ["the owner's chatter", "other", false],
    ]);
    expect(messages[0]).toMatchObject({
      cursor: { chatId: -5, threadId: 3, at: 1000, seq: 1 },
      threadId: 3,
      from: { id: 7, name: "Ann" },
    });
    expect(messages[1]?.forwarded).toBe(true);
    expect(messages[2]?.from).toEqual({ id: 0, name: "the bot", bot: true });
    expect(readHistory({ bot: { name: "b", ownerId: 1, fileKey: "b" } }, { limit: 5 })).toEqual([]);
  });
});

describe("ExtensionHost: screening, metrics and spans (docs/design/spam-filter.md)", () => {
  let dir: string;
  let store: MessageStore;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-ext-screen-"));
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
  });

  afterEach(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  const input = {
    kind: "message",
    message: {
      type: "message",
      chatId: -100,
      chatType: "supergroup",
      messageId: 7,
      at: 1,
      from: { id: 5, name: "Five" },
      kind: "text",
      text: "win",
      via: "other",
    },
    access: false,
    stranger: false,
  } as unknown as ScreenInput;

  async function host(
    definitions: Record<string, ExtensionDefinition>,
    logs: string[] = [],
    moderation?: ExtensionHostDeps["moderation"],
    more: Partial<Pick<ExtensionHostDeps, "envoy" | "now">> = {},
  ) {
    const events = new Logger({ level: "debug", sinks: [(r) => logs.push(JSON.stringify(r))] });
    const router = new EventRouter({
      store: store.watch,
      events,
      toSession: () => true,
      post: async () => {},
    });
    const registry = new MetricsRegistry();
    const spans: SpanRecord[] = [];
    const marks: unknown[] = [];
    const extensions = new ExtensionHost({
      bot: { name: "alpha_bot", ownerId: 1001, fileKey: "alpha_bot" },
      sections: parseExtensionSections(
        Object.fromEntries(Object.keys(definitions).map((name) => [name, {}])),
        "telegram.alpha_bot.extensions",
      ),
      load: async (name) => definitions[name],
      events,
      dataDir: dir,
      router,
      telegram: { send: async () => [1] },
      telemetry: { registry, tracer: new Tracer({ enabled: true, sink: (s) => spans.push(s) }) },
      screenMark: (target, mark) => {
        marks.push({ target, mark });
        return { found: true };
      },
      ...(moderation !== undefined && { moderation }),
      ...more,
    });
    await extensions.start();
    return { extensions, registry, spans, marks };
  }

  it("lets only the screener act, and only while one of its presses is handled", async () => {
    const acted: unknown[] = [];
    let sdk: ExtensionSdk | undefined;
    let other: ExtensionSdk | undefined;
    let held: ButtonPress | undefined;
    const action: ModerationAction = { kind: "delete", chatId: -100, senderId: 5, messageIds: [7] };
    const { extensions } = await host(
      {
        screener: {
          name: "screener",
          activate: (given) => {
            sdk = given;
            given.screen.on(() => undefined);
            given.buttons.onPress(async (press) => {
              held = press;
              const outcome = await given.moderation.act(press, action);
              return { toast: outcome.summary };
            });
          },
        },
        other: {
          name: "other",
          activate: (given) => {
            other = given;
          },
        },
      },
      [],
      {
        rights: async () => ({ status: "administrator", rights: [], type: "supergroup" }),
        act: async (extension, press, asked) => {
          acted.push({ extension, user: press.user.id, data: press.data, asked });
          return { status: "done", summary: "deleted 1 message(s)" };
        },
      },
    );
    const answers: (string | undefined)[] = [];
    await extensions.onPress(
      "x:screener:s:flag:y:d",
      { chatId: 1001, messageId: 9, user: { id: 1001 } },
      async (text) => void answers.push(text),
    );
    expect(answers).toEqual(["deleted 1 message(s)"]);
    expect(acted).toEqual([
      { extension: "screener", user: 1001, data: "s:flag:y:d", asked: action },
    ]);
    // Not a press, nor one already handled, nor another extension's.
    const forged = { data: "s:flag:y:d", chatId: 1001, messageId: 9, user: { id: 1001 } };
    await expect(sdk?.moderation.act(forged, action)).rejects.toThrow(/the press being handled/);
    await expect(sdk?.moderation.act(held as ButtonPress, action)).rejects.toThrow(
      /the press being handled/,
    );
    await expect(other?.moderation.act(forged, action)).rejects.toThrow(/not the bot's screener/);
    await expect(other?.moderation.rights(-100)).rejects.toThrow(/not the bot's screener/);
    expect(await sdk?.moderation.rights(-100)).toEqual({
      status: "administrator",
      rights: [],
      type: "supergroup",
    });
    expect(acted).toHaveLength(1);
    await extensions.stop();
  });

  it("passes a block and report on only from the screener's press, once, as the core saw it", async () => {
    const asked: unknown[] = [];
    let sdk: ExtensionSdk | undefined;
    let other: ExtensionSdk | undefined;
    let held: ButtonPress | undefined;
    const action: EnvoyPeerAction = {
      chatId: 5,
      messageIds: [7],
      actions: ["report-spam", "block"],
    };
    const { extensions } = await host(
      {
        screener: {
          name: "screener",
          activate: (given) => {
            sdk = given;
            given.screen.on(() => undefined);
            given.buttons.onPress(async (press) => {
              held = press;
              // A press the extension changes can't change who pressed.
              (press.user as { id: number }).id = 1001;
              const first = given.envoy.peerAction(press, action);
              const second = given.envoy.peerAction(press, action);
              const [a, b] = await Promise.all([first, second]);
              return { toast: `${a.summary} / ${b.summary}` };
            });
          },
        },
        other: {
          name: "other",
          activate: (given) => {
            other = given;
          },
        },
      },
      [],
      undefined,
      {
        now: () => 50_000,
        envoy: {
          status: async () => ({ account: "me", linked: true, state: "logged-in" }),
          peerAction: async (extension, press, given) => {
            asked.push({ extension, press, given });
            return { status: "done", summary: "blocked" };
          },
        },
      },
    );
    const answers: (string | undefined)[] = [];
    await extensions.onPress(
      "x:screener:s:flag:y:k",
      { chatId: 1001, messageId: 9, user: { id: 2002 } },
      async (text) => void answers.push(text),
      undefined,
      undefined,
      "cb-1",
    );
    expect(answers).toEqual(["blocked / this press was answered already"]);
    expect(asked).toEqual([
      {
        extension: "screener",
        press: { id: "cb-1", userId: 2002, at: 50_000 },
        given: action,
      },
    ]);
    // Not a press, nor one already handled, nor another extension's, nor one with no record.
    const forged = { data: "s:flag:y:k", chatId: 1001, messageId: 9, user: { id: 1001 } };
    await expect(sdk?.envoy.peerAction(forged, action)).rejects.toThrow(/the press being handled/);
    await expect(sdk?.envoy.peerAction(held as ButtonPress, action)).rejects.toThrow(
      /the press being handled/,
    );
    await expect(other?.envoy.peerAction(forged, action)).rejects.toThrow(/not the bot's screener/);
    await expect(other?.envoy.status()).rejects.toThrow(/not the bot's screener/);
    expect(await sdk?.envoy.status()).toEqual({ account: "me", linked: true, state: "logged-in" });
    const toasts: (string | undefined)[] = [];
    await extensions.onPress(
      "x:screener:s:flag:y:k",
      { chatId: 1001, messageId: 9, user: { id: 1001 } },
      async (text) => void toasts.push(text),
    );
    // Without the core's record of the callback the press asks nothing.
    expect(toasts).toEqual([undefined]);
    expect(asked).toHaveLength(1);
    await extensions.stop();
  });

  it("passes an automatic report and block on only from the screener (sure-spam: auto)", async () => {
    const asked: unknown[] = [];
    let sdk: ExtensionSdk | undefined;
    let other: ExtensionSdk | undefined;
    const action: EnvoyPeerAction = {
      chatId: 5,
      messageIds: [7],
      actions: ["report-spam", "block"],
    };
    const { extensions } = await host(
      {
        screener: {
          name: "screener",
          activate: (given) => {
            sdk = given;
            given.screen.on(() => undefined);
          },
        },
        other: {
          name: "other",
          activate: (given) => {
            other = given;
          },
        },
      },
      [],
      undefined,
      {
        envoy: {
          status: async () => ({ linked: false }),
          peerAction: async () => ({ status: "refused", summary: "no" }),
          auto: async (extension, given) => {
            asked.push({ extension, given });
            return { status: "done", summary: "blocked" };
          },
        },
      },
    );
    expect(await sdk?.envoy.autoBlock(action)).toEqual({ status: "done", summary: "blocked" });
    await expect(other?.envoy.autoBlock(action)).rejects.toThrow(/not the bot's screener/);
    expect(asked).toEqual([{ extension: "screener", given: action }]);
    await extensions.stop();
  });

  it("takes one screener per bot, and its checked answers", async () => {
    let answer: unknown = { verdict: "spam", score: 0.9, hold: true };
    let sdk: ExtensionSdk | undefined;
    const logs: string[] = [];
    const { extensions, marks } = await host(
      {
        first: {
          name: "first",
          activate: (given) => {
            sdk = given;
            given.screen.on(() => {
              if (answer === "throw") {
                throw new Error("broken");
              }
              return answer as ScreenAnswer;
            });
          },
        },
        second: { name: "second", activate: (given) => given.screen.on(() => undefined) },
      },
      logs,
    );
    expect(extensions.screening).toBe(true);
    expect(logs.join("\n")).toMatch(/one screener per bot/);
    // No covers handler: it covers every place.
    expect(extensions.screenCovers({ path: "bot", chatId: -100, chatType: "supergroup" })).toBe(
      true,
    );
    expect(extensions.screen(input)).toEqual({ verdict: "spam", score: 0.9, hold: true });
    answer = { verdict: "clean", score: 0.1, hold: false };
    expect(extensions.screen(input)).toEqual({ verdict: "clean", score: 0.1 });
    answer = { verdict: "nonsense", score: 2 };
    expect(extensions.screen(input)).toBeUndefined();
    answer = "throw";
    expect(extensions.screen(input)).toBeUndefined();
    expect(logs.filter((line) => line.includes("extension.screen_failed"))).toHaveLength(2);

    expect(sdk?.screen.mark({ chatId: -100, messageId: 7 }, { verdict: "spam", score: 1 })).toEqual(
      { found: true },
    );
    expect(marks).toHaveLength(1);
    expect(() =>
      sdk?.screen.mark({ chatId: -100, messageId: 7 }, { verdict: "odd" } as never),
    ).toThrow(/valid mark/);
    await extensions.stop();
  });

  it("names an extension's metrics under its own prefix, with bounded attributes, and spans", async () => {
    let sdk: ExtensionSdk | undefined;
    const { extensions, registry, spans } = await host({
      meter: {
        name: "meter",
        activate: (given) => {
          sdk = given;
        },
      },
    });
    expect(() => sdk?.metrics.counter({ name: "teleclaude.other.x", description: "x" })).toThrow(
      /teleclaude\.meter\./,
    );
    const counter = sdk?.metrics.counter({
      name: "teleclaude.meter.seen",
      description: "Seen",
      attributes: { verdict: ["spam", "clean"] },
    });
    counter?.add(1, { verdict: "spam" });
    counter?.add(1, { verdict: "eggs", undeclared: "x" });
    const seen = registry.collect().find((metric) => metric.name === "teleclaude.meter.seen");
    expect(seen?.points.map((point) => [point.attributes, point.value])).toEqual([
      [{ verdict: "spam" }, 1],
      [{ verdict: "other" }, 1],
    ]);
    expect(sdk?.trace.span("work", { "a.b": 1 }, () => 42)).toBe(42);
    expect(spans).toEqual([
      expect.objectContaining({
        name: "meter work",
        attributes: expect.objectContaining({ "a.b": 1, "teleclaude.extension": "meter" }),
      }),
    ]);
    expect(
      boundedAttributes(
        { name: "n", description: "d", attributes: { path: ["addressed"] } },
        { path: "tags", other: "x" },
      ),
    ).toEqual({ path: "other" });
    await extensions.stop();
  });

  it("passes a drop on, and the owner's labels to the screener's onLabel", async () => {
    let answer: unknown = { verdict: "spam", score: 0.95, drop: true };
    let labelled: unknown = { verdict: "spam", score: 0.95, label: "spam" };
    const logs: string[] = [];
    const { extensions } = await host(
      {
        screener: {
          name: "screener",
          activate: (given) => {
            given.screen.on(() => answer as ScreenAnswer);
            given.screen.onLabel(() => {
              if (labelled === "throw") {
                throw new Error("broken");
              }
              return labelled as ScreenMark;
            });
          },
        },
      },
      logs,
    );
    expect(extensions.screen(input)).toEqual({ verdict: "spam", score: 0.95, drop: true });
    // A hold wins over a drop.
    answer = { verdict: "spam", score: 0.95, drop: true, hold: true };
    expect(extensions.screen(input)).toEqual({ verdict: "spam", score: 0.95, hold: true });
    expect(extensions.screenTakesLabels).toBe(true);
    const label = { input, label: "spam", by: 1001, source: "owner" } as const;
    expect(extensions.screenLabel(label)).toEqual({ verdict: "spam", score: 0.95, label: "spam" });
    labelled = { verdict: "odd" };
    expect(extensions.screenLabel(label)).toBeUndefined();
    labelled = "throw";
    expect(extensions.screenLabel(label)).toBeUndefined();
    expect(logs.join("\n")).toMatch(/failed to take a label/);
    await extensions.stop();
  });
});
