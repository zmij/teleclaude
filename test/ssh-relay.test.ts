import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { chmod, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { relay } from "../src/runner/relay.js";
import { type Reply, SwitchboardConnection, SwitchboardError } from "../src/shared/client.js";
import { remoteBot } from "../src/shared/config.js";
import { botPaths } from "../src/shared/paths.js";
import type { SessionEvent } from "../src/shared/protocol.js";
import { readProof } from "../src/shared/share.js";
import { connectOverSsh } from "../src/shared/ssh-relay.js";
import { connectToBot, proveUser, type SwitchboardTarget } from "../src/shared/switchboard.js";
import { type Messenger, SwitchboardServer } from "../src/switchboard/server.js";
import { MessageStore } from "../src/switchboard/store.js";

/**
 * Sessions on other hosts (#225, step 13), end to end but for ssh itself: a
 * fake ssh process whose pipes run `teleclaude relay` here, which connects
 * to a real switchboard as the account ssh logged into (alice, faked as in the
 * shared-socket tests, or the owner), and the session on the far side names
 * its own user and host.
 */

const OWNER_CHAT = 1001;
const uid = process.getuid?.() ?? 0;
const gid = process.getgid?.() ?? 0;

class Quiet implements Messenger {
  #next = 1;
  async send(): Promise<number[]> {
    return [this.#next++];
  }
}

type FakeChild = ChildProcess & { stdin: PassThrough; stdout: PassThrough; stderr: PassThrough };

describe("a session on another host, through teleclaude relay", () => {
  let dir: string;
  let privateSocket: string;
  let sharedSocket: string;
  let server: SwitchboardServer;
  let store: MessageStore;
  const open: SwitchboardConnection[] = [];
  const relays: Promise<number>[] = [];

  async function start(allowed?: string[], trusted?: string[] | "*"): Promise<void> {
    server = new SwitchboardServer({
      messenger: new Quiet(),
      ownerChatId: OWNER_CHAT,
      canSendTo: (chatId) => chatId === OWNER_CHAT,
      onShutdown: () => {},
      sessions: store.sessions,
      transfersDir: dir,
      ownUser: "owner",
      ownHost: "box",
    });
    await server.listen(privateSocket);
    await server.listenShared(
      {
        socket: sharedSocket,
        group: "teleclaude",
        ...(allowed !== undefined && { users: allowed }),
        ...(trusted !== undefined && { trusted }),
      },
      {
        groupId: async () => gid,
        uid,
        // ssh logged into alice's account here: the relay proves alice.
        readProof: async (socket, nonce) => {
          await readProof(socket, nonce);
          return 4242;
        },
        userName: async (id) => (id === 4242 ? "alice" : id === uid ? "owner" : undefined),
      },
    );
  }

  /**
   * The far side's ssh: a fake process whose pipes are a relay's stdin and
   * stdout here. `asOwner`: ssh logged into the owner's account (the relay
   * uses the private socket), else alice's (the shared one, with the proof).
   */
  function sshTo(asOwner: boolean): () => FakeChild {
    return () => {
      const child = new EventEmitter() as FakeChild;
      Object.assign(child, {
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        exitCode: null,
        signalCode: null,
        kill: () => {
          child.stdin.end();
          return true;
        },
      });
      // As the owner the relay connects to the private socket below; the
      // bot here only has to be one it may relay for (not itself over ssh).
      const bot = remoteBot("production", "tcl", {
        socket: asOwner ? privateSocket : sharedSocket,
      });
      const target: SwitchboardTarget = { bot, paths: botPaths(bot.fileKey), configWarnings: [] };
      const running = relay("tcl", {
        resolve: async () => target,
        connect: async () =>
          asOwner
            ? SwitchboardConnection.connect(privateSocket)
            : connectToBot(target.bot, { relay: true }),
        stdin: child.stdin,
        stdout: child.stdout,
        err: (line) => child.stderr.write(`${line}\n`),
      }).then((code) => {
        child.stdout.end();
        Object.assign(child, { exitCode: code });
        child.emit("exit", code, null);
        return code;
      });
      relays.push(running);
      return child;
    };
  }

  async function dialIn(
    user: string,
    host: string,
    asOwner = false,
  ): Promise<SwitchboardConnection> {
    const connection = await connectOverSsh({ destination: "box", command: "tc" }, "tcl", {
      spawn: sshTo(asOwner),
      identity: { user, host },
    });
    open.push(connection);
    return connection;
  }

  async function refusal(promise: Promise<unknown>): Promise<string> {
    try {
      await promise;
    } catch (error) {
      if (error instanceof SwitchboardError) {
        return error.code;
      }
      throw error;
    }
    return "accepted";
  }

  async function ownerView(): Promise<Reply> {
    const owner = await SwitchboardConnection.connect(privateSocket);
    open.push(owner);
    return owner.request({ type: "sessions", sessionId: "owner-ctl" });
  }

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-relay-"));
    const shareDir = path.join(dir, "shared");
    await mkdir(shareDir);
    await chmod(shareDir, 0o1770);
    privateSocket = path.join(dir, "bot.sock");
    sharedSocket = path.join(shareDir, "bot.sock");
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    await start();
  });

  afterEach(async () => {
    for (const connection of open.splice(0)) {
      connection.close();
    }
    await Promise.all(relays.splice(0));
    await server.close();
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("is the user and host it names, via ssh, whatever account ssh logged into", async () => {
    const carol = await dialIn("carol", "laptop");
    const { status } = await carol.request({ type: "status", sessionId: "c1" });
    expect(status?.sharedAs).toBe("carol");
    expect(status?.sharedVia).toEqual({ host: "laptop" });
    expect(status?.sharedTrusted).toBeUndefined();
    await carol.request({ type: "register", sessionId: "c1", label: "carol-proj" });
    await carol.request({
      type: "attach",
      sessionId: "c1",
      identity: { name: "proj", project: "/home/carol/proj", host: "elsewhere", user: "mallory" },
    });
    const { sessions } = await ownerView();
    const hers = sessions?.find((session) => session.label === "carol-proj");
    expect(hers).toMatchObject({
      user: "carol",
      host: "laptop",
      viaSsh: true,
      otherUser: "limited",
    });
  });

  /** Whether a session on another host gets in, and with the owner's rights. */
  async function admits(user: string, host: string): Promise<"refused" | "limited" | "trusted"> {
    let connection: SwitchboardConnection;
    try {
      connection = await connectOverSsh({ destination: "box", command: "tc" }, "tcl", {
        spawn: sshTo(false),
        identity: { user, host },
      });
    } catch {
      return "refused";
    }
    open.push(connection);
    const { status } = await connection.request({ type: "status", sessionId: `${user}-s` });
    return status?.sharedTrusted === true ? "trusted" : "limited";
  }

  it("checks the user it names against share.users, not the account ssh logged into", async () => {
    await server.close();
    // alice (the relay's account) is not listed: only the declared name counts.
    await start(["carol"], ["carol"]);
    expect(await admits("carol", "laptop")).toBe("trusted");
    expect(await admits("dave", "laptop")).toBe("refused");
    expect(await admits("alice", "laptop")).toBe("refused");
    // A local connection as alice is alice@box, and not listed.
    const local = connectToBot(remoteBot("production", "tcl", { socket: sharedSocket }));
    expect(await refusal(local)).toBe("unauthorized");
  });

  it("matches user, user@host and * in either part", async () => {
    await server.close();
    await start(["carol", "dave@laptop", "erin@*", "*@lab"], ["dave@laptop", "*@lab"]);
    // A plain user: from any host.
    expect(await admits("carol", "anywhere")).toBe("limited");
    // user@host: from that host only (host names ignore case).
    expect(await admits("dave", "LAPTOP")).toBe("trusted");
    expect(await admits("dave", "desk")).toBe("refused");
    // user@*: any host.
    expect(await admits("erin", "desk")).toBe("limited");
    // *@host: anyone from that host.
    expect(await admits("frank", "lab")).toBe("trusted");
    expect(await admits("frank", "desk")).toBe("refused");
  });

  it("matches local users as user@<this host>", async () => {
    await server.close();
    await start(["alice@box"]);
    const local = await connectToBot(remoteBot("production", "tcl", { socket: sharedSocket }));
    open.push(local);
    const { status } = await local.request({ type: "status", sessionId: "a1" });
    expect(status?.sharedAs).toBe("alice");
    await server.close();
    await start(["alice@elsewhere"]);
    const refused = connectToBot(remoteBot("production", "tcl", { socket: sharedSocket }));
    expect(await refusal(refused)).toBe("unauthorized");
  });

  it("lets a relay's connection do nothing before it names its user", async () => {
    const relayed = await SwitchboardConnection.connect(sharedSocket);
    open.push(relayed);
    await proveUser(relayed, sharedSocket, true);
    expect(await refusal(relayed.request({ type: "status", sessionId: "r" }))).toBe("unauthorized");
    await relayed.request({ type: "auth-remote", sessionId: "r", user: "carol", host: "laptop" });
    const { status } = await relayed.request({ type: "status", sessionId: "r" });
    expect(status?.sharedAs).toBe("carol");
  });

  it("gives the owner's own session on another host the owner's rights; files still as contents", async () => {
    const owner = await dialIn("owner", "laptop", true);
    await owner.request({ type: "register", sessionId: "o1", label: "owner-laptop" });
    await owner.request({ type: "attach", sessionId: "o1" });
    expect(await refusal(owner.request({ type: "resume-polling", sessionId: "o1" }))).not.toBe(
      "not-shared",
    );
    // A path would be read on the switchboard's host, not the session's.
    expect(
      await refusal(
        owner.request({ type: "send-media", sessionId: "o1", files: [{ path: "/etc/passwd" }] }),
      ),
    ).toBe("not-shared");
    expect(
      await refusal(
        owner.request({
          type: "secretary",
          sessionId: "o1",
          action: "reply-media",
          chatId: 77,
          files: [{ path: "/etc/passwd" }],
        }),
      ),
    ).toBe("not-shared");
    // So would a file handed to another session: it uploads the contents instead.
    expect(
      await refusal(
        owner.request({
          type: "session-send",
          sessionId: "o1",
          to: "anyone",
          text: "x",
          files: [{ path: "/etc/passwd" }],
        }),
      ),
    ).toBe("not-shared");
    const { sessions } = await ownerView();
    const own = sessions?.find((session) => session.label === "owner-laptop");
    expect(own?.viaSsh).toBe(true);
    expect(own?.otherUser).toBeUndefined();
  });

  it("tells a taken name apart by host for the owner's sessions, by user for others'", async () => {
    const attach = async (connection: SwitchboardConnection, sessionId: string) => {
      await connection.request({ type: "register", sessionId, label: sessionId });
      const reply = await connection.request({
        type: "attach",
        sessionId,
        identity: { name: "teleclaude" },
      });
      return reply.identity?.name;
    };
    const local = await SwitchboardConnection.connect(privateSocket);
    open.push(local);
    expect(await attach(local, "l1")).toBe("teleclaude");
    // The owner's own OS user on another host: the short host name.
    expect(await attach(await dialIn("owner", "laptop.local", true), "o1")).toBe(
      "teleclaude@laptop",
    );
    // Another OS user: the user, then the user and host when that is taken too.
    expect(await attach(await dialIn("carol", "laptop"), "c1")).toBe("teleclaude@carol");
    expect(await attach(await dialIn("carol", "desk.lan"), "c2")).toBe("teleclaude@carol@desk");
    // The owner's again on the same host: numbered.
    expect(await attach(await dialIn("owner", "laptop.local", true), "o2")).toBe("teleclaude-2");
  });

  it("names itself once, before registering, and only once proven", async () => {
    const unproven = await SwitchboardConnection.connect(sharedSocket);
    open.push(unproven);
    expect(
      await refusal(
        unproven.request({ type: "auth-remote", sessionId: "a", user: "carol", host: "x" }),
      ),
    ).toBe("unauthorized");
    const carol = await dialIn("carol", "laptop");
    expect(
      await refusal(carol.request({ type: "auth-remote", sessionId: "a", user: "eve", host: "x" })),
    ).toBe("bad-request");
    const owner = await SwitchboardConnection.connect(privateSocket);
    open.push(owner);
    await owner.request({ type: "register", sessionId: "o2", label: "o2" });
    expect(
      await refusal(
        owner.request({ type: "auth-remote", sessionId: "o2", user: "eve", host: "x" }),
      ),
    ).toBe("bad-request");
  });

  describe("a runner's question", () => {
    const press = (messageId: number): Extract<SessionEvent, { type: "button-press" }> => ({
      type: "button-press",
      chatId: OWNER_CHAT,
      messageId,
      text: "A",
      label: "ask:1:0:0",
      user: { id: OWNER_CHAT },
    });

    /** A runner session on the Mac: its bridge (claude's plugin) attached, then its runner. */
    async function macSession(sessionId: string, identity?: string) {
      const bridge = await dialIn("owner", "mac.local", true);
      const bridgeEvents: SessionEvent[] = [];
      bridge.onEvent((event) => bridgeEvents.push(event));
      await bridge.request({ type: "register", sessionId, label: sessionId });
      const attached = await bridge.request({
        type: "attach",
        sessionId,
        ...(identity !== undefined && { identity: { id: identity } }),
      });
      return { bridge, bridgeEvents, identity: attached.identity?.id ?? "" };
    }

    async function link(sessionId: string, identity: string, buttons?: number[]) {
      const runner = await dialIn("owner", "mac.local", true);
      const events: SessionEvent[] = [];
      runner.onEvent((event) => events.push(event));
      await runner.request({
        type: "runner",
        sessionId,
        name: sessionId,
        identity,
        placeEvents: true,
        ...(buttons !== undefined && { buttons }),
      });
      return { runner, events };
    }

    async function ask(runner: SwitchboardConnection, sessionId: string): Promise<number> {
      const reply = await runner.request({
        type: "send",
        sessionId,
        text: "Which?",
        buttons: [[{ text: "A", label: "ask:1:0:0" }]],
        who: "owner",
      });
      return reply.sent?.messageIds[0] as number;
    }

    it("gets the owner's presses on the other host", async () => {
      const { identity } = await macSession("mac-run");
      const { runner, events } = await link("mac-run", identity);
      const messageId = await ask(runner, "mac-run");
      server.buttonPressed(press(messageId));
      await vi.waitFor(() => expect(events).toContainEqual(press(messageId)));
    });

    it("still gets them after its link dropped and came back over ssh", async () => {
      const { identity } = await macSession("mac-run");
      const first = await link("mac-run", identity);
      const messageId = await ask(first.runner, "mac-run");
      first.runner.close();
      await new Promise((resolve) => setTimeout(resolve, 50));
      const again = await link("mac-run", identity);
      server.buttonPressed(press(messageId));
      await vi.waitFor(() => expect(again.events).toContainEqual(press(messageId)));
    });

    it("still gets them after the switchboard restarted, naming what it asked", async () => {
      const before = await macSession("mac-run");
      const first = await link("mac-run", before.identity);
      const messageId = await ask(first.runner, "mac-run");
      await server.close();
      await start();
      // The same session and runner process link again: claude's plugin, then the runner.
      const after = await macSession("mac-run", before.identity);
      const again = await link("mac-run", before.identity, [messageId]);
      server.buttonPressed(press(messageId));
      await vi.waitFor(() => expect(again.events).toContainEqual(press(messageId)));
      // Not to claude's session, where nothing answers the question.
      expect(after.bridgeEvents.filter((event) => event.type === "button-press")).toEqual([]);
    });

    it("takes back only the messages its session made", async () => {
      const other = await macSession("other");
      const otherRunner = await link("other", other.identity);
      const theirs = await ask(otherRunner.runner, "other");
      await server.close();
      await start();
      const mine = await macSession("mac-run");
      const claimed = await link("mac-run", mine.identity, [theirs]);
      server.buttonPressed(press(theirs));
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(claimed.events.filter((event) => event.type === "button-press")).toEqual([]);
    });
  });

  it("ends the relay when the far side hangs up", async () => {
    const carol = await dialIn("carol", "laptop");
    carol.close();
    expect(await relays[0]).toBe(0);
  });
});
