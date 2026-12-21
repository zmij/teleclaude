import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir, userInfo } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SwitchboardConnection, type SwitchboardError } from "../src/shared/client.js";
import { type Messenger, SwitchboardServer } from "../src/switchboard/server.js";

const OWNER = 1001;

class Recorder implements Messenger {
  readonly sent: { chatId: number; text: string }[] = [];
  async send(chatId: number, text: string): Promise<number[]> {
    this.sent.push({ chatId, text });
    return [this.sent.length];
  }
}

/** The envoy's link (docs/design/user-login.md#a-bot-opts-in), as the switchboard takes it. */
describe("an envoy's link", () => {
  let dir: string;
  let socketPath: string;
  let server: SwitchboardServer;
  let messenger: Recorder;
  let account: string | undefined;
  let steps: { account: string; login: string; step: unknown }[];
  let closed: { account: string; why?: string }[];
  const open: SwitchboardConnection[] = [];

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-envoy-link-"));
    socketPath = path.join(dir, "bot.sock");
    messenger = new Recorder();
    account = "personal";
    steps = [];
    closed = [];
    server = new SwitchboardServer({
      messenger,
      ownerChatId: OWNER,
      canSendTo: (chatId) => chatId === OWNER,
      idleTimeoutMs: 60_000,
      onIdle: () => {},
      envoyAccount: async () => account,
      envoyLogin: (name, login, step) => steps.push({ account: name, login, step }),
      envoyLinkClosed: (name, why) =>
        closed.push({ account: name, ...(why !== undefined && { why }) }),
    });
    await server.listen(socketPath);
  });

  afterEach(async () => {
    for (const connection of open.splice(0)) {
      connection.close();
    }
    await server.close();
    await rm(dir, { recursive: true, force: true });
  });

  async function connect(): Promise<SwitchboardConnection> {
    const connection = await SwitchboardConnection.connect(socketPath);
    open.push(connection);
    return connection;
  }

  const link = (userId = OWNER, name = "personal") => ({
    type: "envoy" as const,
    sessionId: `envoy:${name}`,
    account: name,
    userId,
    version: "1.2.3",
  });

  async function refusal(promise: Promise<unknown>): Promise<SwitchboardError> {
    try {
      await promise;
    } catch (error) {
      return error as SwitchboardError;
    }
    throw new Error("not refused");
  }

  async function status(): Promise<unknown> {
    const viewer = await connect();
    return (await viewer.request({ type: "status", sessionId: "viewer" })).status?.envoys;
  }

  it("takes the account the bot names, of its owner, and keeps its state", async () => {
    const envoy = await connect();
    await envoy.request(link());
    await envoy.request({
      type: "account-state",
      sessionId: "envoy:personal",
      account: "personal",
      state: "logged-in",
    });
    expect(await status()).toEqual([{ account: "personal", state: "logged-in", linked: true }]);
    // Found logged in as it was: nothing said. Its login ended elsewhere: the owner hears it.
    expect(messenger.sent).toEqual([]);
    await envoy.request({
      type: "account-state",
      sessionId: "envoy:personal",
      account: "personal",
      state: "revoked",
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(messenger.sent).toHaveLength(1);
    expect(messenger.sent[0]?.chatId).toBe(OWNER);
    expect(messenger.sent[0]?.text).toContain("teleclaude envoy login personal");
    envoy.close();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await status()).toEqual([{ account: "personal", state: "revoked", linked: false }]);
  });

  it("refuses an account the bot doesn't name, or none", async () => {
    const envoy = await connect();
    const other = await refusal(envoy.request(link(OWNER, "work")));
    expect(other.code).toBe("envoy-refused");
    expect(other.message).toContain("uses account personal, not work");
    account = undefined;
    const none = await refusal(envoy.request(link()));
    expect(none.message).toContain("uses no envoy account");
  });

  it("refuses an account that is not the bot's owner", async () => {
    const envoy = await connect();
    const error = await refusal(envoy.request(link(2002)));
    expect(error.code).toBe("envoy-refused");
    expect(error.message).toContain("not this bot's owner");
  });

  it("takes a state only from the account's own link", async () => {
    const stranger = await connect();
    const error = await refusal(
      stranger.request({
        type: "account-state",
        sessionId: "envoy:personal",
        account: "personal",
        state: "logged-in",
      }),
    );
    expect(error.code).toBe("not-attached");
  });

  it("takes an account not logged in, and its login from the bot: events out, steps back", async () => {
    const envoy = await connect();
    const events: unknown[] = [];
    envoy.onEvent((event) => events.push(event));
    await envoy.request({
      type: "envoy",
      sessionId: "envoy:personal",
      account: "personal",
      version: "1.2.3",
    });
    expect(server.envoyLink("personal")).toEqual({ linked: true });
    expect(
      server.sendEnvoy("personal", {
        type: "envoy-login",
        account: "personal",
        login: "L1",
        method: "qr",
      }),
    ).toBe(true);
    expect(server.sendEnvoy("work", { type: "envoy-logout", account: "work" })).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(events).toEqual([
      { type: "envoy-login", account: "personal", login: "L1", method: "qr" },
    ]);
    await envoy.request({
      type: "account-login",
      sessionId: "envoy:personal",
      account: "personal",
      login: "L1",
      step: { kind: "qr", url: "tg://login?token=abc", expires: 1 },
    });
    expect(steps).toEqual([
      {
        account: "personal",
        login: "L1",
        step: { kind: "qr", url: "tg://login?token=abc", expires: 1 },
      },
    ]);
    // Logged in as the owner: registered again on the same link.
    await envoy.request(link());
    expect(server.envoyLink("personal")).toEqual({ linked: true, userId: OWNER });
  });

  it("drops a link that logs in as someone else than the owner, and says why", async () => {
    const envoy = await connect();
    await envoy.request({
      type: "envoy",
      sessionId: "envoy:personal",
      account: "personal",
      version: "1.2.3",
    });
    const error = await refusal(envoy.request(link(2002)));
    expect(error.code).toBe("envoy-refused");
    expect(closed[0]).toMatchObject({ account: "personal" });
    expect(closed[0]?.why).toContain("Telegram user 2002");
    expect(server.envoyLink("personal")?.linked).toBe(false);
  });

  it("takes a login's step only from the account's own link", async () => {
    const stranger = await connect();
    const error = await refusal(
      stranger.request({
        type: "account-login",
        sessionId: "envoy:personal",
        account: "personal",
        login: "L1",
        step: { kind: "done", userId: OWNER },
      }),
    );
    expect(error.code).toBe("not-attached");
    expect(steps).toEqual([]);
  });

  it("refuses a connection that is another user's or host's, even the owner's own user through a relay", async () => {
    const relayed = await connect();
    await relayed.request({
      type: "auth-remote",
      sessionId: "relay",
      user: userInfo().username,
      host: "elsewhere",
    });
    const error = await refusal(relayed.request(link()));
    expect(error.code).toBe("unauthorized");
    expect(error.message).toContain("owner's private socket only");
  });
});
