import {
  chmod,
  chown,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Reply, SwitchboardConnection, SwitchboardError } from "../src/shared/client.js";
import { fetchDownload, uploadFile } from "../src/shared/contents.js";
import type {
  BotProfileAsk,
  DownloadRequest,
  SendMediaRequest,
  SessionEvent,
} from "../src/shared/protocol.js";
import { readProof, writeProof } from "../src/shared/share.js";
import { proveUser } from "../src/shared/switchboard.js";
import {
  type IncomingMessage,
  type Messenger,
  type SessionTopics,
  SwitchboardServer,
  type SwitchboardServerOptions,
} from "../src/switchboard/server.js";
import { MessageStore } from "../src/switchboard/store.js";

/**
 * The shared socket (#225, step 12): another OS user's sessions prove who
 * they are, may not act as the owner or name files, and send and fetch files
 * as contents. "Another user" is faked: the proof's owner is taken as alice.
 */

const OWNER_CHAT = 1001;
const uid = process.getuid?.() ?? 0;
const gid = process.getgid?.() ?? 0;

class Quiet implements Messenger {
  async send(): Promise<number[]> {
    return [1];
  }
}

/** A private message from the owner. */
function ownerMessage(text: string): IncomingMessage {
  return {
    text,
    chat: { id: OWNER_CHAT, type: "private" },
    from: { id: OWNER_CHAT, name: "Owner" },
  };
}

