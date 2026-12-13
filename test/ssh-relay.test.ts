import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { chmod, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Reply, SidecarConnection, SidecarError } from "../src/shared/client.js";
import { remoteBot } from "../src/shared/config.js";
import { botPaths } from "../src/shared/paths.js";
import { readProof } from "../src/shared/share.js";
import { connectToBot, type SidecarTarget } from "../src/shared/sidecar.js";
import { connectOverSsh } from "../src/shared/ssh-relay.js";
import { type Messenger, SidecarServer } from "../src/sidecar/server.js";
import { MessageStore } from "../src/sidecar/store.js";
import { relay } from "../src/wrapper/relay.js";

/**
 * Sessions on other hosts (#225, step 13), end to end but for ssh itself: a
 * fake ssh process whose pipes run `teleclaude relay` here, which connects
 * to a real sidecar as the account ssh logged into (alice, faked as in the
 * shared-socket tests, or the owner), and the session on the far side names
 * its own user and host.
 */

const OWNER_CHAT = 1001;
const uid = process.getuid?.() ?? 0;
const gid = process.getgid?.() ?? 0;

class Quiet implements Messenger {
  async send(): Promise<number[]> {
    return [1];
  }
}

type FakeChild = ChildProcess & { stdin: PassThrough; stdout: PassThrough; stderr: PassThrough };

describe("a session on another host, through teleclaude relay", () => {
  let dir: string;
  let privateSocket: string;
  let sharedSocket: string;
  let server: SidecarServer;
  let store: MessageStore;
  const open: SidecarConnection[] = [];
  const relays: Promise<number>[] = [];

  async function start(allowed?: string[], trusted?: string[] | "*"): Promise<void> {
    server = new SidecarServer({
      messenger: new Quiet(),
      ownerChatId: OWNER_CHAT,
      canSendTo: (chatId) => chatId === OWNER_CHAT,
      idleTimeoutMs: 60_000,
      onIdle: () => {},
      onShutdown: () => {},
      sessions: store.sessions,
      transfersDir: dir,
      ownUser: "owner",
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
      const target: SidecarTarget = { bot, paths: botPaths(bot.fileKey), configWarnings: [] };
      const running = relay("tcl", {
        resolve: async () => target,
        connect: async () =>
          asOwner ? SidecarConnection.connect(privateSocket) : connectToBot(target.bot),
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

  async function dialIn(user: string, host: string, asOwner = false): Promise<SidecarConnection> {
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
      if (error instanceof SidecarError) {
        return error.code;
      }
      throw error;
    }
    return "accepted";
  }

  async function ownerView(): Promise<Reply> {
    const owner = await SidecarConnection.connect(privateSocket);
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

  it("applies share.users and share.trusted to the name it gives", async () => {
    await server.close();
    // The account ssh logs into reaches the socket as any local user does.
    await start(["alice", "carol"], ["carol"]);
    const dave = connectOverSsh({ destination: "box", command: "tc" }, "tcl", {
      spawn: sshTo(false),
      identity: { user: "dave", host: "laptop" },
    });
    expect(await refusal(dave)).toBe("unauthorized");
    const carol = await dialIn("carol", "laptop");
    await carol.request({ type: "register", sessionId: "c1", label: "carol-proj" });
    await carol.request({ type: "attach", sessionId: "c1" });
    // Trusted: past the owner-only gate, whatever it answers then.
    expect(await refusal(carol.request({ type: "resume-polling", sessionId: "c1" }))).not.toBe(
      "not-shared",
    );
  });

  it("gives the owner's own session on another host the owner's rights; files still as contents", async () => {
    const owner = await dialIn("owner", "laptop", true);
    await owner.request({ type: "register", sessionId: "o1", label: "owner-laptop" });
    await owner.request({ type: "attach", sessionId: "o1" });
    expect(await refusal(owner.request({ type: "resume-polling", sessionId: "o1" }))).not.toBe(
      "not-shared",
    );
    // A path would be read on the sidecar's host, not the session's.
    expect(
      await refusal(
        owner.request({ type: "send-media", sessionId: "o1", files: [{ path: "/etc/passwd" }] }),
      ),
    ).toBe("not-shared");
    const { sessions } = await ownerView();
    const own = sessions?.find((session) => session.label === "owner-laptop");
    expect(own?.viaSsh).toBe(true);
    expect(own?.otherUser).toBeUndefined();
  });

  it("names itself once, before registering, and only once proven", async () => {
    const unproven = await SidecarConnection.connect(sharedSocket);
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
    const owner = await SidecarConnection.connect(privateSocket);
    open.push(owner);
    await owner.request({ type: "register", sessionId: "o2", label: "o2" });
    expect(
      await refusal(
        owner.request({ type: "auth-remote", sessionId: "o2", user: "eve", host: "x" }),
      ),
    ).toBe("bad-request");
  });

  it("ends the relay when the far side hangs up", async () => {
    const carol = await dialIn("carol", "laptop");
    carol.close();
    expect(await relays[0]).toBe(0);
  });
});
