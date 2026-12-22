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
  let history: { account: string; run: string; step: unknown }[];
  let media: { account: string; request: string; ok: boolean; error?: string }[];
  let renames: { from: string; to: string; merged: boolean }[];
  let peerAnswers: { account: string; request: string; results: unknown[]; error?: string }[];
  const open: SwitchboardConnection[] = [];

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-envoy-link-"));
    socketPath = path.join(dir, "bot.sock");
    messenger = new Recorder();
    account = "personal";
    steps = [];
    closed = [];
    history = [];
    media = [];
    renames = [];
    peerAnswers = [];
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
      envoyHistory: async (name, run, step) => {
        if (run === "refused") {
          throw new Error("no such backfill under way");
        }
        history.push({ account: name, run, step });
      },
      envoyMedia: (name, request, ok, error) =>
        media.push({ account: name, request, ok, ...(error !== undefined && { error }) }),
      envoyPeerAction: (name, request, results, error) =>
        peerAnswers.push({
          account: name,
          request,
          results,
          ...(error !== undefined && { error }),
        }),
      // As the app writes the config: the bot names the new account from then on.
      envoyRenamed: async (from, to, merged) => {
        if (to === "unwritable") {
          throw new Error("the config can't be written");
        }
        renames.push({ from, to, merged });
        account = to;
      },
      envoyRemoved: async () => {
        account = undefined;
      },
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

  it("keeps a state another bot told the owner of, without a notice of its own", async () => {
    const envoy = await connect();
    await envoy.request(link());
    const state = (name: "logged-in" | "unavailable", toldElsewhere: boolean) =>
      envoy.request({
        type: "account-state",
        sessionId: "envoy:personal",
        account: "personal",
        state: name,
        ...(toldElsewhere && { toldElsewhere: true as const }),
      });
    await state("unavailable", true);
    await state("logged-in", true);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(messenger.sent).toEqual([]);
    expect(await status()).toEqual([{ account: "personal", state: "logged-in", linked: true }]);
    await state("unavailable", false);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(messenger.sent.map((each) => each.text)).toEqual([
      expect.stringContaining("can't use your Telegram account (personal)"),
    ]);
  });

  it("takes a rename on the old link: the config follows, the state moves, the owner hears", async () => {
    const envoy = await connect();
    await envoy.request(link());
    await envoy.request({
      type: "account-state",
      sessionId: "envoy:personal",
      account: "personal",
      state: "logged-in",
    });
    await envoy.request({
      type: "account-renamed",
      sessionId: "envoy:personal",
      account: "anna",
      from: "personal",
    });
    expect(renames).toEqual([{ from: "personal", to: "anna", merged: false }]);
    // The old link closing ends nothing: its state is the new name's, waiting for its link.
    envoy.close();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(closed).toEqual([]);
    expect(await status()).toEqual([{ account: "anna", state: "logged-in", linked: false }]);
    const renamed = await connect();
    await renamed.request(link(OWNER, "anna"));
    expect(await status()).toEqual([{ account: "anna", state: "logged-in", linked: true }]);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(messenger.sent.map((each) => each.text)).toEqual([
      expect.stringContaining("renamed the account personal to anna"),
    ]);
  });

  it("takes a rename before a new link registers, and once more as told", async () => {
    const envoy = await connect();
    const rename = {
      type: "account-renamed" as const,
      sessionId: "envoy:anna",
      account: "anna",
      from: "personal",
      merged: true,
    };
    await envoy.request(rename);
    await envoy.request(link(OWNER, "anna"));
    // The bot names anna now: told again, it changes nothing.
    await envoy.request(rename);
    expect(renames).toEqual([{ from: "personal", to: "anna", merged: true }]);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(messenger.sent[0]?.text).toContain("merged into anna");
  });

  it("refuses a rename its config can't take: the bot names the old account still", async () => {
    const envoy = await connect();
    const error = await refusal(
      envoy.request({
        type: "account-renamed",
        sessionId: "envoy:personal",
        account: "unwritable",
        from: "personal",
      }),
    );
    expect(error.code).toBe("envoy-refused");
    expect(account).toBe("personal");
  });

  it("stops naming an account the envoy removed", async () => {
    const envoy = await connect();
    await envoy.request(link());
    await envoy.request({
      type: "account-removed",
      sessionId: "envoy:personal",
      account: "personal",
    });
    expect(account).toBeUndefined();
    expect(await status()).toBeUndefined();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(messenger.sent[0]?.text).toContain("was removed from envoy.yaml");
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

  it("takes a backfill's pages and a download's end from the account's own link only", async () => {
    const envoy = await connect();
    await envoy.request(link());
    const page = {
      kind: "messages" as const,
      chatId: 5,
      cached: false,
      messages: [{ chatId: 5, messageId: 1, at: 10, outgoing: false, kind: "text", text: "hi" }],
    };
    await envoy.request({
      type: "account-history",
      sessionId: "envoy:personal",
      account: "personal",
      run: "R1",
      step: page,
    });
    expect(history).toEqual([{ account: "personal", run: "R1", step: page }]);
    // A step the bot doesn't take is refused, and the envoy hears it.
    const error = await refusal(
      envoy.request({
        type: "account-history",
        sessionId: "envoy:personal",
        account: "personal",
        run: "refused",
        step: { kind: "done" },
      }),
    );
    expect(error.message).toContain("no such backfill");
    // A page of another chat's messages is no page.
    await expect(
      envoy.request({
        type: "account-history",
        sessionId: "envoy:personal",
        account: "personal",
        run: "R1",
        step: { ...page, chatId: 6 },
      }),
    ).rejects.toThrow(/backfill's step/);
    await envoy.request({
      type: "account-media",
      sessionId: "envoy:personal",
      account: "personal",
      request: "D1",
      ok: false,
      error: "gone",
    });
    expect(media).toEqual([{ account: "personal", request: "D1", ok: false, error: "gone" }]);
    const stranger = await connect();
    const refused = await refusal(
      stranger.request({
        type: "account-history",
        sessionId: "envoy:personal",
        account: "personal",
        run: "R1",
        step: { kind: "done" },
      }),
    );
    expect(refused.code).toBe("not-attached");
    expect(history).toHaveLength(1);
  });

  it("takes a block and report's answer from the account's own link only", async () => {
    const envoy = await connect();
    await envoy.request(link());
    const answer = {
      type: "account-peer-action" as const,
      sessionId: "envoy:personal",
      account: "personal",
      request: "P1",
      results: [{ action: "block" as const, outcome: "done" as const }],
    };
    await envoy.request(answer);
    expect(peerAnswers).toEqual([
      { account: "personal", request: "P1", results: [{ action: "block", outcome: "done" }] },
    ]);
    // Results that aren't a peer action's are refused at the boundary.
    await expect(
      envoy.request({
        ...answer,
        // Not a peer action: written past the types, as a peer could send it.
        results: [{ action: "kick" as "block", outcome: "done" }],
      }),
    ).rejects.toThrow(/peer action's results/);
    const stranger = await connect();
    const refused = await refusal(stranger.request(answer));
    expect(refused.code).toBe("not-attached");
    expect(peerAnswers).toHaveLength(1);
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