describe("a shared socket", () => {
  let dir: string;
  let shareDir: string;
  let privateSocket: string;
  let sharedSocket: string;
  let server: SwitchboardServer;
  let store: MessageStore;
  /** Who the next proof shows: a fake uid, and its name. */
  let proofUid: number;
  let users: Record<number, string>;
  let sent: SendMediaRequest[];
  let downloads: DownloadRequest[];
  /** alice's groups, as `id -G` would give them. */
  let aliceGroups: number[];
  /** A file only the switchboard's user may read (0600). */
  let privateFile: string;
  const open: SwitchboardConnection[] = [];

  async function start(
    allowed?: string[],
    trusted?: string[] | "*",
    extra: Partial<SwitchboardServerOptions> = {},
  ): Promise<void> {
    server = new SwitchboardServer({
      ...extra,
      messenger: new Quiet(),
      ownerChatId: OWNER_CHAT,
      canSendTo: (chatId) => chatId === OWNER_CHAT,
      onShutdown: () => {},
      sessions: store.sessions,
      sessionMessages: store.sessionMessages,
      transfersDir: dir,
      groupsOf: async () => aliceGroups,
      botSettings: () => ({ delegate: { mode: "triage", triage: { model: "haiku" } } }),
      media: {
        async download(request) {
          downloads.push(request);
          const file = path.join(request.dir ?? "", "1001-7.txt");
          await writeFile(file, "x".repeat(700 * 1024));
          return { path: file, size: 700 * 1024, kind: "document" };
        },
        async send(request) {
          sent.push(request);
          // The switchboard's own copy is readable while it sends.
          for (const file of request.files) {
            await stat(file.path ?? "");
          }
          return { messageIds: [42] };
        },
      },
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
        readProof: async (socket, nonce) => {
          await readProof(socket, nonce);
          return proofUid;
        },
        userName: async (id) => users[id],
      },
    );
  }

  async function connectShared(): Promise<SwitchboardConnection> {
    const connection = await SwitchboardConnection.connect(sharedSocket);
    open.push(connection);
    return connection;
  }

  async function asAlice(): Promise<SwitchboardConnection> {
    const connection = await connectShared();
    await proveUser(connection, sharedSocket);
    return connection;
  }

  async function refusal(promise: Promise<Reply>): Promise<string> {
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

  beforeEach(async () => {
    // macOS's per-user TMPDIR (/var/folders/...) is closed to others, so a
    // path under it is refused for another user; /tmp is open to all.
    const base = process.platform === "darwin" ? "/tmp" : tmpdir();
    dir = await mkdtemp(path.join(base, "teleclaude-share-"));
    // On macOS new files take their folder's group (wheel under /tmp), not ours.
    await chown(dir, uid, gid);
    shareDir = path.join(dir, "shared");
    await mkdir(shareDir);
    await chmod(shareDir, 0o1770);
    privateSocket = path.join(dir, "bot.sock");
    sharedSocket = path.join(shareDir, "bot.sock");
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    proofUid = 4242;
    users = { 4242: "alice", 4343: "bob", [uid]: "owner" };
    sent = [];
    downloads = [];
    aliceGroups = [];
    // Others may pass through the test folder, as through a home folder they can enter.
    await chmod(dir, 0o711);
    privateFile = path.join(dir, "private.txt");
    await writeFile(privateFile, "secret");
    await chmod(privateFile, 0o600);
    await start();
  });

  afterEach(async () => {
    for (const connection of open.splice(0)) {
      connection.close();
    }
    await server.close();
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("opens a group socket, 0660, beside the private one", async () => {
    const info = await stat(sharedSocket);
    expect(info.mode & 0o777).toBe(0o660);
    expect(server.sharedSocket).toBe(sharedSocket);
  });

  it("refuses a folder others can enter or that is not sticky", async () => {
    await server.close();
    await chmod(shareDir, 0o775);
    const other = new SwitchboardServer({
      messenger: new Quiet(),
      ownerChatId: OWNER_CHAT,
      canSendTo: () => true,
    });
    await expect(
      other.listenShared({ socket: sharedSocket, group: "g" }, { groupId: async () => gid, uid }),
    ).rejects.toThrow(/outside the group.*sticky|sticky/);
    await other.close();
    await chmod(shareDir, 0o1770);
    await start();
  });

  it("answers nothing before the user is proven", async () => {
    const connection = await connectShared();
    expect(await refusal(connection.request({ type: "status", sessionId: "s" }))).toBe(
      "unauthorized",
    );
  });

  it("refuses a proof without the file, and a nonce used twice", async () => {
    const connection = await connectShared();
    await connection.request({ type: "auth-challenge", sessionId: "auth" });
    expect(await refusal(connection.request({ type: "auth-prove", sessionId: "auth" }))).toBe(
      "unauthorized",
    );
    expect(await refusal(connection.request({ type: "auth-prove", sessionId: "auth" }))).toBe(
      "unauthorized",
    );
  });

  it("takes the proof file's owner as the connection's user", async () => {
    const connection = await connectShared();
    expect(await proveUser(connection, sharedSocket)).toBe("alice");
    const { status } = await connection.request({ type: "status", sessionId: "s" });
    expect(status?.sharedAs).toBe("alice");
    expect(status?.sharedSocket).toBe(sharedSocket);
  });

  it("keeps out users not in share.users", async () => {
    await server.close();
    await start(["bob"]);
    const connection = await connectShared();
    await expect(proveUser(connection, sharedSocket)).rejects.toThrow(/share\.users/);
  });

  it("refuses owner-level requests and files the user can't read", async () => {
    const alice = await asAlice();
    await alice.request({ type: "register", sessionId: "a1", label: "alice-proj" });
    await alice.request({ type: "attach", sessionId: "a1" });
    expect(await refusal(alice.request({ type: "shutdown", sessionId: "a1" }))).toBe("not-shared");
    expect(await refusal(alice.request({ type: "resume-polling", sessionId: "a1" }))).toBe(
      "not-shared",
    );
    // A config reload (/teleclaude reload, the restart tool's reload) is the owner's.
    expect(await refusal(alice.request({ type: "reload-config", sessionId: "a1" }))).toBe(
      "not-shared",
    );
    // Who the bot's people are, and what their work cost, is the owner's to read.
    expect(
      await refusal(alice.request({ type: "usage", sessionId: "a1", range: "today", by: "user" })),
    ).toBe("not-shared");
    // The group watch says where the owner's @all fans out: the owner's alone.
    expect(
      await refusal(
        alice.request({ type: "all-watch", sessionId: "a1", action: "add", chatId: -500 }),
      ),
    ).toBe("not-shared");
    // The bot's profile is its face to everyone: the owner's.
    expect(
      await refusal(
        alice.request({ type: "bot-profile", sessionId: "a1", action: "set", name: "x" }),
      ),
    ).toBe("not-shared");
    expect(
      await refusal(
        alice.request({ type: "download", sessionId: "a1", messageId: 7, dir: "/tmp" }),
      ),
    ).toBe("not-shared");
    expect(
      await refusal(
        alice.request({ type: "send-media", sessionId: "a1", files: [{ path: privateFile }] }),
      ),
    ).toBe("not-shared");
    // A secretary reply's files keep the same path rules.
    expect(
      await refusal(
        alice.request({
          type: "secretary",
          sessionId: "a1",
          action: "reply-media",
          chatId: 77,
          files: [{ path: privateFile }],
        }),
      ),
    ).toBe("not-shared");
    expect(sent).toEqual([]);
  });

  it("makes a trusted user's change to the bot's profile wait for the owner, its photo uploaded", async () => {
    const asks: BotProfileAsk[] = [];
    await server.close();
    await start(undefined, ["alice"], {
      botProfile: async (ask) => {
        asks.push(ask);
        if (ask.photo?.path !== undefined) {
          // The switchboard's own copy, readable while it is asked.
          expect((await readFile(ask.photo.path)).length).toBe(4);
        }
        return { status: "pending", summary: "asked the owner", actionId: 1 };
      },
    });
    const alice = await asAlice();
    await alice.request({ type: "register", sessionId: "a1", label: "alice-proj" });
    await alice.request({ type: "attach", sessionId: "a1" });
    await alice.request({ type: "bot-profile", sessionId: "a1", action: "get" });
    await alice.request({ type: "bot-profile", sessionId: "a1", action: "set", name: "Helper" });
    const local = path.join(dir, "face.jpg");
    await writeFile(local, Buffer.from([0xff, 0xd8, 0xff, 0xe0]));
    const upload = await uploadFile(alice, "a1", local);
    await alice.request({ type: "bot-profile", sessionId: "a1", action: "set", photo: { upload } });
    expect(asks[0]).toEqual({ action: "get" });
    expect(asks[1]).toEqual({ action: "set", name: "Helper", confirm: true });
    expect(asks[2]).toMatchObject({
      action: "set",
      confirm: true,
      photo: { path: expect.any(String) },
    });
    expect(asks[2]?.photo?.path?.startsWith(dir)).toBe(true);
    // A path the switchboard's user may read but alice may not is refused.
    expect(
      await refusal(
        alice.request({
          type: "bot-profile",
          sessionId: "a1",
          action: "set",
          photo: { path: privateFile },
        }),
      ),
    ).toBe("not-shared");
    expect(asks).toHaveLength(3);
  });

  it("shares busy folders between one user's runners only, never across users", async () => {
    const report = (instance: string, runner: string, folder: string) => ({
      instance,
      runner,
      seq: 1,
      folders: [{ name: runner, folder }],
    });
    const wrapOn = async (
      connection: SwitchboardConnection,
      sessionId: string,
      busy: ReturnType<typeof report>,
    ) => {
      const events: SessionEvent[] = [];
      connection.onEvent((event) => events.push(event));
      await connection.request({
        type: "runner",
        sessionId,
        name: sessionId,
        spawnProtocol: 2,
        busy,
      });
      return events;
    };
    const lastBusy = (events: SessionEvent[]) =>
      events.filter((event) => event.type === "busy-folders").at(-1);
    const owner = await SwitchboardConnection.connect(privateSocket);
    open.push(owner);
    const ownerEvents = await wrapOn(owner, "o1", report("owner-1", "mine", "/home/owner/a"));
    const aliceOne = await wrapOn(
      await asAlice(),
      "a1",
      report("alice-1", "alice-front", "/home/alice/a"),
    );
    const aliceTwo = await wrapOn(
      await asAlice(),
      "a2",
      report("alice-2", "alice-back", "/home/alice/b"),
    );
    await vi.waitFor(() =>
      expect(lastBusy(aliceOne)).toEqual({
        type: "busy-folders",
        folders: [{ name: "alice-back", folder: "/home/alice/b", runner: "alice-back" }],
      }),
    );
    await vi.waitFor(() =>
      expect(lastBusy(aliceTwo)).toEqual({
        type: "busy-folders",
        folders: [{ name: "alice-front", folder: "/home/alice/a", runner: "alice-front" }],
      }),
    );
    // The owner's runner hears of none of alice's folders, and she of none of the owner's.
    expect(lastBusy(ownerEvents)).toEqual({ type: "busy-folders", folders: [] });
    for (const events of [aliceOne, aliceTwo]) {
      expect(JSON.stringify(events)).not.toContain("/home/owner");
    }
  });

  it("does not gate spawns: an untrusted user's session may ask (#258 adds gating later)", async () => {
    const alice = await asAlice();
    await alice.request({ type: "register", sessionId: "a1", label: "alice-proj" });
    await alice.request({ type: "attach", sessionId: "a1" });
    // Past the gate: no runner runs here, so the spawn itself fails.
    expect(
      await refusal(
        alice.request({ type: "spawn", sessionId: "a1", spec: { folder: { kind: "root" } } }),
      ),
    ).toBe("spawn-failed");
  });

  it("gives a trusted user's sessions the owner's rights, but not files they can't read", async () => {
    await server.close();
    const actors: unknown[] = [];
    await start(undefined, ["alice"], {
      storeJobs: (action, actor) => {
        actors.push({ kind: action.kind, ...actor });
        return "done";
      },
      jobs: () => ({
        jobs: [
          { name: "ops", schedule: "0 9 * * *", timezone: "UTC", owner: "operator" },
          { name: "bobs", schedule: "0 9 * * *", timezone: "UTC", owner: "user:bob" },
        ],
      }),
    });
    const alice = await asAlice();
    await alice.request({ type: "register", sessionId: "a1", label: "alice-proj" });
    await alice.request({ type: "attach", sessionId: "a1" });
    // Past the gate: whatever it answers, it is not the owner-only refusal.
    expect(await refusal(alice.request({ type: "resume-polling", sessionId: "a1" }))).not.toBe(
      "not-shared",
    );
    const { status } = await alice.request({ type: "status", sessionId: "a1" });
    expect(status?.sharedAs).toBe("alice");
    expect(status?.sharedTrusted).toBe(true);
    // The switchboard runs as the owner: a path alice can't read herself is refused.
    expect(
      await refusal(
        alice.request({ type: "send-media", sessionId: "a1", files: [{ path: privateFile }] }),
      ),
    ).toBe("not-shared");
    expect(
      await refusal(
        alice.request({ type: "download", sessionId: "a1", messageId: 7, dir: "/tmp" }),
      ),
    ).toBe("not-shared");
    // Jobs: past the gate. A trusted user sees every job; one she makes is hers, as her
    // connection proved, and she is not the operator (who alone unjails).
    const listed = await alice.request({ type: "jobs", sessionId: "a1" });
    expect(listed.jobs?.jobs.map((job) => job.name)).toEqual(["ops", "bobs"]);
    const made = await alice.request({
      type: "jobs",
      sessionId: "a1",
      action: {
        kind: "create",
        name: "alices",
        spec: { schedule: "0 9 * * *", program: { kind: "job", name: "digest" } },
      },
    });
    expect(made.jobs?.changed).toBe("done");
    expect(actors).toEqual([
      {
        kind: "create",
        owner: { kind: "os-user", user: "alice" },
        operator: false,
        by: expect.objectContaining({ kind: "session" }),
      },
    ]);
    expect(sent).toEqual([]);
  });

  it("shows an untrusted user only her own jobs, and lets her make them", async () => {
    await server.close();
    const actors: unknown[] = [];
    await start(undefined, undefined, {
      storeJobs: (_action, actor) => {
        actors.push(actor.owner);
        return "done";
      },
      jobs: () => ({
        jobs: [
          { name: "ops", schedule: "0 9 * * *", timezone: "UTC" },
          { name: "alices", schedule: "0 9 * * *", timezone: "UTC", owner: "user:alice" },
        ],
      }),
    });
    const alice = await asAlice();
    await alice.request({ type: "register", sessionId: "a1", label: "alice-proj" });
    const listed = await alice.request({ type: "jobs", sessionId: "a1" });
    expect(listed.jobs?.jobs.map((job) => job.name)).toEqual(["alices"]);
    await alice.request({
      type: "jobs",
      sessionId: "a1",
      action: { kind: "remove", name: "alices" },
    });
    expect(actors).toEqual([{ kind: "os-user", user: "alice" }]);
  });

  it("never makes an untrusted user's session the front desk by itself; the owner's /frontdesk does", async () => {
    const alice = await asAlice();
    await alice.request({ type: "register", sessionId: "a1", label: "alice-proj" });
    const hers = await alice.request({
      type: "attach",
      sessionId: "a1",
      takeover: true,
      roles: ["front-desk"],
      identity: { name: "helper" },
    });
    // Alone, capable, even asking to take over: no front desk.
    expect(server.isAttached).toBe(false);
    expect(await server.deliverMessage(ownerMessage("for the front desk"))).toBe(false);

    const owner = await SwitchboardConnection.connect(privateSocket);
    open.push(owner);
    const ownerEvents: SessionEvent[] = [];
    owner.onEvent((event) => ownerEvents.push(event));
    await owner.request({ type: "register", sessionId: "own", label: "owner-proj" });
    await owner.request({ type: "attach", sessionId: "own", identity: { name: "main" } });
    // The owner's session takes the role, and gets what was held.
    await vi.waitFor(() =>
      expect(ownerEvents).toContainEqual(
        expect.objectContaining({ type: "message", text: "for the front desk" }),
      ),
    );
    let { sessions } = await owner.request({ type: "sessions", sessionId: "own" });
    expect(sessions?.find((entry) => entry.frontDesk)?.name).toBe("main");
    expect(sessions?.find((entry) => entry.name === "helper")?.otherUser).toBe("limited");

    // Only the owner gives it the role.
    const choice = await server.makeFrontDesk(hers.identity?.id ?? "");
    expect(choice.status).toBe("moved");
    ({ sessions } = await owner.request({ type: "sessions", sessionId: "own" }));
    expect(sessions?.find((entry) => entry.frontDesk)?.name).toBe("helper");
  });

  it("lets a trusted user's session take the front desk like the owner's", async () => {
    await server.close();
    await start(undefined, ["alice"]);
    const alice = await asAlice();
    await alice.request({ type: "register", sessionId: "a1", label: "alice-proj" });
    await alice.request({ type: "attach", sessionId: "a1", identity: { name: "helper" } });
    expect(server.isAttached).toBe(true);
    const { sessions } = await alice.request({ type: "sessions", sessionId: "a1" });
    expect(sessions?.[0]).toMatchObject({ name: "helper", frontDesk: true, otherUser: "trusted" });
  });

  it('trusts everyone the share lets in with trusted: "*"', async () => {
    await server.close();
    await start(["alice"], "*");
    const alice = await asAlice();
    await alice.request({ type: "register", sessionId: "a1", label: "alice-proj" });
    await alice.request({ type: "attach", sessionId: "a1", identity: { name: "helper" } });
    expect(server.isAttached).toBe(true);
    expect(await refusal(alice.request({ type: "resume-polling", sessionId: "a1" }))).not.toBe(
      "not-shared",
    );
    const { status } = await alice.request({ type: "status", sessionId: "a1" });
    expect(status?.sharedTrusted).toBe(true);
    // Still no paths alice couldn't read herself.
    expect(
      await refusal(
        alice.request({ type: "send-media", sessionId: "a1", files: [{ path: privateFile }] }),
      ),
    ).toBe("not-shared");
    const owner = await SwitchboardConnection.connect(privateSocket);
    open.push(owner);
    await owner.request({ type: "register", sessionId: "own", label: "owner-proj" });
    const mine = await owner.request({ type: "status", sessionId: "own" });
    expect(mine.status?.sharedTrustedUsers).toEqual(["*"]);
  });

  it("lists the owner-only extension tools to the owner's own sessions and a trusted user's only", async () => {
    const callers: { tool: string; owner?: boolean }[] = [];
    const extensions: SwitchboardServerOptions["extensions"] = {
      list: () => ({
        tools: ["github_token", "github_app_create"].map((name) => ({
          name,
          extension: "github",
          description: name,
          inputSchema: { type: "object" },
        })),
        skill: "",
        extensions: ["github"],
      }),
      call: async (tool, _input, caller) => {
        callers.push({ tool, ...(caller.owner !== undefined && { owner: caller.owner }) });
        return { text: "called" };
      },
      command: async () => "",
      ownerTool: (name) => name === "github_app_create",
    };
    const names = async (connection: SwitchboardConnection, sessionId: string) =>
      (await connection.request({ type: "extensions", sessionId })).extensions?.tools.map(
        (tool) => tool.name,
      );
    for (const trusted of [undefined, ["alice"]]) {
      await server.close();
      await start(undefined, trusted, { extensions });
      const alice = await asAlice();
      await alice.request({ type: "register", sessionId: "a1", label: "alice-proj" });
      await alice.request({ type: "attach", sessionId: "a1" });
      expect(await names(alice, "a1")).toEqual(
        trusted === undefined ? ["github_token"] : ["github_token", "github_app_create"],
      );
      // A call still reaches the host, which refuses an owner-only tool to a caller not the owner.
      await alice.request({
        type: "extension-call",
        sessionId: "a1",
        tool: "github_app_create",
        input: {},
      });
      const owner = await SwitchboardConnection.connect(privateSocket);
      open.push(owner);
      await owner.request({ type: "register", sessionId: "own", label: "owner-proj" });
      await owner.request({ type: "attach", sessionId: "own" });
      expect(await names(owner, "own")).toEqual(["github_token", "github_app_create"]);
    }
    expect(callers).toEqual([
      { tool: "github_app_create", owner: false },
      { tool: "github_app_create", owner: true },
    ]);
  });

  it("lists and lets runner restarts to the owner's and a trusted user's sessions only", async () => {
    for (const trusted of [undefined, ["alice"]]) {
      await server.close();
      await start(undefined, trusted);
      const alice = await asAlice();
      await alice.request({ type: "register", sessionId: "a1", label: "alice-proj" });
      await alice.request({ type: "attach", sessionId: "a1" });
      const listed = await alice.request({ type: "extensions", sessionId: "a1" });
      expect(listed.extensions?.ownerTools).toEqual(
        trusted === undefined ? undefined : ["runner_restart"],
      );
      // Untrusted: refused at the gate. Trusted: past it (no runner runs her session).
      expect(
        await refusal(alice.request({ type: "runner-restart", sessionId: "a1", when: "now" })),
      ).toBe(trusted === undefined ? "not-shared" : "runner-restart-failed");
    }
  });

  describe("paths from another user on this host", () => {
    let pub: string;

    beforeEach(async () => {
      pub = path.join(dir, "pub");
      await mkdir(pub);
      await chmod(pub, 0o755);
    });

    async function aliceSends(file: string): Promise<string> {
      const alice = await asAlice();
      await alice.request({ type: "register", sessionId: "a1", label: "alice-proj" });
      await alice.request({ type: "attach", sessionId: "a1" });
      return refusal(
        alice.request({ type: "send-media", sessionId: "a1", files: [{ path: file }] }),
      );
    }

    it("takes a world-readable file by its path", async () => {
      const file = path.join(pub, "world.txt");
      await writeFile(file, "hi");
      await chmod(file, 0o644);
      expect(await aliceSends(file)).toBe("accepted");
      expect(sent[0]?.files[0]?.path).toBe(file);
    });

    it("refuses a group-readable file when the user is not in its group", async () => {
      const file = path.join(pub, "group.txt");
      await writeFile(file, "hi");
      await chmod(file, 0o640);
      expect(await aliceSends(file)).toBe("not-shared");
      expect(sent).toEqual([]);
    });

    it("takes a group-readable file when the user is in its group", async () => {
      aliceGroups = [gid];
      const file = path.join(pub, "group.txt");
      await writeFile(file, "hi");
      await chmod(file, 0o640);
      expect(await aliceSends(file)).toBe("accepted");
    });

    it("refuses the owner's private file, also through a symlink", async () => {
      expect(await aliceSends(privateFile)).toBe("not-shared");
      const link = path.join(pub, "link.txt");
      await symlink(privateFile, link);
      expect(await aliceSends(link)).toBe("not-shared");
      expect(sent).toEqual([]);
    });

    it("refuses a readable file in a folder the user can't pass through", async () => {
      const closed = path.join(dir, "closed");
      await mkdir(closed);
      await chmod(closed, 0o700);
      const file = path.join(closed, "world.txt");
      await writeFile(file, "hi");
      await chmod(file, 0o644);
      expect(await aliceSends(file)).toBe("not-shared");
    });

    it("checks every file of an app folder to publish", async () => {
      const app = path.join(pub, "app");
      await mkdir(app);
      await chmod(app, 0o755);
      await writeFile(path.join(app, "index.html"), "<p>hi</p>");
      await chmod(path.join(app, "index.html"), 0o644);
      await writeFile(path.join(app, "secret.json"), "{}");
      await chmod(path.join(app, "secret.json"), 0o600);
      const alice = await asAlice();
      await alice.request({ type: "register", sessionId: "a1", label: "alice-proj" });
      await alice.request({ type: "attach", sessionId: "a1" });
      const publish = () =>
        alice.request({ type: "apps", sessionId: "a1", action: { kind: "publish", dir: app } });
      expect(await refusal(publish())).toBe("not-shared");
      await chmod(path.join(app, "secret.json"), 0o644);
      // Past the path check: this test switchboard has no apps, so it says so.
      expect(await refusal(publish())).not.toBe("not-shared");
    });

    it("publishes apps as the operator's only for the owner's own sessions, never a trusted user's", async () => {
      const app = path.join(pub, "app");
      await mkdir(app);
      await chmod(app, 0o755);
      await writeFile(path.join(app, "index.html"), "<p>hi</p>");
      await chmod(path.join(app, "index.html"), 0o644);
      const publishers: { operator: boolean }[] = [];
      await server.close();
      await start(undefined, ["alice"], {
        apps: async (_action, publisher) => {
          publishers.push(publisher);
          return { summary: "published" };
        },
      });
      const alice = await asAlice();
      await alice.request({ type: "register", sessionId: "a1", label: "alice-proj" });
      await alice.request({ type: "attach", sessionId: "a1" });
      await alice.request({ type: "apps", sessionId: "a1", action: { kind: "publish", dir: app } });
      await alice.request({ type: "detach", sessionId: "a1" });
      const owner = await SwitchboardConnection.connect(privateSocket);
      open.push(owner);
      await owner.request({ type: "register", sessionId: "own", label: "owner-proj" });
      await owner.request({ type: "attach", sessionId: "own", takeover: true });
      await owner.request({
        type: "apps",
        sessionId: "own",
        action: { kind: "publish", dir: app },
      });
      expect(publishers).toEqual([{ operator: false }, { operator: true }]);
    });

    it("never takes a path for sticker files it would write as the owner", async () => {
      const alice = await asAlice();
      await alice.request({ type: "register", sessionId: "a1", label: "alice-proj" });
      await alice.request({ type: "attach", sessionId: "a1" });
      expect(
        await refusal(
          alice.request({
            type: "stickers",
            sessionId: "a1",
            action: { kind: "create", source: { path: path.join(pub, "x.png") }, dir: pub },
          }),
        ),
      ).toBe("not-shared");
    });
  });

  it("keeps each user's sessions their own", async () => {
    const owner = await SwitchboardConnection.connect(privateSocket);
    open.push(owner);
    await owner.request({ type: "register", sessionId: "own", label: "owner-proj" });
    const alice = await asAlice();
    expect(await refusal(alice.request({ type: "detach", sessionId: "own" }))).toBe("unauthorized");
    expect(
      await refusal(alice.request({ type: "register", sessionId: "own", label: "mine now" })),
    ).toBe("unauthorized");
  });

  it("records the proven user, and never hands alice another user's identity", async () => {
    const owner = await SwitchboardConnection.connect(privateSocket);
    open.push(owner);
    await owner.request({ type: "register", sessionId: "own", label: "owner-proj" });
    const mine = await owner.request({
      type: "attach",
      sessionId: "own",
      identity: { name: "main", user: "owner" },
    });
    const ownerIdentity = mine.identity?.id ?? "";
    const alice = await asAlice();
    await alice.request({ type: "register", sessionId: "a1", label: "alice-proj" });
    const attached = await alice.request({
      type: "attach",
      sessionId: "a1",
      takeover: true,
      identity: { id: ownerIdentity, name: "main", user: "root" },
    });
    expect(attached.identity?.id).not.toBe(ownerIdentity);
    const { sessions } = await owner.request({ type: "sessions", sessionId: "own" });
    const hers = sessions?.find((entry) => entry.identity === attached.identity?.id);
    expect(hers?.user).toBe("alice");
    expect(sessions?.some((entry) => entry.identity === ownerIdentity)).toBe(true);
  });

  it("never places alice's runner in another user's identity's topic", async () => {
    await server.close();
    // The owner's chat has topics; each identity's own, and topics by name from 900.
    const own = new Map<string, number>();
    let next = 900;
    const topics: SessionTopics = {
      enable: async () => true,
      ensure: async (identity) => {
        const known = own.get(identity) ?? next++;
        own.set(identity, known);
        return known;
      },
      known: (identity) => own.get(identity),
      identityOf: (threadId) => [...own].find(([, thread]) => thread === threadId)?.[0],
      status: async () => undefined,
      adopt: (identity, threadId) => {
        own.set(identity, threadId);
      },
    };
    await start(undefined, undefined, { sessionTopics: topics, runnerTopic: async () => next++ });
    const owner = await SwitchboardConnection.connect(privateSocket);
    open.push(owner);
    await owner.request({ type: "register", sessionId: "own", label: "owner-proj" });
    const mine = await owner.request({
      type: "attach",
      sessionId: "own",
      identity: { name: "main", user: "owner" },
    });
    const ownerIdentity = mine.identity?.id ?? "";
    // Its own topic (made when a second session attached, say).
    const ownerTopic = 77;
    own.set(ownerIdentity, ownerTopic);
    // The owner's session went away: only the user check stands between alice and its topic.
    await owner.request({ type: "detach", sessionId: "own" });
    const alice = await asAlice();
    await alice.request({ type: "register", sessionId: "a1", label: "alice-proj" });
    const linked = await alice.request({
      type: "runner",
      sessionId: "a1",
      name: "main",
      identity: ownerIdentity,
    });
    expect(linked.runner?.threadId).toBeDefined();
    expect(linked.runner?.threadId).not.toBe(ownerTopic);
  });

  it("lets alice's session resume by its identity after it restarted, and only then", async () => {
    const first = await asAlice();
    await first.request({ type: "register", sessionId: "a1", label: "alice-proj" });
    const attached = await first.request({
      type: "attach",
      sessionId: "a1",
      identity: { name: "poc" },
    });
    const id = attached.identity?.id ?? "";
    // Her session dies with its bridge; it comes back under a new harness id.
    first.close();
    await vi.waitFor(async () => {
      const { sessions } = await (await asAlice()).request({ type: "sessions", sessionId: "x" });
      expect(sessions?.some((entry) => entry.identity === id)).toBe(false);
    });
    const again = await asAlice();
    await again.request({ type: "register", sessionId: "a2", label: "alice-proj" });
    const resumed = await again.request({
      type: "attach",
      sessionId: "a2",
      resume: true,
      identity: { id, name: "poc" },
    });
    expect(resumed.identity?.id).toBe(id);
    // Detached on purpose: a later restart does not resume.
    await again.request({ type: "detach", sessionId: "a2" });
    const third = await asAlice();
    await third.request({ type: "register", sessionId: "a3", label: "alice-proj" });
    expect(
      await refusal(
        third.request({
          type: "attach",
          sessionId: "a3",
          resume: true,
          identity: { id, name: "poc" },
        }),
      ),
    ).toBe("not-resumable");
  });

  it("carries messages between alice's and the owner's sessions, naming her (#225, step 11)", async () => {
    const owner = await SwitchboardConnection.connect(privateSocket);
    open.push(owner);
    const ownerEvents: SessionEvent[] = [];
    owner.onEvent((event) => ownerEvents.push(event));
    await owner.request({ type: "register", sessionId: "own", label: "owner-proj" });
    const mine = await owner.request({
      type: "attach",
      sessionId: "own",
      identity: { name: "main", user: "owner" },
    });
    const alice = await asAlice();
    const aliceEvents: SessionEvent[] = [];
    alice.onEvent((event) => aliceEvents.push(event));
    await alice.request({ type: "register", sessionId: "a1", label: "alice-proj" });
    // She says she is root; the proof says alice.
    const hers = await alice.request({
      type: "attach",
      sessionId: "a1",
      identity: { name: "helper", user: "root" },
    });
    await alice.request({ type: "session-send", sessionId: "a1", to: "main", text: "done" });
    await vi.waitFor(() =>
      expect(ownerEvents.some((event) => event.type === "session-message")).toBe(true),
    );
    expect(ownerEvents.find((event) => event.type === "session-message")).toMatchObject({
      text: "done",
      from: { identity: hers.identity?.id, name: "helper", user: "alice", otherUser: true },
    });

    await owner.request({
      type: "session-send",
      sessionId: "own",
      to: hers.identity?.id ?? "",
      text: "thanks",
    });
    await vi.waitFor(() =>
      expect(aliceEvents.find((event) => event.type === "session-message")).toMatchObject({
        text: "thanks",
        from: { identity: mine.identity?.id, name: "main", user: "owner" },
      }),
    );
  });

  it("reads alice's session only the messages it sent or received; the owner's read all", async () => {
    const owner = await SwitchboardConnection.connect(privateSocket);
    open.push(owner);
    await owner.request({ type: "register", sessionId: "own", label: "owner-proj" });
    await owner.request({ type: "attach", sessionId: "own", identity: { name: "main" } });
    const other = await SwitchboardConnection.connect(privateSocket);
    open.push(other);
    await other.request({ type: "register", sessionId: "own2", label: "owner-proj" });
    await other.request({ type: "attach", sessionId: "own2", identity: { name: "second" } });
    const alice = await asAlice();
    await alice.request({ type: "register", sessionId: "a1", label: "alice-proj" });
    await alice.request({ type: "attach", sessionId: "a1", identity: { name: "helper" } });
    await alice.request({ type: "session-send", sessionId: "a1", to: "main", text: "done" });
    await owner.request({ type: "session-send", sessionId: "own", to: "helper", text: "thanks" });
    await owner.request({ type: "session-send", sessionId: "own", to: "second", text: "ours" });
    const range = { kind: "last" as const, count: 10 };
    const hers = await alice.request({ type: "session-history", sessionId: "a1", range });
    expect(hers.sessionHistory?.scope).toBe("own");
    expect(hers.sessionHistory?.messages.map((m) => m.text)).toEqual(["done", "thanks"]);
    expect(hers.sessionHistory?.messages[0]).toMatchObject({
      from: { name: "helper" },
      to: [{ name: "main" }],
      target: "main",
      attribution: { kind: "unknown" },
    });
    // Naming another session narrows her own; it never widens them.
    const narrowed = await alice.request({
      type: "session-history",
      sessionId: "a1",
      range,
      with: "second",
    });
    expect(narrowed.sessionHistory?.messages).toEqual([]);
    const all = await owner.request({ type: "session-history", sessionId: "own", range });
    expect(all.sessionHistory?.scope).toBe("all");
    expect(all.sessionHistory?.messages.map((m) => m.text)).toEqual(["done", "thanks", "ours"]);
  });

  it("names alice's session after her when its name is taken, and lets her rename it (#231)", async () => {
    const owner = await SwitchboardConnection.connect(privateSocket);
    open.push(owner);
    await owner.request({ type: "register", sessionId: "own", label: "owner-proj" });
    await owner.request({ type: "attach", sessionId: "own", identity: { name: "teleclaude" } });
    const alice = await asAlice();
    await alice.request({ type: "register", sessionId: "a1", label: "alice-proj" });
    const hers = await alice.request({
      type: "attach",
      sessionId: "a1",
      identity: { name: "teleclaude" },
    });
    expect(hers.identity?.name).toBe("teleclaude@alice");
    // Naming itself is not owner-level: her session may do it, for itself only.
    const renamed = await alice.request({ type: "rename", sessionId: "a1", name: "tcld-whq" });
    expect(renamed.identity?.name).toBe("tcld-whq");
    expect(await refusal(alice.request({ type: "rename", sessionId: "own", name: "mine" }))).toBe(
      "unauthorized",
    );
    const { sessions } = await owner.request({ type: "sessions", sessionId: "own" });
    expect(sessions?.map((entry) => entry.name).sort()).toEqual(["tcld-whq", "teleclaude"]);
  });

  it("gives the bot's defaults to other users' sessions", async () => {
    const alice = await asAlice();
    const { botSettings } = await alice.request({ type: "bot-settings", sessionId: "a1" });
    expect(botSettings?.delegate?.mode).toBe("triage");
  });

  it("sends uploaded files and hands downloads back as contents", async () => {
    const alice = await asAlice();
    await alice.request({ type: "register", sessionId: "a1", label: "alice-proj" });
    await alice.request({ type: "attach", sessionId: "a1" });
    const local = path.join(dir, "photo.png");
    const bytes = Buffer.alloc(1300 * 1024, 7);
    await writeFile(local, bytes);
    const upload = await uploadFile(alice, "a1", local);
    await alice.request({ type: "send-media", sessionId: "a1", files: [{ upload }] });
    expect(sent).toHaveLength(1);
    const copy = sent[0]?.files[0]?.path ?? "";
    expect(copy.endsWith(".png")).toBe(true);
    expect(copy.startsWith(dir)).toBe(true);

    const { download } = await alice.request({
      type: "download",
      sessionId: "a1",
      messageId: 7,
      contents: true,
    });
    expect(download?.path).toBe("1001-7.txt");
    const into = path.join(dir, "mine");
    await mkdir(into);
    const written = await fetchDownload(
      alice,
      "a1",
      download?.transfer ?? "",
      into,
      download?.path ?? "",
    );
    expect((await readFile(written)).length).toBe(700 * 1024);
    // Fetched once: the switchboard's copy is gone.
    expect(
      await refusal(
        alice.request({
          type: "fetch",
          sessionId: "a1",
          transfer: download?.transfer ?? "",
          offset: 0,
        }),
      ),
    ).toBe("transfer-failed");
  });

  it("hands alice's files to the owner's session through the group's hand-off folder", async () => {
    const owner = await SwitchboardConnection.connect(privateSocket);
    open.push(owner);
    const ownerEvents: SessionEvent[] = [];
    owner.onEvent((event) => ownerEvents.push(event));
    await owner.request({ type: "register", sessionId: "own", label: "owner-proj" });
    await owner.request({
      type: "attach",
      sessionId: "own",
      identity: { name: "main" },
      features: ["hand-offs"],
    });
    const alice = await asAlice();
    await alice.request({ type: "register", sessionId: "a1", label: "alice-proj" });
    await alice.request({
      type: "attach",
      sessionId: "a1",
      identity: { name: "helper" },
      features: ["hand-offs"],
    });

    // A path she can't read herself is refused, whatever the switchboard could read.
    expect(
      await refusal(
        alice.request({
          type: "session-send",
          sessionId: "a1",
          to: "main",
          text: "x",
          files: [{ path: privateFile }],
        }),
      ),
    ).toBe("not-shared");

    const local = path.join(dir, "result.txt");
    await writeFile(local, "done by alice");
    const upload = await uploadFile(alice, "a1", local);
    await alice.request({
      type: "session-send",
      sessionId: "a1",
      to: "main",
      text: "results",
      files: [{ upload }],
    });
    await vi.waitFor(() =>
      expect(ownerEvents.some((event) => event.type === "session-message")).toBe(true),
    );
    const message = ownerEvents.find(
      (event): event is Extract<SessionEvent, { type: "session-message" }> =>
        event.type === "session-message",
    );
    const copy = message?.files?.[0];
    expect(copy?.name).toBe("result.txt");
    // Next to the shared socket, the group's to read (every member's, not only the recipient's).
    expect(copy?.path.startsWith(path.join(shareDir, "bot.hand-offs"))).toBe(true);
    expect(await readFile(copy?.path ?? "", "utf8")).toBe("done by alice");
    const info = await stat(copy?.path ?? "");
    expect(info.mode & 0o777).toBe(0o640);
    expect(info.gid).toBe(gid);
  });

  it("lets nobody else use a connection's upload", async () => {
    const alice = await asAlice();
    const local = path.join(dir, "note.txt");
    await writeFile(local, "hello");
    const upload = await uploadFile(alice, "a1", local);
    const other = await asAlice();
    expect(
      await refusal(other.request({ type: "upload", sessionId: "a1", upload, data: "aGk=" })),
    ).toBe("transfer-failed");
  });
});

describe("proof files", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-proof-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("names its creator, and is gone once read", async () => {
    const socket = path.join(dir, "bot.sock");
    const nonce = "0123456789abcdef0123456789abcdef";
    const file = await writeProof(socket, nonce);
    expect(await readProof(socket, nonce)).toBe(uid);
    await expect(stat(file)).rejects.toThrow();
  });

  it("refuses a file that is there already, and a bad nonce", async () => {
    const socket = path.join(dir, "bot.sock");
    const nonce = "0123456789abcdef0123456789abcdef";
    await writeFile(path.join(dir, `.proof-${nonce}`), "");
    await expect(writeProof(socket, nonce)).rejects.toThrow();
    await expect(writeProof(socket, "../../etc")).rejects.toThrow(/invalid/);
  });
});

describe("opening the shared socket again", () => {
  let dir: string;
  let shareDir: string;
  let sharedSocket: string;
  let server: SwitchboardServer;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-share-retry-"));
    await chown(dir, uid, gid);
    shareDir = path.join(dir, "shared");
    await mkdir(shareDir);
    await chmod(shareDir, 0o1770);
    sharedSocket = path.join(shareDir, "bot.sock");
    server = new SwitchboardServer({
      messenger: new Quiet(),
      ownerChatId: OWNER_CHAT,
      canSendTo: () => true,
    });
  });

  afterEach(async () => {
    await server.close();
    vi.useRealTimers();
    await rm(dir, { recursive: true, force: true });
  });

  it("names both groups, says why in status, retries every minute and logs each reason once", async () => {
    // The folder's group (ours) is not the one the config names, until it is.
    let configuredGid = gid + 1;
    const failures: string[] = [];
    let listening = 0;
    await server.startShared(
      { socket: sharedSocket, group: "teleclaude" },
      {
        groupId: async () => configuredGid,
        groupName: async (id) => (id === gid ? "zmij" : undefined),
        uid,
      },
      { onListening: () => listening++, onFailure: (error) => failures.push(error) },
    );
    expect(server.sharedSocket).toBeUndefined();
    expect(failures).toEqual([
      `share: ${shareDir} belongs to another group (zmij (${gid}), not teleclaude (${gid + 1}))`,
    ]);
    expect(server.sharedSocketError).toBe(failures[0]);

    // The same reason a minute later: tried again, not logged again.
    await vi.advanceTimersByTimeAsync(60_000);
    await vi.waitFor(() => expect(vi.getTimerCount()).toBe(1));
    expect(failures).toHaveLength(1);

    // Fixed: the next try opens it, and says so once.
    configuredGid = gid;
    await vi.advanceTimersByTimeAsync(60_000);
    await vi.waitFor(() => expect(server.sharedSocket).toBe(sharedSocket));
    expect(listening).toBe(1);
    expect(server.sharedSocketError).toBeUndefined();
    expect((await stat(sharedSocket)).mode & 0o777).toBe(0o660);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("tells the owner's status why the shared socket is not open", async () => {
    const privateSocket = path.join(dir, "bot.sock");
    await server.listen(privateSocket);
    await server.startShared(
      { socket: sharedSocket, group: "teleclaude" },
      { groupId: async () => undefined, uid },
      { onListening: () => {}, onFailure: () => {} },
    );
    const connection = await SwitchboardConnection.connect(privateSocket);
    try {
      const { status } = await connection.request({ type: "status", sessionId: "s" });
      expect(status?.sharedSocket).toBeUndefined();
      expect(status?.sharedSocketError).toBe("share: there is no group teleclaude");
    } finally {
      connection.close();
    }
  });

  it("logs a new reason, and stops trying once closed", async () => {
    let facts = 0;
    const failures: string[] = [];
    await server.startShared(
      { socket: sharedSocket, group: "teleclaude" },
      {
        groupId: async () => (facts++ === 0 ? undefined : gid + 1),
        groupName: async () => undefined,
        uid,
      },
      { onListening: () => {}, onFailure: (error) => failures.push(error) },
    );
    await vi.advanceTimersByTimeAsync(60_000);
    await vi.waitFor(() => expect(failures).toHaveLength(2));
    expect(failures[0]).toBe("share: there is no group teleclaude");
    expect(failures[1]).toMatch(/another group \(gid \d+, not teleclaude \(\d+\)\)/);
    await server.close();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(failures).toHaveLength(2);
  });
});
