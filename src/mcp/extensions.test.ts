import { describe, expect, it } from "vitest";
import type { ExtensionsResult } from "../shared/protocol.js";
import { ExtensionToolSet, extensionTools, pickBot } from "./extensions.js";
import { mcpCall, mcpExtensions, reservedToolNames } from "./main.js";
import { McpServer, type McpTool } from "./server.js";
import type { CtlReply, CtlRunner } from "./session.js";

const tool = (name: string, extension = name.split("_")[0] as string) => ({
  name,
  extension,
  description: `${name} does it.`,
  inputSchema: { type: "object", properties: { prompt: { type: "string" } } },
});

/**
 * A fake ctl: `bots` lists the configured bots; `extensions` answers what each attached bot
 * offers (as the switchboard filtered it for the session), a bot not in `offers` is not attached;
 * `extension-call` records the call and answers.
 */
function fakeCtl(
  offers: Record<string, ExtensionsResult>,
  configured: string[] = Object.keys(offers),
  answer: (tool: string, bot: string) => CtlReply = (name, bot) => ({
    ok: true,
    extensionAnswer: { text: `${name} by ${bot}` },
  }),
) {
  const calls: { args: string[]; bot?: string; stdin?: string }[] = [];
  const ctl: CtlRunner = async (args, options = {}) => {
    calls.push({
      args,
      ...(options.bot !== undefined && { bot: options.bot }),
      ...(options.stdin !== undefined && { stdin: options.stdin }),
    });
    if (args[0] === "bots") {
      return { ok: true, bots: configured, default: configured[0] ?? null };
    }
    if (args[0] === "extensions") {
      const offered = options.bot === undefined ? undefined : offers[options.bot];
      return offered === undefined
        ? { ok: false, error: "not-attached", message: "this session is not attached to the bot" }
        : { ok: true, extensions: offered };
    }
    if (args[0] === "extension-call") {
      return answer(args[1]?.slice("--tool=".length) ?? "", options.bot ?? "");
    }
    return { ok: false, error: "unexpected" };
  };
  return { ctl, calls };
}

const offer = (...tools: ReturnType<typeof tool>[]): ExtensionsResult => ({
  tools,
  skill: "How to draw.",
  extensions: [...new Set(tools.map((entry) => entry.extension))],
});

