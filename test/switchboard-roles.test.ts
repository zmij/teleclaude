import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Reply, SwitchboardConnection } from "../src/shared/client.js";
import type { SessionEvent } from "../src/shared/protocol.js";
import type { RolesConfig } from "../src/shared/roles.js";
import { type Messenger, SwitchboardServer } from "../src/switchboard/server.js";
import { MessageStore } from "../src/switchboard/store.js";

const OWNER_CHAT = 1001;

class FakeOwner implements Messenger {
  readonly sent: string[] = [];

  async send(chatId: number, text: string): Promise<number[]> {
    if (chatId === OWNER_CHAT) {
      this.sent.push(text);
    }
    return [this.sent.length];
  }
}

interface Session {
  id: string;
  bridge: SwitchboardConnection;
  events: SessionEvent[];
}

const DESIGNER: RolesConfig = {
  default: "generic",
  defined: new Map([
    ["front-desk", { dispatch: "one-active" }],
    ["designer", { dispatch: "first-available" }],
  ]),
};

describe("switchboard IPC: roles (docs/design/roles.md)", () => {
  let dir: string;
  let socketPath: string;
  let store: MessageStore;
  let owner: FakeOwner;
  let server: SwitchboardServer | undefined;
  const open: SwitchboardConnection[] = [];

  async function start(
    roles?: RolesConfig,
    readInstructions?: (file: string) => string,
  ): Promise<SwitchboardServer> {
    const started = new SwitchboardServer({
      messenger: owner,
      ownerChatId: OWNER_CHAT,
      canSendTo: (chatId) => chatId === OWNER_CHAT,
      idleTimeoutMs: 60_000,
      onIdle: () => {},
      sessions: store.sessions,
      ...(roles !== undefined && { roles }),
      ...(readInstructions !== undefined && { readInstructions, guidanceCheckMs: 0 }),
    });
    await started.listen(socketPath);
    server = started;
    return started;
  }

  async function stop(): Promise<void> {
    for (const connection of open.splice(0)) {
      connection.close();
    }
    await server?.close();
    server = undefined;
  }

  async function session(id: string): Promise<Session> {
    const bridge = await SwitchboardConnection.connect(socketPath);
    open.push(bridge);
    const events: SessionEvent[] = [];
    bridge.onEvent((event) => events.push(event));
    await bridge.request({ type: "register", sessionId: id, label: `project-${id}` });
    return { id, bridge, events };
  }

  async function ctl(body: Parameters<SwitchboardConnection["request"]>[0]): Promise<Reply> {
    const connection = await SwitchboardConnection.connect(socketPath);
    try {
      return await connection.request(body);
    } finally {
      connection.close();
    }
  }

  const rolesEvents = (events: SessionEvent[]) => events.filter((event) => event.type === "roles");

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-roles-"));
    socketPath = path.join(dir, "bot.sock");
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    owner = new FakeOwner();
  });

  afterEach(async () => {
    await stop();
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("attaches with the plugin's roles, stores them and lists them", async () => {
    const switchboard = await start(DESIGNER);
    await session("a");
    await session("b");
    await ctl({ type: "attach", sessionId: "a", identity: { name: "a" } });
    const reply = await ctl({
      type: "attach",
      sessionId: "b",
      identity: { name: "b" },
      roles: ["designer", "front-desk"],
    });
    expect(reply.roles).toMatchObject({
      set: ["designer", "front-desk"],
      byCommand: true,
      held: ["designer", "front-desk"],
    });
    // Holding the front-desk role makes b the front desk over a, which does not.
    expect(switchboard.attachedLabel).toBe("project-b");
    const listed = (await ctl({ type: "sessions", sessionId: "a" })).sessions;
    expect(listed?.map((s) => [s.name, s.roles])).toEqual([
      ["b", ["designer", "front-desk"]],
      ["a", []],
    ]);
    expect(store.sessions.roles(reply.identity?.id ?? "")).toEqual({
      roles: ["designer", "front-desk"],
      byCommand: true,
    });
  });

  it("gives a session with none set, or its roles cleared, the bot's default role", async () => {
    await start({ ...DESIGNER, default: "front-desk" });
    await session("a");
    const reply = await ctl({ type: "attach", sessionId: "a", identity: { name: "a" } });
    expect(reply.roles).toMatchObject({ byCommand: false, held: ["front-desk"] });
    await session("b");
    const cleared = await ctl({
      type: "attach",
      sessionId: "b",
      identity: { name: "b" },
      roles: [],
    });
    expect(cleared.roles).toMatchObject({ set: [], byCommand: true, held: ["front-desk"] });
    const set = await ctl({ type: "roles", sessionId: "b", roles: ["designer"] });
    expect(set.roles?.held).toEqual(["designer"]);
    const again = await ctl({ type: "roles", sessionId: "b", roles: [] });
    expect(again.roles?.held).toEqual(["front-desk"]);
  });

  it("takes the lead on a person's /teleclaude role lead, as the owner's /role lead", async () => {
    const switchboard = await start(DESIGNER);
    await session("a");
    await session("b");
    await ctl({ type: "attach", sessionId: "a", identity: { name: "a" }, roles: ["front-desk"] });
    await ctl({ type: "attach", sessionId: "b", identity: { name: "b" } });
    expect(switchboard.attachedLabel).toBe("project-a");
    const led = await ctl({ type: "lead", sessionId: "b", role: "front-desk" });
    expect(led.lead).toEqual({ moved: true, roleAdded: true });
    expect(led.roles).toMatchObject({ set: ["front-desk"], byCommand: true, held: ["front-desk"] });
    expect(switchboard.attachedLabel).toBe("project-b");
    expect((await ctl({ type: "lead", sessionId: "b", role: "front-desk" })).lead).toEqual({
      moved: false,
    });
    await expect(ctl({ type: "lead", sessionId: "b", role: "designer" })).rejects.toThrow(
      /designer has no lead: its dispatch is first-available/,
    );
    await expect(ctl({ type: "lead", sessionId: "b", role: "coder" })).rejects.toThrow(
      /does not define coder/,
    );
  });

  it("reports the default role back when the owner removes it", async () => {
    const switchboard = await start({ ...DESIGNER, default: "designer" });
    await session("a");
    await session("b");
    await ctl({ type: "attach", sessionId: "a", identity: { name: "a" } });
    const bId =
      (await ctl({ type: "attach", sessionId: "b", identity: { name: "b" } })).identity?.id ?? "";
    expect(await switchboard.changeRoles(bId, "remove", "designer")).toEqual({
      status: "default",
      name: "b",
      held: ["designer"],
    });
  });

  it("lets a person's command win over roles given at launch", async () => {
    await start(DESIGNER);
    await session("a");
    const first = await ctl({
      type: "attach",
      sessionId: "a",
      identity: { name: "a" },
      roles: ["designer"],
      rolesSource: "launch",
    });
    const id = first.identity?.id ?? "";
    expect(store.sessions.roles(id)).toEqual({ roles: ["designer"], byCommand: false });
    // A person's /teleclaude role sets them: kept as by command.
    const set = await ctl({ type: "roles", sessionId: "a", roles: ["front-desk"] });
    expect(set.roles).toMatchObject({ set: ["front-desk"], byCommand: true, held: ["front-desk"] });
    await ctl({ type: "detach", sessionId: "a" });
    // A later launch with --role does not replace what a person set.
    const again = await ctl({
      type: "attach",
      sessionId: "a",
      identity: { id, name: "a" },
      roles: ["designer"],
      rolesSource: "launch",
    });
    expect(again.roles).toMatchObject({
      set: ["front-desk"],
      byCommand: true,
      held: ["front-desk"],
    });
    // An attach that names none keeps what is stored.
    await ctl({ type: "detach", sessionId: "a" });
    const silent = await ctl({ type: "attach", sessionId: "a", identity: { id, name: "a" } });
    expect(silent.roles?.set).toEqual(["front-desk"]);
  });

  it("refuses roles the bot config does not define, and a session not attached", async () => {
    await start(DESIGNER);
    await session("a");
    await ctl({ type: "attach", sessionId: "a", identity: { name: "a" } });
    await expect(ctl({ type: "roles", sessionId: "a", roles: ["coder"] })).rejects.toThrow(
      /does not define coder; it defines front-desk, designer/,
    );
    await session("b");
    await expect(ctl({ type: "roles", sessionId: "b", roles: [] })).rejects.toThrow(
      /only an attached session/,
    );
  });

  it("drops roles the config no longer defines, telling the session and the owner", async () => {
    await start(DESIGNER);
    await session("a");
    await session("b");
    await ctl({ type: "attach", sessionId: "a", identity: { name: "a" } });
    const reply = await ctl({
      type: "attach",
      sessionId: "b",
      identity: { name: "b" },
      roles: ["designer", "front-desk"],
    });
    await stop();
    // The bot config no longer defines designer.
    await start();
    const a = await session("a");
    const b = await session("b");
    await ctl({ type: "attach", sessionId: "a", identity: { name: "a" } });
    const back = await ctl({
      type: "attach",
      sessionId: "b",
      identity: { id: reply.identity?.id ?? "", name: "b" },
      roles: ["designer", "front-desk"],
    });
    expect(back.roles).toMatchObject({
      set: ["front-desk"],
      byCommand: true,
      held: ["front-desk"],
    });
    await vi.waitFor(() =>
      expect(rolesEvents(b.events)).toMatchObject([
        {
          type: "roles",
          roles: ["front-desk"],
          held: ["front-desk"],
          by: "config",
          dropped: ["designer"],
        },
      ]),
    );
    expect(owner.sent).toContain(
      "b no longer holds designer: the bot config does not define it any more. It holds front-desk.",
    );
    expect(rolesEvents(a.events)).toMatchObject([]);
  });

  it("drops roles quietly on a bot with one session", async () => {
    await start();
    const a = await session("a");
    const reply = await ctl({
      type: "attach",
      sessionId: "a",
      identity: { name: "a" },
      roles: ["designer"],
    });
    // Nothing left: none set, the bot's default (generic) applies.
    expect(reply.roles).toMatchObject({ byCommand: false, held: [] });
    expect(rolesEvents(a.events)).toMatchObject([]);
    expect(owner.sent.some((text) => text.includes("no longer holds"))).toBe(false);
  });

  it("changes roles on the owner's word, telling the session, and moves the front desk", async () => {
    const switchboard = await start(DESIGNER);
    await session("a");
    const b = await session("b");
    const aId =
      (
        await ctl({
          type: "attach",
          sessionId: "a",
          identity: { name: "a" },
          roles: ["front-desk"],
        })
      ).identity?.id ?? "";
    const bId =
      (await ctl({ type: "attach", sessionId: "b", identity: { name: "b" } })).identity?.id ?? "";
    expect(switchboard.attachedLabel).toBe("project-a");
    expect(await switchboard.changeRoles(bId, "add", "designer")).toEqual({
      status: "changed",
      name: "b",
      held: ["designer"],
    });
    await vi.waitFor(() =>
      expect(rolesEvents(b.events)).toMatchObject([
        { type: "roles", roles: ["designer"], held: ["designer"], by: "owner" },
      ]),
    );
    expect(store.sessions.roles(bId)).toEqual({ roles: ["designer"], byCommand: true });
    expect(await switchboard.changeRoles(bId, "add", "designer")).toMatchObject({
      status: "already",
    });
    expect(await switchboard.changeRoles(bId, "remove", "front-desk")).toMatchObject({
      status: "not-held",
    });
    expect(await switchboard.changeRoles(bId, "add", "coder")).toMatchObject({
      status: "undefined",
      defined: ["front-desk", "designer"],
    });
    expect(await switchboard.changeRoles(bId, "add", "generic")).toMatchObject({
      status: "generic",
    });
    // b takes the front-desk role, a gives it up: b is the front desk.
    await switchboard.changeRoles(bId, "add", "front-desk");
    expect(await switchboard.changeRoles(aId, "remove", "front-desk")).toEqual({
      status: "changed",
      name: "a",
      held: [],
    });
    expect(switchboard.attachedLabel).toBe("project-b");
    expect(switchboard.rolesOf(bId)).toMatchObject({
      held: ["designer", "front-desk"],
      front: true,
      attached: true,
      defined: ["front-desk", "designer"],
      defaultRole: "generic",
    });
    // A detached session's roles stay: its own copy would win when it attaches.
    await ctl({ type: "detach", sessionId: "a" });
    expect(await switchboard.changeRoles(aId, "add", "designer")).toEqual({
      status: "not-attached",
      name: "a",
    });
    expect(switchboard.rolesOf(aId)).toMatchObject({ held: [], attached: false });
  });

  it("gives the front-desk role to the session the owner makes the front desk", async () => {
    const switchboard = await start(DESIGNER);
    await session("a");
    const b = await session("b");
    await ctl({ type: "attach", sessionId: "a", identity: { name: "a" } });
    const bId =
      (await ctl({ type: "attach", sessionId: "b", identity: { name: "b" } })).identity?.id ?? "";
    expect(await switchboard.makeFrontDesk(bId)).toMatchObject({
      status: "moved",
      roleAdded: true,
    });
    await vi.waitFor(() =>
      expect(rolesEvents(b.events)).toMatchObject([
        { type: "roles", roles: ["front-desk"], held: ["front-desk"], by: "owner" },
      ]),
    );
    expect(store.sessions.roles(bId)).toEqual({ roles: ["front-desk"], byCommand: true });
  });

  it("sends each session its instructions and tool rules, and again when a file changes (#255)", async () => {
    const files: Record<string, string> = { "/cfg/designer.md": "Draw first." };
    const switchboard = await start(
      {
        default: "generic",
        instructions: { text: "Be brief." },
        defined: new Map([
          ["front-desk", { dispatch: "one-active" }],
          [
            "designer",
            {
              dispatch: "first-available",
              instructions: { file: "/cfg/designer.md" },
              tools: { allow: ["Read"], deny: ["WebFetch"] },
            },
          ],
        ]),
      },
      (file) => files[file] ?? "",
    );
    const a = await session("a");
    const reply = await ctl({ type: "attach", sessionId: "a", identity: { name: "a" } });
    expect(reply.roles?.guidance).toEqual({
      instructions: "Be brief.",
      roles: [],
      tools: { allow: [], deny: [] },
    });
    const set = await ctl({ type: "roles", sessionId: "a", roles: ["designer"] });
    expect(set.roles?.guidance).toEqual({
      instructions: "Be brief.",
      roles: [{ role: "designer", instructions: "Draw first." }],
      tools: { allow: ["Read"], deny: ["WebFetch"] },
    });
    const guidanceEvents = () => a.events.filter((event) => event.type === "guidance");
    switchboard.refreshGuidance();
    files["/cfg/designer.md"] = "Draw, then ask.";
    switchboard.refreshGuidance();
    await vi.waitFor(() =>
      expect(guidanceEvents()).toEqual([
        {
          type: "guidance",
          guidance: {
            instructions: "Be brief.",
            roles: [{ role: "designer", instructions: "Draw, then ask." }],
            tools: { allow: ["Read"], deny: ["WebFetch"] },
          },
        },
      ]),
    );
  });
});
