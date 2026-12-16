import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Reply, SwitchboardConnection } from "../src/shared/client.js";
import { FRONT_DESK_DEFINITION, FRONT_DESK_ROLE, type RolesConfig } from "../src/shared/roles.js";
import type { ReportedFacts } from "../src/shared/session-facts.js";
import { type Messenger, SwitchboardServer } from "../src/switchboard/server.js";
import { MessageStore } from "../src/switchboard/store.js";

const OWNER_CHAT = 1001;

class RecordingMessenger implements Messenger {
  readonly sent: { chatId: number; text: string }[] = [];
  async send(chatId: number, text: string): Promise<number[]> {
    this.sent.push({ chatId, text });
    return [this.sent.length];
  }
}

const ROLES: RolesConfig = {
  default: "generic",
  defined: new Map([
    [FRONT_DESK_ROLE, FRONT_DESK_DEFINITION],
    [
      "dev",
      {
        dispatch: "pick",
        require: [{ key: "os", values: ["linux"] }],
        prefer: [{ key: "capability", values: ["codex"] }],
      },
    ],
  ]),
};

const MAC: ReportedFacts = { os: "darwin", arch: "arm64", capabilities: ["xcode"] };
const LINUX: ReportedFacts = { os: "linux", arch: "x64", capabilities: ["codex"] };

describe("switchboard: roles' require: and prefer: (docs/design/session-metadata.md)", () => {
  let dir: string;
  let socketPath: string;
  let server: SwitchboardServer;
  let store: MessageStore;
  let messenger: RecordingMessenger;
  const open: SwitchboardConnection[] = [];

  async function ctl(body: Parameters<SwitchboardConnection["request"]>[0]): Promise<Reply> {
    const connection = await SwitchboardConnection.connect(socketPath);
    try {
      return await connection.request(body);
    } finally {
      connection.close();
    }
  }

  async function bridge(id: string): Promise<void> {
    const connection = await SwitchboardConnection.connect(socketPath);
    open.push(connection);
    await connection.request({ type: "register", sessionId: id, label: id });
  }

  async function attach(id: string, facts: ReportedFacts, identity?: string): Promise<string> {
    const reply = await ctl({
      type: "attach",
      sessionId: id,
      identity: { ...(identity !== undefined && { id: identity }), name: id, host: "box", facts },
      roles: ["dev"],
    });
    return reply.identity?.id ?? "";
  }

  /** The owner's notices about roles' conditions, after the queue settled. */
  async function warnings(): Promise<string[]> {
    await new Promise((resolve) => setTimeout(resolve, 50));
    return messenger.sent
      .filter((sent) => sent.chatId === OWNER_CHAT && sent.text.includes("holds a role without"))
      .map((sent) => sent.text);
  }

  async function start(roles: RolesConfig): Promise<void> {
    server = new SwitchboardServer({
      messenger,
      ownerChatId: OWNER_CHAT,
      canSendTo: (chatId) => chatId === OWNER_CHAT,
      idleTimeoutMs: 60_000,
      onIdle: () => {},
      sessions: store.sessions,
      roles,
    });
    await server.listen(socketPath);
  }

  /** A switchboard restart on the same store, with these roles. */
  async function restart(roles: RolesConfig): Promise<void> {
    for (const connection of open.splice(0)) {
      connection.close();
    }
    await server.close();
    await start(roles);
  }

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-role-fit-"));
    socketPath = path.join(dir, "bot.sock");
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    messenger = new RecordingMessenger();
    await start(ROLES);
  });

  afterEach(async () => {
    for (const connection of open.splice(0)) {
      connection.close();
    }
    await server.close();
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("tells the owner once what a holder lacks, and shows it with the session", async () => {
    await bridge("mac");
    const identity = await attach("mac", MAC);
    expect(await warnings()).toEqual([
      "⚠️ mac holds a role without what it requires:\n" +
        "• dev requires os=linux (it reports os darwin)\n" +
        "It still gets the role's work; give the role to another session, or change its require:, if it shouldn't.",
    ]);
    const listed = (await ctl({ type: "sessions", sessionId: "mac" })).sessions?.[0];
    expect(listed?.roleFit).toEqual([
      "dev requires os=linux (it reports os darwin)",
      "dev prefers capability=codex (it declares xcode)",
    ]);
    expect(listed?.facts?.capabilities).toEqual(["xcode"]);
    expect(store.sessions.facts(identity)?.capabilities).toEqual(["xcode"]);
    // A reconnect with the same facts tells nothing new; the model changing either.
    await ctl({ type: "detach", sessionId: "mac" });
    await attach("mac", MAC, identity);
    await ctl({ type: "session-model", sessionId: "mac", model: "opus-x" });
    expect(await warnings()).toHaveLength(1);
  });

  it("says nothing about a holder that fits, and shows an unmet prefer: only with the session", async () => {
    await bridge("linux");
    await attach("linux", LINUX);
    expect(await warnings()).toEqual([]);
    expect((await ctl({ type: "sessions", sessionId: "linux" })).sessions?.[0]?.roleFit).toBe(
      undefined,
    );
    await bridge("plain");
    await attach("plain", { os: "linux" });
    // prefer: never goes to Telegram: only the sessions list and status show it.
    expect(await warnings()).toEqual([]);
    const plain = (await ctl({ type: "sessions", sessionId: "plain" })).sessions?.find(
      (session) => session.name === "plain",
    );
    expect(plain?.roleFit).toEqual(["dev prefers capability=codex (it declares no capabilities)"]);
  });

  it("doesn't tell again after a restart, only when the require: or the facts change", async () => {
    await bridge("mac");
    const identity = await attach("mac", MAC);
    expect(await warnings()).toHaveLength(1);
    expect(store.sessions.roleWarnings(identity)).toEqual(["dev require os=linux"]);

    // A restart: the same session, the same facts, nothing new.
    await restart(ROLES);
    await bridge("mac");
    await attach("mac", MAC, identity);
    expect(await warnings()).toHaveLength(1);

    // The role's require: changed: the new condition is told, the old one forgotten.
    const changed: RolesConfig = {
      default: "generic",
      defined: new Map([
        [FRONT_DESK_ROLE, FRONT_DESK_DEFINITION],
        ["dev", { dispatch: "pick", require: [{ key: "arch", values: ["x64"] }] }],
      ]),
    };
    await restart(changed);
    await bridge("mac");
    await attach("mac", MAC, identity);
    expect((await warnings()).at(-1)).toBe(
      "⚠️ mac holds a role without what it requires:\n" +
        "• dev requires arch=x64 (it reports arch arm64)\n" +
        "It still gets the role's work; give the role to another session, or change its require:, if it shouldn't.",
    );
    expect(await warnings()).toHaveLength(2);
    expect(store.sessions.roleWarnings(identity)).toEqual(["dev require arch=x64"]);

    // Met now: its record goes, so not meeting it later is told again.
    await ctl({ type: "detach", sessionId: "mac" });
    await attach("mac", { ...MAC, arch: "x64" }, identity);
    expect(store.sessions.roleWarnings(identity)).toEqual([]);
  });

  it("tells again once a condition met in between isn't met any more", async () => {
    await bridge("box");
    const identity = await attach("box", LINUX);
    await ctl({ type: "detach", sessionId: "box" });
    await attach("box", { ...LINUX, os: "darwin" }, identity);
    await ctl({ type: "detach", sessionId: "box" });
    await attach("box", LINUX, identity);
    await ctl({ type: "detach", sessionId: "box" });
    await attach("box", { ...LINUX, os: "darwin" }, identity);
    expect(await warnings()).toHaveLength(2);
  });
});