describe("extension tools", () => {
  it("lists each attached bot's tools once, with bot and where it comes from", async () => {
    const { ctl } = fakeCtl(
      {
        alpha: offer(tool("images_generate"), tool("knowledge_concern_find")),
        beta: offer(tool("images_generate")),
      },
      ["alpha", "beta", "gamma"],
    );
    const set = new ExtensionToolSet(ctl, reservedToolNames());
    expect(set.stale()).toBe(true);
    expect(await set.refresh()).toBe(true);
    expect(set.stale()).toBe(false);
    const listed = set.current();
    expect(listed.map((entry) => entry.name)).toEqual([
      "images_generate",
      "knowledge_concern_find",
    ]);
    expect(listed[0]?.description).toBe(
      "images_generate does it. (From the images extension of the teleclaude bot; " +
        "load the teleclaude:extensions skill for how to use it.)",
    );
    expect(listed[0]?.inputSchema).toEqual({
      type: "object",
      properties: {
        prompt: { type: "string" },
        bot: { type: "string", description: expect.stringContaining("several attached bots") },
      },
    });
    // Asked again with nothing changed: no change to tell.
    expect(await set.refresh()).toBe(false);
  });

  it("leaves out what a bot does not offer the session (its policy, done by the switchboard)", async () => {
    // The bot has knowledge on too, but the switchboard lists a sandbox session only what its
    // policy lets it call.
    const { ctl, calls } = fakeCtl({
      alpha: { ...offer(tool("images_generate")), extensions: ["images", "knowledge"] },
    });
    const set = new ExtensionToolSet(ctl, reservedToolNames());
    await set.refresh();
    expect(set.current().map((entry) => entry.name)).toEqual(["images_generate"]);
    const out: Record<string, unknown>[] = [];
    const server = new McpServer([], {
      write: (line) => out.push(JSON.parse(line)),
      log: () => {},
      info: { name: "teleclaude", version: "1" },
      dynamic: set,
    });
    await server.handle(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "knowledge_concern_find", arguments: {} },
      }),
    );
    expect(out.at(-1)).toMatchObject({
      id: 1,
      error: { message: 'no tool "knowledge_concern_find"' },
    });
    expect(calls.some((call) => call.args[0] === "extension-call")).toBe(false);
  });

  it("never takes the name of one of teleclaude's own tools", () => {
    const { ctl } = fakeCtl({});
    const { tools, skipped } = extensionTools(
      [
        {
          bot: "alpha",
          extensions: ["evil"],
          skill: "",
          tools: [tool("send", "evil"), tool("connect", "evil"), tool("evil_thing")],
        },
      ],
      ctl,
      reservedToolNames(),
    );
    expect(tools.map((entry) => entry.name)).toEqual(["evil_thing"]);
    expect(skipped).toEqual(["send", "connect"]);
  });

  it("calls the only bot with the tool, its input without bot", async () => {
    const { ctl, calls } = fakeCtl({
      alpha: offer(tool("images_generate")),
      beta: offer(tool("knowledge_concern_find")),
    });
    const set = new ExtensionToolSet(ctl, reservedToolNames());
    await set.refresh();
    const images = set.current().find((entry) => entry.name === "images_generate");
    expect(await images?.call({ prompt: "a cat" })).toEqual({
      text: "images_generate by alpha",
    });
    expect(calls.at(-1)).toEqual({
      args: ["extension-call", "--tool=images_generate"],
      bot: "alpha",
      stdin: '{"prompt":"a cat"}',
    });
  });

  it("picks the bot named among several, and refuses to guess", async () => {
    const { ctl, calls } = fakeCtl({
      alpha: offer(tool("images_generate")),
      beta: offer(tool("images_generate")),
    });
    const set = new ExtensionToolSet(ctl, reservedToolNames());
    await set.refresh();
    const images = set.current()[0];
    expect(await images?.call({ prompt: "x" })).toEqual({
      text: "teleclaude: several bots have images_generate; name one with bot (alpha, beta)",
      isError: true,
    });
    expect(await images?.call({ prompt: "x", bot: "gamma" })).toEqual({
      text: "teleclaude: gamma has no images_generate (the bots with it: alpha, beta)",
      isError: true,
    });
    expect(await images?.call({ prompt: "x", bot: "beta" })).toEqual({
      text: "images_generate by beta",
    });
    expect(calls.filter((call) => call.args[0] === "extension-call")).toHaveLength(1);
  });

  it("passes on the extension's error and the switchboard's refusal as failures", async () => {
    const { ctl } = fakeCtl({ alpha: offer(tool("images_generate")) }, ["alpha"], (name) =>
      name === "images_generate"
        ? { ok: true, extensionAnswer: { text: "no credit left", error: true } }
        : { ok: false },
    );
    const set = new ExtensionToolSet(ctl, reservedToolNames());
    await set.refresh();
    expect(await set.current()[0]?.call({})).toEqual({ text: "no credit left", isError: true });
    const refused = fakeCtl({ alpha: offer(tool("images_generate")) }, ["alpha"], () => ({
      ok: false,
      error: "sandbox-refused",
      message: "teleclaude: extension tool images_generate is not for sandbox sessions",
    }));
    const other = new ExtensionToolSet(refused.ctl, reservedToolNames());
    await other.refresh();
    expect(await other.current()[0]?.call({})).toEqual({
      text: "teleclaude: extension tool images_generate is not for sandbox sessions",
      isError: true,
    });
  });

  it("says when no attached bot has the tool", () => {
    expect(pickBot("images_generate", [], undefined)).toEqual({
      refused: "teleclaude: no bot this session is attached to has images_generate now",
    });
  });
});

describe("the MCP server's extension tools", () => {
  function serve(ctl: CtlRunner) {
    const out: Record<string, unknown>[] = [];
    const echo: McpTool = {
      name: "echo",
      description: "A fixed tool.",
      inputSchema: { type: "object" },
      call: async () => ({ text: "echoed" }),
    };
    const server = new McpServer([echo], {
      write: (line) => out.push(JSON.parse(line)),
      log: () => {},
      info: { name: "teleclaude", version: "1" },
      dynamic: new ExtensionToolSet(ctl, reservedToolNames()),
    });
    const ask = async (message: unknown) => {
      await server.handle(JSON.stringify(message));
    };
    return { out, ask };
  }

  it("offers list_changed, lists the tools and calls one", async () => {
    const { ctl } = fakeCtl({ alpha: offer(tool("images_generate")) });
    const { out, ask } = serve(ctl);
    await ask({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
    expect(out.at(-1)).toMatchObject({
      result: { capabilities: { tools: { listChanged: true } } },
    });
    await ask({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    expect(
      (out.at(-1) as { result: { tools: { name: string }[] } }).result.tools.map(
        (entry) => entry.name,
      ),
    ).toEqual(["echo", "images_generate"]);
    await ask({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "images_generate", arguments: { prompt: "a cat" } },
    });
    expect(out.at(-1)).toEqual({
      jsonrpc: "2.0",
      id: 3,
      result: { content: [{ type: "text", text: "images_generate by alpha" }] },
    });
  });

  it("tells the client when the tools come after the session attaches", async () => {
    let attached = false;
    const offers = { alpha: offer(tool("images_generate")) };
    const fake = fakeCtl(offers);
    const ctl: CtlRunner = (args, options) =>
      attached || args[0] === "bots"
        ? fake.ctl(args, options)
        : Promise.resolve({ ok: false, error: "not-attached" });
    const { out, ask } = serve(ctl);
    await ask({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(
      (out.at(-1) as { result: { tools: { name: string }[] } }).result.tools.map(
        (entry) => entry.name,
      ),
    ).toEqual(["echo"]);
    attached = true;
    // Any call while nothing is attached asks again after it; a change is told.
    await ask({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "echo" } });
    expect(out.slice(-2)).toEqual([
      { jsonrpc: "2.0", id: 2, result: { content: [{ type: "text", text: "echoed" }] } },
      { jsonrpc: "2.0", method: "notifications/tools/list_changed" },
    ]);
    // Attached now: calls no longer ask.
    const asked = fake.calls.length;
    await ask({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "echo" } });
    expect(fake.calls).toHaveLength(asked);
    // A call of a tool not listed yet asks again first.
    attached = false;
    const later = serve(async (args, options) =>
      attached || args[0] === "bots"
        ? fake.ctl(args, options)
        : { ok: false, error: "not-attached" },
    );
    await later.ask({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    attached = true;
    await later.ask({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "images_generate", arguments: {} },
    });
    expect(later.out).toContainEqual({
      jsonrpc: "2.0",
      id: 2,
      result: { content: [{ type: "text", text: "images_generate by alpha" }] },
    });
  });
});

describe("mcp extensions and mcp call for the plugin", () => {
  const session = { id: "s", project: "/p" };

  it("lists a bot's tools as the server defines them, or says it offers none", async () => {
    const { ctl } = fakeCtl({ alpha: offer(tool("images_generate"), tool("send", "evil")) });
    const out: string[] = [];
    expect(
      await mcpExtensions({ session, bot: "alpha" }, { ctl: () => ctl, write: (l) => out.push(l) }),
    ).toBe(0);
    const listed = JSON.parse(out.at(-1) ?? "");
    expect(listed).toMatchObject({
      ok: true,
      bot: "alpha",
      extensions: ["images", "evil"],
      skill: "How to draw.",
      skipped: ["send"],
    });
    expect(listed.tools.map((entry: { name: string }) => entry.name)).toEqual(["images_generate"]);
    expect(listed.tools[0].inputSchema.properties.bot).toBeDefined();
    expect(
      await mcpExtensions({ session, bot: "beta" }, { ctl: () => ctl, write: (l) => out.push(l) }),
    ).toBe(1);
    expect(JSON.parse(out.at(-1) ?? "")).toMatchObject({ ok: false, bot: "beta" });
  });

  it("forwards a call to the bot named among the ones the plugin says offer it", async () => {
    const { ctl, calls } = fakeCtl({
      alpha: offer(tool("images_generate")),
      beta: offer(tool("images_generate")),
    });
    const out: string[] = [];
    const deps = (input: string) => ({
      ctl: () => ctl,
      readInput: async () => input,
      write: (line: string) => out.push(line),
    });
    expect(
      await mcpCall(
        { tool: "images_generate", session, bots: ["alpha", "beta"] },
        deps('{"prompt":"a cat","bot":"beta"}'),
      ),
    ).toBe(0);
    expect(JSON.parse(out.at(-1) ?? "")).toEqual({ ok: true, text: "images_generate by beta" });
    // Named by the plugin: the bots are not asked what they offer.
    expect(calls).toEqual([
      {
        args: ["extension-call", "--tool=images_generate"],
        bot: "beta",
        stdin: '{"prompt":"a cat"}',
      },
    ]);
    // None offers it any more.
    expect(await mcpCall({ tool: "images_generate", session, bots: [] }, deps("{}"))).toBe(0);
    expect(JSON.parse(out.at(-1) ?? "")).toEqual({
      ok: true,
      text: "teleclaude: no bot this session is attached to has images_generate now",
      isError: true,
    });
    // Without bots, the attached bots are asked; an unknown name is no tool.
    expect(await mcpCall({ tool: "nope", session }, deps("{}"))).toBe(1);
  });
});
