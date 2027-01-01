import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import type { Secret } from "../shared/config.js";
import {
  type AccountState,
  accountFiles,
  type EnvoyReply,
  type EnvoyRequest,
  envoyPaths,
  type HistoryMessage,
  type HistoryStep,
  type LinkInfo,
  type LoginStep,
  renamesFile,
} from "../shared/envoy.js";
import { type SpanRecord, Tracer, traceContextOf } from "../shared/telemetry/traces.js";
import { Envoy, type EnvoyFiles, type EnvoyLinks, type PathFacts } from "./envoy.js";
import type { PendingRename } from "./links.js";
import {
  type HistoryPage,
  type HistoryPageQuery,
  type LoginPrompts,
  type SqlDatabase,
  TelegramCallError,
  type TelegramClient,
  type TelegramClientOptions,
  type TelegramLibrary,
  type TelegramUser,
  UnknownPeerError,
} from "./telegram.js";

const UID = 1000;
const HOME = "/home/me";
const paths = envoyPaths(HOME, {});
const files = accountFiles(paths, "personal");
const HASH = "0123456789abcdef0123456789abcdef";
const PHONE = "+15550001111";
const CODE = "24680";
const PASSWORD = "correct horse battery staple";

/** The account's files in memory, each with its facts. */
class FakeFiles implements EnvoyFiles {
  readonly entries = new Map<string, { text?: string; facts: PathFacts }>();

  dir(path: string, mode = 0o700, uid = UID): this {
    this.entries.set(path, { facts: { kind: "dir", mode, uid } });
    return this;
  }

  file(path: string, text: string, mode = 0o600, uid = UID): this {
    this.entries.set(path, { text, facts: { kind: "file", mode, uid } });
    return this;
  }

  async read(file: string): Promise<string | undefined> {
    return this.entries.get(file)?.text;
  }
  async facts(file: string): Promise<PathFacts | undefined> {
    return this.entries.get(file)?.facts;
  }
  async write(file: string, text: string): Promise<void> {
    this.file(file, text);
  }
  async append(file: string, text: string): Promise<void> {
    this.file(file, (this.entries.get(file)?.text ?? "") + text);
  }
  async remove(file: string): Promise<void> {
    this.entries.delete(file);
  }
  async mkdir(dir: string): Promise<void> {
    if (!this.entries.has(dir)) {
      this.dir(dir);
    }
  }
  /** Fails the next rename (a crash midway), once. */
  failRename = false;
  async rename(from: string, to: string): Promise<void> {
    if (this.failRename) {
      this.failRename = false;
      throw new Error("the envoy stopped");
    }
    if (this.entries.has(to)) {
      throw new Error(`${to} is there already`);
    }
    for (const [path, entry] of [...this.entries]) {
      if (path === from || path.startsWith(`${from}/`)) {
        this.entries.delete(path);
        this.entries.set(to + path.slice(from.length), entry);
      }
    }
  }
  async removeTree(dir: string): Promise<void> {
    for (const path of [...this.entries.keys()]) {
      if (path === dir || path.startsWith(`${dir}/`)) {
        this.entries.delete(path);
      }
    }
  }
}

const YAML = "accounts:\n  personal:\n    api-id: 1234567\n    bots: [my_bot]\n";

function setUp(): FakeFiles {
  return new FakeFiles()
    .file(paths.file, YAML)
    .dir(paths.dir)
    .dir(files.dir)
    .file(files.apiHash, `${HASH}\n`)
    .file(files.database, "");
}

/** A fake MTProto client: its answers are the test's, and each call goes through `calls`. */
class FakeClient implements TelegramClient {
  readonly db: DatabaseSync;
  closed = false;
  loggedOut = false;
  me_: () => Promise<TelegramUser> = async () => ({ id: 42 });
  /** Who a login logs in as. */
  user: TelegramUser = { id: 42 };
  readonly options: TelegramClientOptions;
  constructor(options: TelegramClientOptions, db = new DatabaseSync(":memory:")) {
    this.options = options;
    this.db = db;
  }
  async me(): Promise<TelegramUser> {
    const call = this.options.calls("users.getFullUser");
    try {
      const user = await this.me_();
      call.end("ok");
      return user;
    } catch (error) {
      call.end((error as TelegramCallError).code ?? "Error");
      throw error;
    }
  }
  async loginQr(prompts: LoginPrompts): Promise<TelegramUser> {
    prompts.qr("tg://login?token=one", 1000);
    prompts.qr("tg://login?token=two", 2000);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const password = await prompts.ask("password", "the hint");
    expect(password.reveal()).toBe(PASSWORD);
    return this.user;
  }
  async loginPhone(prompts: LoginPrompts): Promise<TelegramUser> {
    const phone = await prompts.ask("phone");
    expect(phone.reveal()).toBe(PHONE);
    const call = this.options.calls("auth.sendCode");
    call.floodWait(3);
    call.end("ok");
    let code = await prompts.ask("code", "app");
    if (code.reveal() !== CODE) {
      code = await prompts.ask("code", "app", true);
    }
    expect(code.reveal()).toBe(CODE);
    const password = await prompts.ask("password", "the hint");
    expect(password.reveal()).toBe(PASSWORD);
    return this.user;
  }
  async logOut(): Promise<void> {
    this.loggedOut = true;
  }
  /** Each chat's messages as Telegram has them, any order. */
  readonly chats = new Map<number, HistoryMessage[]>();
  /** Telegram's error codes the next history calls answer, in turn. */
  readonly failures: string[] = [];
  readonly historyCalls: { chatId: number; query: HistoryPageQuery }[] = [];
  readonly downloads: { chatId: number; messageId: number; file: string }[] = [];
  /** Chats whose peer the session storage doesn't have (mtcute's storage, faked). */
  readonly unknownPeers = new Set<number>();
  async history(chatId: number, query: HistoryPageQuery): Promise<HistoryPage> {
    if (this.unknownPeers.has(chatId)) {
      // As the real client: the storage is asked, no call goes to Telegram.
      throw new UnknownPeerError(chatId);
    }
    this.historyCalls.push({ chatId, query });
    const call = this.options.calls("messages.getHistory");
    const failure = this.failures.shift();
    if (failure !== undefined && failure !== "") {
      call.end(failure);
      throw new TelegramCallError(failure);
    }
    call.end("ok");
    const all = (this.chats.get(chatId) ?? [])
      .filter(
        (message) =>
          message.messageId < (query.beforeId ?? Number.MAX_SAFE_INTEGER) &&
          message.messageId > (query.afterId ?? 0),
      )
      .sort((a, b) => b.messageId - a.messageId);
    const messages = all.slice(0, query.limit);
    const oldest = messages.at(-1);
    return {
      messages,
      ...(oldest !== undefined && { oldestId: oldest.messageId, oldestAt: oldest.at }),
      more: all.length > query.limit,
    };
  }
  /** What downloadMedia says of the files it downloads. */
  mediaFile: { mime?: string; fileName?: string } = {};
  async downloadMedia(
    chatId: number,
    messageId: number,
    file: string,
  ): Promise<{ mime?: string; fileName?: string }> {
    this.downloads.push({ chatId, messageId, file });
    return this.mediaFile;
  }
  /** The peer actions' calls, in order (`method chat`). */
  readonly peerCalls: string[] = [];
  /** Telegram's error codes the next calls of a method answer, in turn. */
  readonly peerFailures = new Map<string, string[]>();
  /** What getPeerSettings answers: Telegram still offers a spam report. */
  reportSpamOffered = true;
  /** Usernames contacts.resolveUsername resolves; a resolved user's peer becomes known. */
  readonly usernames = new Map<string, number>();
  async #peerCall(method: string, userId: number): Promise<void> {
    if (this.unknownPeers.has(userId)) {
      throw new UnknownPeerError(userId);
    }
    this.peerCalls.push(`${method} ${userId}`);
    const call = this.options.calls(method);
    const failure = this.peerFailures.get(method)?.shift();
    if (failure !== undefined) {
      call.end(failure);
      throw new TelegramCallError(failure);
    }
    call.end("ok");
  }
  async knowsUser(userId: number): Promise<boolean> {
    return !this.unknownPeers.has(userId);
  }
  /** Message ids messages.getMessages finds, and the private chat (user id) each is in. */
  readonly messageChats = new Map<number, number>();
  async resolveByMessage(userId: number, messageId: number): Promise<boolean> {
    this.peerCalls.push(`messages.getMessages ${messageId}`);
    const call = this.options.calls("messages.getMessages");
    const failure = this.peerFailures.get("messages.getMessages")?.shift();
    if (failure !== undefined) {
      call.end(failure);
      throw new TelegramCallError(failure);
    }
    call.end("ok");
    if (this.messageChats.get(messageId) !== userId) {
      return false;
    }
    this.unknownPeers.delete(userId);
    return true;
  }
  async resolveUsername(username: string): Promise<number | undefined> {
    this.peerCalls.push(`contacts.resolveUsername @${username}`);
    const failure = this.peerFailures.get("contacts.resolveUsername")?.shift();
    if (failure !== undefined) {
      throw new TelegramCallError(failure);
    }
    const id = this.usernames.get(username);
    if (id !== undefined) {
      this.unknownPeers.delete(id);
    }
    return id;
  }
  async peerSettings(userId: number): Promise<{ reportSpam: boolean }> {
    await this.#peerCall("messages.getPeerSettings", userId);
    return { reportSpam: this.reportSpamOffered };
  }
  async reportSpam(userId: number): Promise<void> {
    await this.#peerCall("messages.reportSpam", userId);
  }
  async reportPeerSpam(userId: number): Promise<void> {
    await this.#peerCall("account.reportPeer", userId);
  }
  async block(userId: number): Promise<void> {
    await this.#peerCall("contacts.block", userId);
  }
  async unblock(userId: number): Promise<void> {
    await this.#peerCall("contacts.unblock", userId);
  }
  async deleteHistory(userId: number, revoke: boolean): Promise<void> {
    await this.#peerCall(`messages.deleteHistory${revoke ? ":revoke" : ""}`, userId);
  }
  async database(): Promise<SqlDatabase> {
    return this.db as unknown as SqlDatabase;
  }
  async close(): Promise<void> {
    this.closed = true;
  }
}

class FakeLibrary implements TelegramLibrary {
  readonly clients: FakeClient[] = [];
  me: (() => Promise<TelegramUser>) | undefined;
  /** Who its clients are logged in as (a login, and `me`). */
  user: TelegramUser | undefined;
  /** The files its clients make their database in, as the library does; none: no file. */
  files: FakeFiles | undefined;
  apiHashes: Secret[] = [];
  /** The database its clients share, as an account's file outlives an envoy; none: each its own. */
  db: DatabaseSync | undefined;
  open(options: TelegramClientOptions): TelegramClient {
    const client = new FakeClient(options, this.db);
    if (this.files !== undefined && !this.files.entries.has(options.database)) {
      this.files.file(options.database, "");
    }
    const user = this.user;
    if (user !== undefined) {
      client.user = user;
      client.me_ = async () => user;
    }
    if (this.me !== undefined) {
      client.me_ = this.me;
    }
    this.apiHashes.push(options.apiHash);
    this.clients.push(client);
    return client;
  }
}

class FakeLinks implements EnvoyLinks {
  readonly sets: { account: string; bots: readonly string[]; userId?: number }[] = [];
  readonly states: { account: string; state: AccountState }[] = [];
  set(account: string, bots: readonly string[], userId: number | undefined): void {
    this.sets.push({ account, bots, ...(userId !== undefined && { userId }) });
  }
  state(account: string, state: AccountState): void {
    this.states.push({ account, state });
  }
  info(): LinkInfo[] {
    return [{ bot: "my_bot", state: "linked" }];
  }
  retry(): void {}
  close(): void {}
  /** The renames each account's new links tell first. */
  readonly renames = new Map<string, PendingRename[]>();
  renaming(account: string, renames: readonly PendingRename[]): void {
    if (renames.length === 0) {
      this.renames.delete(account);
    } else {
      this.renames.set(account, [...renames]);
    }
  }
  /** The bots whose switchboards run (told a rename on the old links); default: all. */
  up: ((bot: string) => boolean) | undefined;
  onRenamed: ((account: string, from: string, bot: string) => void) | undefined;
  readonly told: { from: string; to: string; merged: boolean; bot: string }[] = [];
  async renamed(from: string, to: string, merged: boolean): Promise<string[]> {
    const last = this.sets.filter((each) => each.account === from).at(-1);
    const bots = (last?.bots ?? []).filter((bot) => this.up?.(bot) ?? true);
    for (const bot of bots) {
      this.told.push({ from, to, merged, bot });
      this.onRenamed?.(to, from, bot);
    }
    return [...bots];
  }
  readonly removedAccounts: string[] = [];
  async removed(account: string): Promise<void> {
    this.removedAccounts.push(account);
  }
  /** How each link settles (`account bot`); default: linked when the last set names the bot. */
  readonly settles = new Map<string, LinkInfo>();
  async settled(account: string, bot: string): Promise<LinkInfo | undefined> {
    const told = this.settles.get(`${account} ${bot}`);
    if (told !== undefined) {
      return told;
    }
    const last = this.sets.filter((each) => each.account === account).at(-1);
    return last?.bots.includes(bot) === true ? { bot, state: "linked" } : undefined;
  }
  /** What the envoy told the switchboards on the links (a login's steps). */
  readonly requests: { account: string; bot: string; body: unknown }[] = [];
  /** A link that is down: requests on it fail. */
  down = false;
  async request(account: string, bot: string, body: unknown): Promise<unknown> {
    if (this.down) {
      throw new Error("the link is down");
    }
    this.requests.push({ account, bot, body });
    return {};
  }
}

function make(
  fs: FakeFiles,
  options: {
    library?: FakeLibrary;
    tracer?: Tracer;
    sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  } = {},
) {
  const library = options.library ?? new FakeLibrary();
  const links = new FakeLinks();
  const logs: string[] = [];
  const envoy = new Envoy({
    paths,
    files: fs,
    uid: UID,
    version: "1.2.3",
    log: (line) => logs.push(line),
    library: async () => library,
    links,
    ...(options.tracer !== undefined && { tracer: options.tracer }),
    ...(options.sleep !== undefined && { sleep: options.sleep }),
    now: () => 1_000_000,
  });
  links.onRenamed = (account, from, bot) => envoy.renameTold(account, from, bot);
  return { envoy, library, links, logs };
}

let nextId = 1;
type RequestBody = EnvoyRequest extends infer R
  ? R extends EnvoyRequest
    ? Omit<R, "id">
    : never
  : never;
async function ask(envoy: Envoy, request: RequestBody): Promise<EnvoyReply> {
  return envoy.handle({ ...request, id: nextId++ } as EnvoyRequest);
}

function stepOf(reply: EnvoyReply): LoginStep {
  if (!reply.ok || reply.type !== "login-step") {
    throw new Error(`not a step: ${JSON.stringify(reply)}`);
  }
  return reply.step;
}

describe("the envoy's accounts", () => {
  it("starts a logged-in account: asks who it is, keeps its cache, links its bots", async () => {
    const { envoy, links } = make(setUp());
    await envoy.sync();
    const status = envoy.status();
    expect(status.accounts).toMatchObject([
      { name: "personal", apiId: 1234567, bots: ["my_bot"], state: "logged-in", userId: 42 },
    ]);
    expect(links.sets).toContainEqual({ account: "personal", bots: ["my_bot"], userId: 42 });
    expect(links.states.at(-1)).toEqual({ account: "personal", state: { state: "logged-in" } });
  });

  it("leaves an account never logged in as logged out, without touching Telegram", async () => {
    const fs = new FakeFiles().file(paths.file, YAML);
    const { envoy, library } = make(fs);
    await envoy.sync();
    expect(envoy.status().accounts[0]?.state).toBe("logged-out");
    expect(library.clients).toHaveLength(0);
  });

  it("refuses an account whose folder others can read", async () => {
    const fs = setUp().dir(files.dir, 0o755);
    const { envoy, library } = make(fs);
    await envoy.sync();
    expect(envoy.status().accounts[0]).toMatchObject({
      state: "unavailable",
      problem: `${files.dir} is open to other users (chmod 700 ${files.dir})`,
    });
    expect(library.clients).toHaveLength(0);
  });

  it("refuses a database that is a link or another user's", async () => {
    const fs = setUp();
    fs.entries.set(files.database, { facts: { kind: "link", mode: 0o777, uid: UID } });
    const { envoy } = make(fs);
    await envoy.sync();
    expect(envoy.status().accounts[0]?.problem).toContain("is not a plain file");
    const other = setUp().file(files.apiHash, HASH, 0o600, 1001);
    const second = make(other);
    await second.envoy.sync();
    expect(second.envoy.status().accounts[0]?.problem).toContain("belongs to another user");
  });

  it("reads no accounts from an envoy.yaml others can change, and says why", async () => {
    const fs = setUp().file(paths.file, YAML, 0o664);
    const { envoy } = make(fs);
    await envoy.sync();
    const status = envoy.status();
    expect(status.accounts).toEqual([]);
    expect(status.warnings[0]).toContain("can be changed by other users");
  });

  it("sees a login ended elsewhere as revoked, and records it", async () => {
    const library = new FakeLibrary();
    library.me = async () => {
      throw new TelegramCallError("AUTH_KEY_UNREGISTERED");
    };
    const fs = setUp();
    const { envoy, links } = make(fs, { library });
    await envoy.sync();
    expect(envoy.status().accounts[0]?.state).toBe("revoked");
    expect(library.clients[0]?.closed).toBe(true);
    expect(links.states.at(-1)?.state).toEqual({ state: "revoked" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(JSON.parse(fs.entries.get(files.audit)?.text ?? "{}")).toMatchObject({
      account: "personal",
      action: "revoked",
      by: { kind: "envoy" },
      outcome: "AUTH_KEY_UNREGISTERED",
    });
  });

  it("tells a flood wait with when it ends", async () => {
    const library = new FakeLibrary();
    library.me = async () => {
      throw new TelegramCallError("FLOOD_WAIT_30");
    };
    const { envoy } = make(setUp(), { library });
    await envoy.sync();
    expect(envoy.status().accounts[0]).toMatchObject({
      state: "flood-wait",
      until: 1_000_000 + 30_000,
    });
  });

  it("says when the library can't be loaded", async () => {
    const fs = setUp();
    const envoy = new Envoy({
      paths,
      files: fs,
      uid: UID,
      version: "1.2.3",
      log: () => {},
      library: async () => {
        throw new Error(
          "the envoy's library (mtcute) can't be loaded: run teleclaude envoy install",
        );
      },
    });
    await envoy.sync();
    const status = envoy.status();
    expect(status.library).toContain("teleclaude envoy install");
    expect(status.accounts[0]?.state).toBe("unavailable");
  });
});

describe("a login", () => {
  it("asks for the api_hash, the phone, the code (again when wrong) and the password; no secret leaks", async () => {
    const fs = new FakeFiles().file(paths.file, YAML);
    const spans: SpanRecord[] = [];
    const tracer = new Tracer({ enabled: true, sink: (span) => spans.push(span) });
    const { envoy, library, links, logs } = make(fs, { tracer });
    await envoy.sync();
    const login = "l1";
    let step = stepOf(
      await ask(envoy, { type: "login-start", login, account: "personal", method: "phone" }),
    );
    expect(step).toEqual({ kind: "ask", ask: "api-hash" });
    await ask(envoy, { type: "login-answer", login, answer: "not-a-hash" });
    step = stepOf(await ask(envoy, { type: "login-next", login }));
    expect(step).toEqual({ kind: "ask", ask: "api-hash", retry: true });
    await ask(envoy, { type: "login-answer", login, answer: HASH });
    step = stepOf(await ask(envoy, { type: "login-next", login }));
    expect(step).toEqual({ kind: "ask", ask: "phone" });
    await ask(envoy, { type: "login-answer", login, answer: PHONE });
    step = stepOf(await ask(envoy, { type: "login-next", login }));
    expect(step).toEqual({ kind: "ask", ask: "code", hint: "app" });
    await ask(envoy, { type: "login-answer", login, answer: "11111" });
    step = stepOf(await ask(envoy, { type: "login-next", login }));
    expect(step).toEqual({ kind: "ask", ask: "code", hint: "app", retry: true });
    await ask(envoy, { type: "login-answer", login, answer: CODE });
    step = stepOf(await ask(envoy, { type: "login-next", login }));
    expect(step).toEqual({ kind: "ask", ask: "password", hint: "the hint" });
    await ask(envoy, { type: "login-answer", login, answer: PASSWORD });
    step = stepOf(await ask(envoy, { type: "login-next", login }));
    expect(step).toEqual({ kind: "done", userId: 42, kept: "no-username" });

    // The api_hash went to its file (mode 600) and to the library as a secret.
    expect(fs.entries.get(files.apiHash)).toEqual({
      text: `${HASH}\n`,
      facts: { kind: "file", mode: 0o600, uid: UID },
    });
    expect(fs.entries.get(files.dir)?.facts.mode).toBe(0o700);
    expect(String(library.apiHashes[0])).toBe("[redacted]");
    expect(library.apiHashes[0]?.reveal()).toBe(HASH);
    expect(envoy.status().accounts[0]).toMatchObject({ state: "logged-in", userId: 42 });
    expect(links.sets).toContainEqual({ account: "personal", bots: ["my_bot"], userId: 42 });

    const audit = fs.entries.get(files.audit)?.text ?? "";
    expect(JSON.parse(audit)).toMatchObject({
      action: "login",
      method: "phone",
      by: { kind: "host" },
      outcome: "done",
    });
    // No secret anywhere it could be seen.
    const seen = [
      audit,
      JSON.stringify(envoy.status()),
      logs.join("\n"),
      JSON.stringify(spans),
    ].join("\n");
    for (const secret of [HASH, PHONE, CODE, PASSWORD, "11111"]) {
      expect(seen).not.toContain(secret);
    }
    // The login's span, and the MTProto call's under it with its flood wait.
    const loginSpan = spans.find((span) => span.name === "login phone");
    expect(loginSpan?.attributes).toMatchObject({
      "teleclaude.envoy.account": "personal",
      "teleclaude.outcome": "done",
    });
    const call = spans.find((span) => span.name === "mtproto auth.sendCode");
    expect(call).toMatchObject({
      kind: "client",
      parentSpanId: loginSpan?.spanId,
      attributes: {
        "rpc.system": "telegram",
        "rpc.method": "auth.sendCode",
        "teleclaude.telegram.flood_wait_s": 3,
        "teleclaude.outcome": "ok",
      },
    });
  });

  it("shows the newest QR code only, then asks the password", async () => {
    const fs = setUp();
    fs.entries.delete(files.database);
    const { envoy } = make(fs);
    await envoy.sync();
    const login = "l2";
    const first = stepOf(
      await ask(envoy, { type: "login-start", login, account: "personal", method: "qr" }),
    );
    expect(first).toEqual({ kind: "qr", url: "tg://login?token=one", expires: 1000 });
    const second = stepOf(await ask(envoy, { type: "login-next", login }));
    expect(second).toEqual({ kind: "qr", url: "tg://login?token=two", expires: 2000 });
    expect(stepOf(await ask(envoy, { type: "login-next", login }))).toMatchObject({
      kind: "ask",
      ask: "password",
    });
    await ask(envoy, { type: "login-answer", login, answer: PASSWORD });
    expect(stepOf(await ask(envoy, { type: "login-next", login }))).toEqual({
      kind: "done",
      userId: 42,
      kept: "no-username",
    });
  });

  it("removes the database a failed login made, and says Telegram's code only", async () => {
    const fs = setUp();
    const library = new FakeLibrary();
    // A stale database (a login ended elsewhere) is removed before the new login.
    library.me = async () => {
      throw new TelegramCallError("SESSION_REVOKED");
    };
    const { envoy } = make(fs, { library });
    await envoy.sync();
    const original = library.open.bind(library);
    library.open = (options) => {
      const client = original(options) as FakeClient;
      client.loginPhone = async () => {
        fs.file(files.database, "half made");
        throw new TelegramCallError("PHONE_NUMBER_BANNED");
      };
      return client;
    };
    const login = "l3";
    const step = stepOf(
      await ask(envoy, { type: "login-start", login, account: "personal", method: "phone" }),
    );
    expect(step).toEqual({ kind: "failed", error: "Telegram answered PHONE_NUMBER_BANNED" });
    expect(fs.entries.has(files.database)).toBe(false);
    expect(fs.entries.get(files.audit)?.text).toContain('"outcome":"PHONE_NUMBER_BANNED"');
  });

  it("refuses a login of an account logged in already, and one not in envoy.yaml", async () => {
    const { envoy } = make(setUp());
    await envoy.sync();
    const again = await ask(envoy, {
      type: "login-start",
      login: "l4",
      account: "personal",
      method: "qr",
    });
    expect(again).toMatchObject({ ok: false, error: expect.stringContaining("logged in already") });
    const unknown = await ask(envoy, {
      type: "login-start",
      login: "l5",
      account: "other",
      method: "qr",
    });
    expect(unknown).toMatchObject({
      ok: false,
      error: expect.stringContaining("no account other"),
    });
  });

  it("ends a cancelled login", async () => {
    const fs = setUp();
    fs.entries.delete(files.database);
    const { envoy } = make(fs);
    await envoy.sync();
    const login = "l6";
    await ask(envoy, { type: "login-start", login, account: "personal", method: "phone" });
    expect(await ask(envoy, { type: "login-cancel", login })).toMatchObject({ ok: true });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(envoy.status().accounts[0]?.state).toBe("logged-out");
    expect(fs.entries.get(files.audit)?.text).toContain('"outcome":"cancelled"');
  });
});

describe("a logout", () => {
  it("logs out of Telegram, deletes the database and keeps the bots linked, without the user", async () => {
    const fs = setUp();
    const { envoy, library, links } = make(fs);
    await envoy.sync();
    const reply = await ask(envoy, { type: "logout", account: "personal" });
    expect(reply).toMatchObject({ ok: true, type: "logged-out" });
    expect(library.clients[0]?.loggedOut).toBe(true);
    expect(library.clients[0]?.closed).toBe(true);
    expect(fs.entries.has(files.database)).toBe(false);
    expect(fs.entries.has(files.apiHash)).toBe(true);
    expect(envoy.status().accounts[0]?.state).toBe("logged-out");
    // Still linked, so the owner can log in again from the bot.
    expect(links.sets.at(-1)).toEqual({ account: "personal", bots: ["my_bot"] });
    expect(fs.entries.get(files.audit)?.text).toContain('"action":"logout"');
  });

  it("logs out when the bot's switchboard asks, and records it as the bot's", async () => {
    const fs = setUp();
    const { envoy, library } = make(fs);
    await envoy.sync();
    envoy.linkEvent("personal", "my_bot", { type: "envoy-logout", account: "personal" });
    await flush(20);
    expect(library.clients[0]?.loggedOut).toBe(true);
    expect(envoy.status().accounts[0]?.state).toBe("logged-out");
    expect(fs.entries.get(files.audit)?.text).toContain('"by":{"kind":"bot","bot":"my_bot"}');
  });
});

const flush = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));

/** The steps the envoy told a bot's switchboard on the link, in order. */
function toldSteps(links: FakeLinks): LoginStep[] {
  return links.requests.map((each) => (each.body as { step: LoginStep }).step);
}

async function nextStep(links: FakeLinks, count: number): Promise<LoginStep> {
  for (let i = 0; i < 100 && links.requests.length < count; i += 1) {
    await flush(2);
  }
  const step = toldSteps(links)[count - 1];
  if (step === undefined) {
    throw new Error(`no step ${count}: ${JSON.stringify(toldSteps(links))}`);
  }
  return step;
}

describe("a setup from the bot", () => {
  it("writes a new envoy.yaml with the account and the bot, links it, and records it", async () => {
    const fs = new FakeFiles();
    const { envoy, links } = make(fs);
    const reply = await ask(envoy, {
      type: "account-add",
      account: "personal",
      bot: "my_bot",
      apiId: 1234567,
    });
    expect(reply).toMatchObject({
      ok: true,
      type: "account-added",
      account: "personal",
      created: true,
      link: { bot: "my_bot", state: "linked" },
    });
    expect(fs.entries.get(paths.file)).toMatchObject({
      text: "accounts:\n  personal:\n    api-id: 1234567\n    bots: [my_bot]\n",
      facts: { mode: 0o600 },
    });
    expect(fs.entries.get(files.dir)?.facts).toMatchObject({ kind: "dir", mode: 0o700 });
    expect(envoy.status().accounts[0]).toMatchObject({
      name: "personal",
      apiId: 1234567,
      bots: ["my_bot"],
      state: "logged-out",
    });
    expect(links.sets.at(-1)).toEqual({ account: "personal", bots: ["my_bot"] });
    expect(JSON.parse(fs.entries.get(files.audit)?.text ?? "{}")).toMatchObject({
      action: "add",
      by: { kind: "bot", bot: "my_bot" },
      outcome: "done",
    });
  });

  it("keeps the file's comments and other accounts, and adds a bot to an account there", async () => {
    const text =
      "# my accounts\naccounts:\n  work: # the office\n    api-id: 42\n    bots: [office_bot]\n";
    const fs = new FakeFiles().file(paths.file, text);
    const { envoy } = make(fs);
    await ask(envoy, { type: "account-add", account: "personal", bot: "my_bot", apiId: 7 });
    const written = fs.entries.get(paths.file)?.text ?? "";
    expect(written).toContain("# my accounts");
    expect(written).toContain("# the office");
    expect(written).toContain("bots: [office_bot]");
    expect(written).toContain("personal:\n    api-id: 7\n    bots: [my_bot]");
    // Another bot joins an account there: no api_id needed.
    const reply = await ask(envoy, { type: "account-add", account: "work", bot: "home_bot" });
    expect(reply).toMatchObject({ ok: true, created: false });
    expect(fs.entries.get(paths.file)?.text).toContain("bots: [office_bot, home_bot]");
  });

  it("refuses another api_id for an account there, a bot another account serves, and a loose file", async () => {
    const fs = new FakeFiles().file(paths.file, YAML);
    const { envoy } = make(fs);
    expect(
      await ask(envoy, { type: "account-add", account: "personal", bot: "b2", apiId: 99 }),
    ).toMatchObject({ ok: false, error: expect.stringContaining("another api_id") });
    expect(
      await ask(envoy, { type: "account-add", account: "other", bot: "my_bot", apiId: 99 }),
    ).toMatchObject({ ok: false, error: expect.stringContaining("served by account personal") });
    expect(await ask(envoy, { type: "account-add", account: "new", bot: "b2" })).toMatchObject({
      ok: false,
      error: expect.stringContaining("no api_id"),
    });
    expect(fs.entries.get(paths.file)?.text).toBe(YAML);
    fs.file(paths.file, YAML, 0o666);
    expect(
      await ask(envoy, { type: "account-add", account: "x", bot: "b2", apiId: 5 }),
    ).toMatchObject({ ok: false, error: expect.stringContaining("can be changed by other users") });
  });

  it("tells how the link settled when the switchboard refuses it", async () => {
    const fs = new FakeFiles();
    const { envoy, links } = make(fs);
    links.settles.set("personal my_bot", {
      bot: "my_bot",
      state: "refused",
      reason: "envoy-refused: this bot uses no envoy account",
    });
    expect(
      await ask(envoy, { type: "account-add", account: "personal", bot: "my_bot", apiId: 1 }),
    ).toMatchObject({ ok: true, link: { state: "refused" } });
  });
});

describe("a login from the bot", () => {
  it("tells its steps on the link and takes the answers from the same link only", async () => {
    const fs = new FakeFiles().file(paths.file, YAML);
    const spans: SpanRecord[] = [];
    const tracer = new Tracer({ enabled: true, sink: (span) => spans.push(span) });
    const { envoy, links, logs } = make(fs, { tracer });
    await envoy.sync();
    const caller = new Tracer({ enabled: true, sink: () => {} });
    const parent = caller.start("envoy dialogue", { kind: "internal" });
    envoy.linkEvent(
      "personal",
      "my_bot",
      { type: "envoy-login", account: "personal", login: "b1", method: "phone" },
      traceContextOf(parent),
    );
    expect(await nextStep(links, 1)).toEqual({ kind: "ask", ask: "api-hash" });
    expect(links.requests[0]).toMatchObject({
      account: "personal",
      bot: "my_bot",
      body: { type: "account-login", sessionId: "envoy:personal", login: "b1" },
    });
    // Another bot's link can't answer it.
    envoy.linkEvent("personal", "other_bot", {
      type: "envoy-login-answer",
      login: "b1",
      answer: HASH,
    });
    await flush();
    expect(links.requests).toHaveLength(1);
    const answer = (text: string) =>
      envoy.linkEvent("personal", "my_bot", {
        type: "envoy-login-answer",
        login: "b1",
        answer: text,
      });
    answer(HASH);
    expect(await nextStep(links, 2)).toEqual({ kind: "ask", ask: "phone" });
    answer(PHONE);
    expect(await nextStep(links, 3)).toEqual({ kind: "ask", ask: "code", hint: "app" });
    answer(CODE);
    expect(await nextStep(links, 4)).toEqual({ kind: "ask", ask: "password", hint: "the hint" });
    answer(PASSWORD);
    expect(await nextStep(links, 5)).toEqual({ kind: "done", userId: 42, kept: "no-username" });
    expect(envoy.status().accounts[0]).toMatchObject({ state: "logged-in", userId: 42 });
    expect(JSON.parse(fs.entries.get(files.audit)?.text ?? "{}")).toMatchObject({
      action: "login",
      by: { kind: "bot", bot: "my_bot" },
      outcome: "done",
    });
    const login = spans.find((span) => span.name === "login phone");
    expect(login).toMatchObject({
      traceId: parent.traceId,
      parentSpanId: parent.spanId,
      attributes: { "teleclaude.envoy.by": "bot", "teleclaude.bot": "my_bot" },
    });
    const seen = [JSON.stringify(spans), JSON.stringify(links.requests), logs.join("\n")].join(
      "\n",
    );
    for (const secret of [HASH, PHONE, CODE, PASSWORD]) {
      expect(seen).not.toContain(secret);
    }
  });

  it("refuses a login of an account logged in already, on the link", async () => {
    const { envoy, links } = make(setUp());
    await envoy.sync();
    envoy.linkEvent("personal", "my_bot", {
      type: "envoy-login",
      account: "personal",
      login: "b2",
      method: "qr",
    });
    expect(await nextStep(links, 1)).toEqual({
      kind: "failed",
      error: "account personal is logged in already",
    });
  });

  it("ends a login cancelled by the bot, or whose link closed", async () => {
    const { envoy, links } = make(new FakeFiles().file(paths.file, YAML));
    await envoy.sync();
    envoy.linkEvent("personal", "my_bot", {
      type: "envoy-login",
      account: "personal",
      login: "b3",
      method: "qr",
    });
    expect(await nextStep(links, 1)).toEqual({ kind: "ask", ask: "api-hash" });
    envoy.linkEvent("personal", "my_bot", { type: "envoy-login-cancel", login: "b3" });
    expect(await nextStep(links, 2)).toEqual({
      kind: "failed",
      error: "the login was cancelled",
    });
    envoy.linkEvent("personal", "my_bot", {
      type: "envoy-login",
      account: "personal",
      login: "b4",
      method: "qr",
    });
    expect(await nextStep(links, 3)).toEqual({ kind: "ask", ask: "api-hash" });
    envoy.linkClosed("personal", "my_bot");
    await flush(20);
    expect(envoy.status().accounts[0]?.state).toBe("logged-out");
    // A new login can start: the one before ended.
    envoy.linkEvent("personal", "my_bot", {
      type: "envoy-login",
      account: "personal",
      login: "b5",
      method: "qr",
    });
    await flush(20);
    expect(toldSteps(links).at(-1)).toEqual({ kind: "ask", ask: "api-hash" });
  });

  it("drops an event it doesn't take, saying only its type", async () => {
    const { envoy, logs } = make(setUp());
    envoy.linkEvent("personal", "my_bot", { type: "envoy-login-answer", login: "x", answer: "" });
    envoy.linkEvent("personal", "my_bot", { type: "something" });
    expect(logs.join("\n")).toContain("doesn't take (something)");
  });
});

describe("the envoy's spans", () => {
  it("serves a request in a server span, the child of the caller's", async () => {
    const spans: SpanRecord[] = [];
    const tracer = new Tracer({ enabled: true, sink: (span) => spans.push(span) });
    const { envoy } = make(setUp(), { tracer });
    const caller = new Tracer({ enabled: true, sink: () => {} });
    const parent = caller.start("status", { kind: "client" });
    await envoy.handle({ id: 1, type: "status", ...traceContextOf(parent) });
    const server = spans.find((span) => span.name === "status");
    expect(server).toMatchObject({
      kind: "server",
      traceId: parent.traceId,
      parentSpanId: parent.spanId,
      attributes: { "teleclaude.envoy.request": "status", "teleclaude.outcome": "ok" },
    });
    // The account's start, a trace of its own, with its MTProto call under it.
    const start = spans.find((span) => span.name === "account start");
    expect(start?.attributes).toMatchObject({
      "teleclaude.envoy.account": "personal",
      "teleclaude.envoy.state": "logged-in",
    });
    expect(spans.find((span) => span.name === "mtproto users.getFullUser")?.parentSpanId).toBe(
      start?.spanId,
    );
  });

  it("fails a refused request's span without its words", async () => {
    const spans: SpanRecord[] = [];
    const tracer = new Tracer({ enabled: true, sink: (span) => spans.push(span) });
    const { envoy } = make(setUp(), { tracer });
    await envoy.handle({ id: 1, type: "logout", account: "nobody" });
    expect(spans.find((span) => span.name === "logout")).toMatchObject({
      error: "refused",
      attributes: { "teleclaude.outcome": "refused", "teleclaude.envoy.account": "nobody" },
    });
  });
});

/** A private chat's messages with ids 1..count, one a minute from `at`. */
function chatOf(chatId: number, count: number, at = 1_000_000): HistoryMessage[] {
  return Array.from({ length: count }, (_, index) => ({
    chatId,
    messageId: index + 1,
    at: at + index * 60_000,
    outgoing: index % 2 === 1,
    from: { id: index % 2 === 1 ? 42 : chatId },
    kind: index === 3 ? "voice" : "text",
    text: index === 3 ? "" : `secret text ${index + 1}`,
    ...(index === 3 && { note: { kind: "voice" as const, duration: 5 } }),
  }));
}

/** The backfill's steps the envoy told on the link. */
function historySteps(links: FakeLinks): HistoryStep[] {
  return links.requests
    .filter((each) => (each.body as { type: string }).type === "account-history")
    .map((each) => (each.body as { step: HistoryStep }).step);
}

async function untilStep(links: FakeLinks, kind: HistoryStep["kind"]): Promise<void> {
  for (let i = 0; i < 200 && !historySteps(links).some((step) => step.kind === kind); i += 1) {
    await flush(2);
  }
}

function toldIds(steps: HistoryStep[], cached?: boolean): number[] {
  return steps
    .flatMap((step) =>
      step.kind === "messages" && (cached === undefined || step.cached === cached)
        ? step.messages.map((message) => message.messageId)
        : [],
    )
    .sort((a, b) => a - b);
}

describe("a backfill from the bot", () => {
  it("fetches a chat page by page, tells each page, then serves it from the cache", async () => {
    const fs = setUp();
    const spans: SpanRecord[] = [];
    const tracer = new Tracer({ enabled: true, sink: (span) => spans.push(span) });
    const { envoy, library, links, logs } = make(fs, { tracer });
    await envoy.sync();
    const client = library.clients[0] as FakeClient;
    client.chats.set(7, chatOf(7, 250));
    envoy.linkEvent("personal", "my_bot", {
      type: "envoy-history",
      account: "personal",
      run: "run1",
      chats: [7],
    });
    await untilStep(links, "done");
    let steps = historySteps(links);
    expect(toldIds(steps, false)).toEqual(Array.from({ length: 250 }, (_, i) => i + 1));
    expect(steps.filter((step) => step.kind === "chat-done")).toEqual([
      { kind: "chat-done", chatId: 7, cached: 0, fetched: 250 },
    ]);
    expect(steps.at(-1)).toEqual({ kind: "done" });
    expect(client.historyCalls.map((call) => call.query)).toEqual([
      { limit: 100 },
      { beforeId: 151, limit: 100 },
      { beforeId: 51, limit: 100 },
    ]);
    // Each page is recorded, by the bot, with ids and counts only.
    const audit = fs.entries.get(files.audit)?.text ?? "";
    expect(audit).toContain(
      '"action":"messages.getHistory","chatId":7,"count":100,"range":[151,250]',
    );
    expect(audit).toContain('"by":{"kind":"bot","bot":"my_bot"}');
    expect(audit).not.toContain("secret text");
    expect(logs.join("\n")).not.toContain("secret text");
    expect(JSON.stringify(spans)).not.toContain("secret text");
    expect(spans.find((span) => span.name === "backfill")?.attributes).toMatchObject({
      "teleclaude.outcome": "done",
      "teleclaude.envoy.backfill.fetched": 250,
      "teleclaude.bot": "my_bot",
    });
    // Again, for another bot or later: the cache first, then only what is newer.
    client.chats.set(7, chatOf(7, 260));
    links.requests.length = 0;
    client.historyCalls.length = 0;
    envoy.linkEvent("personal", "my_bot", {
      type: "envoy-history",
      account: "personal",
      run: "run2",
      chats: [7],
    });
    await untilStep(links, "done");
    steps = historySteps(links);
    expect(toldIds(steps, true)).toHaveLength(250);
    expect(toldIds(steps, false)).toEqual([251, 252, 253, 254, 255, 256, 257, 258, 259, 260]);
    expect(client.historyCalls.map((call) => call.query)).toEqual([{ afterId: 250, limit: 100 }]);
  });

  it("asks Telegram for nothing but getHistory, and fails a chat whose peer the session lacks", async () => {
    const spans: SpanRecord[] = [];
    const tracer = new Tracer({ enabled: true, sink: (span) => spans.push(span) });
    const { envoy, library, links, logs } = make(setUp(), { tracer });
    await envoy.sync();
    const client = library.clients[0] as FakeClient;
    client.chats.set(7, chatOf(7, 150));
    client.unknownPeers.add(9);
    spans.length = 0;
    envoy.linkEvent("personal", "my_bot", {
      type: "envoy-history",
      account: "personal",
      run: "run1",
      chats: [9, 7],
    });
    await untilStep(links, "done");
    const steps = historySteps(links);
    expect(steps.find((step) => step.kind === "chat-failed")).toEqual({
      kind: "chat-failed",
      chatId: 9,
      error: expect.stringContaining("doesn't know chat 9 yet"),
    });
    expect(steps.find((step) => step.kind === "chat-done")).toMatchObject({ chatId: 7 });
    // Only the history's own calls: no chat list, no user lookup to learn chat 9.
    expect(client.peerCalls).toEqual([]);
    const calls = spans.filter((span) => span.name.startsWith("mtproto "));
    expect(calls.map((span) => span.name)).toEqual([
      "mtproto messages.getHistory",
      "mtproto messages.getHistory",
    ]);
    // The log names the chat and why, as it fails and in the summary; the span counts them.
    for (let i = 0; i < 200 && !spans.some((span) => span.name === "backfill"); i += 1) {
      await flush(2);
    }
    expect(logs).toContain(
      "account personal: the backfill for my_bot couldn't read chat 9: UNKNOWN_PEER",
    );
    expect(logs).toContain(
      "account personal: the backfill for my_bot is done (150 fetched, 0 from the cache, 1 chat(s) failed: 9 UNKNOWN_PEER)",
    );
    const run = spans.find((span) => span.name === "backfill");
    expect(run?.attributes["teleclaude.envoy.backfill.failed"]).toBe(1);
    expect(run?.attributes["teleclaude.envoy.backfill.failure_reasons"]).toEqual(["UNKNOWN_PEER"]);
  });

  it("looks a lazy run's unknown peer up once by the message that started it, then reads the chat", async () => {
    const fs = setUp();
    const spans: SpanRecord[] = [];
    const tracer = new Tracer({ enabled: true, sink: (span) => spans.push(span) });
    const { envoy, library, links, logs } = make(fs, { tracer });
    await envoy.sync();
    const client = library.clients[0] as FakeClient;
    client.chats.set(9, chatOf(9, 30));
    client.chats.set(7, chatOf(7, 20));
    client.unknownPeers.add(9);
    client.messageChats.set(500, 9);
    spans.length = 0;
    envoy.linkEvent("personal", "my_bot", {
      type: "envoy-history",
      account: "personal",
      run: "run1",
      chats: [9, 7],
      // Chat 7's peer is known: no lookup for it.
      lookups: [
        { chatId: 9, messageId: 500 },
        { chatId: 7, messageId: 600 },
      ],
    });
    await untilStep(links, "done");
    const steps = historySteps(links);
    expect(steps.filter((step) => step.kind === "chat-done").map((step) => step.chatId)).toEqual([
      9, 7,
    ]);
    expect(steps.some((step) => step.kind === "chat-failed")).toBe(false);
    // One messages.getMessages, by the message's id alone; no username lookup, no chat list.
    expect(client.peerCalls).toEqual(["messages.getMessages 500"]);
    const audit = fs.entries.get(files.audit)?.text ?? "";
    expect(audit).toContain(
      '"action":"messages.getMessages","chatId":9,"messageIds":[500],"by":{"kind":"bot","bot":"my_bot"},"outcome":"done"',
    );
    for (let i = 0; i < 200 && !spans.some((span) => span.name === "backfill"); i += 1) {
      await flush(2);
    }
    const run = spans.find((span) => span.name === "backfill");
    expect(run?.attributes["teleclaude.envoy.backfill.lookups"]).toBe(1);
    expect(run?.attributes["teleclaude.envoy.backfill.lookups_failed"]).toBe(0);
    expect(logs).toContain(
      "account personal: the lazy backfill for my_bot looked up chat 9 by its message: found",
    );
  });

  it("looks a chat up once only: a lazy run after a failed lookup fails it without another", async () => {
    const spans: SpanRecord[] = [];
    const tracer = new Tracer({ enabled: true, sink: (span) => spans.push(span) });
    const { envoy, library, links, logs } = make(setUp(), { tracer });
    await envoy.sync();
    const client = library.clients[0] as FakeClient;
    client.unknownPeers.add(9);
    client.unknownPeers.add(11);
    // Message 500 is another chat's; looking up 700 fails with Telegram's code.
    client.messageChats.set(500, 4);
    const failing: string[] = [];
    client.peerFailures.set("messages.getMessages", failing);
    const original = client.resolveByMessage.bind(client);
    client.resolveByMessage = async (userId, messageId) => {
      if (messageId === 700) {
        failing.push("MESSAGE_IDS_EMPTY");
      }
      return original(userId, messageId);
    };
    const lazy = (run: string) =>
      envoy.linkEvent("personal", "my_bot", {
        type: "envoy-history",
        account: "personal",
        run,
        chats: [9, 11],
        lookups: [
          { chatId: 9, messageId: 500 },
          { chatId: 11, messageId: 700 },
        ],
      });
    lazy("run1");
    await untilStep(links, "done");
    let failed = historySteps(links).filter((step) => step.kind === "chat-failed");
    expect(failed).toEqual([
      { kind: "chat-failed", chatId: 9, error: expect.stringContaining("doesn't know chat 9 yet") },
      { kind: "chat-failed", chatId: 11, error: "MESSAGE_IDS_EMPTY" },
    ]);
    expect(client.peerCalls).toEqual(["messages.getMessages 500", "messages.getMessages 700"]);
    for (let i = 0; i < 200 && !spans.some((span) => span.name === "backfill"); i += 1) {
      await flush(2);
    }
    expect(logs).toContain(
      "account personal: the backfill for my_bot is done (0 fetched, 0 from the cache, 2 chat(s) failed: 9 UNKNOWN_PEER, 11 MESSAGE_IDS_EMPTY)",
    );
    expect(spans.find((span) => span.name === "backfill")?.attributes).toMatchObject({
      "teleclaude.envoy.backfill.lookups": 2,
      "teleclaude.envoy.backfill.lookups_failed": 2,
    });
    // Again: no second lookup of either chat, ever: the first lookup's answer stands.
    links.requests.length = 0;
    lazy("run2");
    await untilStep(links, "done");
    failed = historySteps(links).filter((step) => step.kind === "chat-failed");
    expect(failed.map((step) => step.kind === "chat-failed" && step.chatId)).toEqual([9, 11]);
    expect(client.peerCalls).toHaveLength(2);
  });

  it("keeps a chat's one lookup across a restart: found, not found and a code alike", async () => {
    const fs = setUp();
    const library = new FakeLibrary();
    library.db = new DatabaseSync(":memory:");
    const lazy = (envoy: Envoy, run: string) =>
      envoy.linkEvent("personal", "my_bot", {
        type: "envoy-history",
        account: "personal",
        run,
        chats: [9, 11, 13],
        lookups: [
          { chatId: 9, messageId: 500 },
          { chatId: 11, messageId: 600 },
          { chatId: 13, messageId: 700 },
        ],
      });
    const first = make(fs, { library });
    await first.envoy.sync();
    const client = library.clients[0] as FakeClient;
    client.chats.set(9, chatOf(9, 5));
    for (const chatId of [9, 11, 13]) {
      client.unknownPeers.add(chatId);
    }
    // 500 is chat 9's (found), 600 another chat's (not found); 700's lookup fails with a code.
    client.messageChats.set(500, 9);
    client.messageChats.set(600, 4);
    const failing: string[] = [];
    client.peerFailures.set("messages.getMessages", failing);
    const original = client.resolveByMessage.bind(client);
    client.resolveByMessage = async (userId, messageId) => {
      if (messageId === 700) {
        failing.push("MESSAGE_IDS_EMPTY");
      }
      return original(userId, messageId);
    };
    lazy(first.envoy, "run1");
    await untilStep(first.links, "done");
    expect(client.peerCalls).toEqual([
      "messages.getMessages 500",
      "messages.getMessages 600",
      "messages.getMessages 700",
    ]);
    // A new envoy over the same database, whose session lost chat 9's peer again: none of the
    // three is looked up again, each fails with what its lookup answered.
    const second = make(fs, { library });
    await second.envoy.sync();
    const again = library.clients.at(-1) as FakeClient;
    expect(again).not.toBe(client);
    for (const chatId of [9, 11, 13]) {
      again.unknownPeers.add(chatId);
    }
    again.messageChats.set(500, 9);
    again.messageChats.set(600, 11);
    again.messageChats.set(700, 13);
    lazy(second.envoy, "run2");
    await untilStep(second.links, "done");
    expect(again.peerCalls).toEqual([]);
    expect(historySteps(second.links).filter((step) => step.kind === "chat-failed")).toEqual([
      { kind: "chat-failed", chatId: 9, error: expect.stringContaining("doesn't know chat 9 yet") },
      {
        kind: "chat-failed",
        chatId: 11,
        error: expect.stringContaining("doesn't know chat 11 yet"),
      },
      { kind: "chat-failed", chatId: 13, error: "MESSAGE_IDS_EMPTY" },
    ]);
    expect(second.logs).toContain(
      "account personal: the lazy backfill for my_bot doesn't look chat 13 up again: it was, by message 700 at 1970-01-01T00:16:40.000Z (MESSAGE_IDS_EMPTY)",
    );
    expect(second.logs).toContain(
      "account personal: the lazy backfill for my_bot doesn't look chat 11 up again: it was, by message 600 at 1970-01-01T00:16:40.000Z (not-found)",
    );
  });

  it("records no lookup a flood wait cut short: the chat keeps its one lookup", async () => {
    const { envoy, library, links } = make(setUp(), { sleep: async () => undefined });
    await envoy.sync();
    const client = library.clients[0] as FakeClient;
    client.chats.set(9, chatOf(9, 3));
    client.unknownPeers.add(9);
    client.messageChats.set(500, 9);
    // Waited out once, then asked again and still flooded: no answer.
    client.peerFailures.set("messages.getMessages", ["FLOOD_WAIT_5", "FLOOD_WAIT_5"]);
    const lazy = (run: string) =>
      envoy.linkEvent("personal", "my_bot", {
        type: "envoy-history",
        account: "personal",
        run,
        chats: [9],
        lookups: [{ chatId: 9, messageId: 500 }],
      });
    lazy("run1");
    await untilStep(links, "done");
    expect(historySteps(links).find((step) => step.kind === "chat-failed")).toEqual({
      kind: "chat-failed",
      chatId: 9,
      error: "FLOOD_WAIT_5",
    });
    expect(client.db.prepare("SELECT COUNT(*) AS n FROM envoy_lookups").get()).toEqual({ n: 0 });
    links.requests.length = 0;
    lazy("run2");
    await untilStep(links, "done");
    expect(client.peerCalls).toHaveLength(3);
    expect(historySteps(links).find((step) => step.kind === "chat-done")).toMatchObject({
      chatId: 9,
    });
    expect(
      client.db.prepare("SELECT chat_id, message_id, outcome FROM envoy_lookups").all(),
    ).toEqual([{ chat_id: 9, message_id: 500, outcome: "found" }]);
  });

  it("looks nobody up for the owner's run, even where a message would find them", async () => {
    const { envoy, library, links } = make(setUp());
    await envoy.sync();
    const client = library.clients[0] as FakeClient;
    client.chats.set(9, chatOf(9, 10));
    client.unknownPeers.add(9);
    client.messageChats.set(500, 9);
    envoy.linkEvent("personal", "my_bot", {
      type: "envoy-history",
      account: "personal",
      run: "run1",
      chats: [9],
    });
    await untilStep(links, "done");
    expect(historySteps(links).find((step) => step.kind === "chat-failed")).toEqual({
      kind: "chat-failed",
      chatId: 9,
      error: expect.stringContaining("doesn't know chat 9 yet"),
    });
    expect(client.peerCalls).toEqual([]);
  });

  it("refuses a run whose lookups name another chat, a chat twice, or a bad message id", async () => {
    const { envoy, library, logs } = make(setUp());
    await envoy.sync();
    const client = library.clients[0] as FakeClient;
    const event = (lookups: unknown) => ({
      type: "envoy-history",
      account: "personal",
      run: "run1",
      chats: [9],
      lookups,
    });
    for (const bad of [
      [{ chatId: 8, messageId: 1 }],
      [
        { chatId: 9, messageId: 1 },
        { chatId: 9, messageId: 2 },
      ],
      [{ chatId: 9, messageId: 0 }],
      [{ chatId: 9 }],
      { chatId: 9, messageId: 1 },
    ]) {
      envoy.linkEvent("personal", "my_bot", event(bad));
    }
    await flush(10);
    expect(client.historyCalls).toEqual([]);
    expect(logs.filter((line) => line.includes("doesn't take (envoy-history)"))).toHaveLength(5);
  });

  it("stops at `since`, and a later run with an earlier one goes on below", async () => {
    const { envoy, library, links } = make(setUp());
    await envoy.sync();
    const client = library.clients[0] as FakeClient;
    client.chats.set(7, chatOf(7, 250));
    const since = 1_000_000 + 200 * 60_000;
    envoy.linkEvent("personal", "my_bot", {
      type: "envoy-history",
      account: "personal",
      run: "run1",
      chats: [7],
      since,
    });
    await untilStep(links, "done");
    expect(toldIds(historySteps(links))).toEqual(Array.from({ length: 50 }, (_, i) => i + 201));
    expect(client.historyCalls).toHaveLength(1);
    links.requests.length = 0;
    client.historyCalls.length = 0;
    envoy.linkEvent("personal", "my_bot", {
      type: "envoy-history",
      account: "personal",
      run: "run2",
      chats: [7],
    });
    await untilStep(links, "done");
    expect(toldIds(historySteps(links), true)).toHaveLength(100);
    expect(toldIds(historySteps(links), false)).toHaveLength(150);
    expect(client.historyCalls.map((call) => call.query)).toEqual([
      { afterId: 250, limit: 100 },
      { beforeId: 151, limit: 100 },
      { beforeId: 51, limit: 100 },
    ]);
  });

  it("waits out a flood wait, tells it, and asks again; a chat that fails doesn't end the run", async () => {
    const waits: number[] = [];
    const { envoy, library, links } = make(setUp(), {
      sleep: async (ms) => {
        waits.push(ms);
      },
    });
    await envoy.sync();
    const client = library.clients[0] as FakeClient;
    client.chats.set(7, chatOf(7, 3));
    client.chats.set(8, chatOf(8, 2));
    client.failures.push("FLOOD_WAIT_17", "", "PEER_ID_INVALID");
    envoy.linkEvent("personal", "my_bot", {
      type: "envoy-history",
      account: "personal",
      run: "run1",
      chats: [7, 9, 8],
    });
    await untilStep(links, "done");
    const steps = historySteps(links);
    expect(waits).toEqual([17_000]);
    expect(steps.filter((step) => step.kind !== "messages")).toEqual([
      { kind: "flood-wait", seconds: 17 },
      { kind: "chat-done", chatId: 7, cached: 0, fetched: 3 },
      { kind: "chat-failed", chatId: 9, error: "PEER_ID_INVALID" },
      { kind: "chat-done", chatId: 8, cached: 0, fetched: 2 },
      { kind: "done" },
    ]);
  });

  it("refuses a second backfill of the account, and one of an account not logged in", async () => {
    const { envoy, library, links } = make(setUp(), {
      sleep: (_ms, signal) =>
        new Promise((_resolve, reject) =>
          signal.addEventListener("abort", () => reject(new Error("aborted"))),
        ),
    });
    await envoy.sync();
    const client = library.clients[0] as FakeClient;
    client.chats.set(7, chatOf(7, 3));
    client.failures.push("FLOOD_WAIT_60");
    envoy.linkEvent("personal", "my_bot", {
      type: "envoy-history",
      account: "personal",
      run: "run1",
      chats: [7],
    });
    await untilStep(links, "flood-wait");
    envoy.linkEvent("personal", "my_bot", {
      type: "envoy-history",
      account: "personal",
      run: "run2",
      chats: [7],
    });
    await flush(10);
    expect(
      links.requests.find((each) => (each.body as { run: string }).run === "run2")?.body,
    ).toMatchObject({
      step: {
        kind: "failed",
        error: "a backfill of account personal is under way already (from my_bot)",
      },
    });
    // Cancelled from the bot: it ends, and says so.
    envoy.linkEvent("personal", "my_bot", { type: "envoy-history-cancel", run: "run1" });
    await flush(20);
    expect(
      historySteps(links)
        .filter((step) => step.kind === "failed")
        .map((step) => step),
    ).toContainEqual({ kind: "failed", error: "the backfill was cancelled" });
    const out = make(new FakeFiles().file(paths.file, YAML));
    await out.envoy.sync();
    out.envoy.linkEvent("personal", "my_bot", {
      type: "envoy-history",
      account: "personal",
      run: "run3",
      chats: [7],
    });
    await untilStep(out.links, "failed");
    expect(historySteps(out.links)).toEqual([
      { kind: "failed", error: "account personal isn't logged in (logged-out)" },
    ]);
  });

  it("downloads only a file of a message a backfill fetched, and tells how it went", async () => {
    const fs = setUp();
    const { envoy, library, links } = make(fs);
    await envoy.sync();
    const client = library.clients[0] as FakeClient;
    const chat = chatOf(7, 5);
    // Message 5 is a PDF (a bill, say): the secretary role's download.
    chat[4] = { ...(chat[4] as HistoryMessage), kind: "document", text: "" };
    client.chats.set(7, chat);
    envoy.linkEvent("personal", "my_bot", {
      type: "envoy-history",
      account: "personal",
      run: "run1",
      chats: [7],
    });
    await untilStep(links, "done");
    links.requests.length = 0;
    client.mediaFile = { mime: "application/pdf", fileName: "bill.pdf" };
    for (const [request, messageId] of [
      ["d1", 4],
      ["d2", 3],
      ["d3", 5],
    ] as const) {
      envoy.linkEvent("personal", "my_bot", {
        type: "envoy-media",
        account: "personal",
        request,
        chatId: 7,
        messageId,
        file: `/tmp/notes/${request}.ogg`,
      });
    }
    await flush(20);
    expect([...client.downloads].sort((a, b) => a.messageId - b.messageId)).toEqual([
      { chatId: 7, messageId: 4, file: "/tmp/notes/d1.ogg" },
      { chatId: 7, messageId: 5, file: "/tmp/notes/d3.ogg" },
    ]);
    expect(
      links.requests
        .map((each) => each.body as { request: string })
        .sort((a, b) => a.request.localeCompare(b.request)),
    ).toEqual([
      {
        type: "account-media",
        request: "d1",
        ok: true,
        mime: "application/pdf",
        fileName: "bill.pdf",
        sessionId: "envoy:personal",
        account: "personal",
      },
      {
        type: "account-media",
        request: "d2",
        ok: false,
        error: "message 3 in chat 7 is no message with a file a backfill fetched",
        sessionId: "envoy:personal",
        account: "personal",
      },
      {
        type: "account-media",
        request: "d3",
        ok: true,
        mime: "application/pdf",
        fileName: "bill.pdf",
        sessionId: "envoy:personal",
        account: "personal",
      },
    ]);
    expect(fs.entries.get(files.audit)?.text).toContain('"action":"upload.getFile","chatId":7');
  });
});

/** The block and report answers the envoy told on the link. */
function peerAnswers(links: FakeLinks): { request: string; results: unknown[]; error?: string }[] {
  return links.requests
    .map((each) => each.body as { type: string; request: string; results: unknown[] })
    .filter((body) => body.type === "account-peer-action");
}

async function untilPeerAnswer(links: FakeLinks, count = 1): Promise<void> {
  for (let i = 0; i < 200 && peerAnswers(links).length < count; i += 1) {
    await flush(2);
  }
}

function auditLines(fs: FakeFiles): Record<string, unknown>[] {
  return (fs.entries.get(files.audit)?.text ?? "")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe("a block and report from the bot", () => {
  const event = (extra: Record<string, unknown> = {}) => ({
    type: "envoy-peer-action",
    account: "personal",
    request: "p1",
    chatId: 7,
    actions: ["block", "report-spam"],
    by: { press: "cbq123", userId: 42 },
    ...extra,
  });

  it("reports first (reportSpam while Telegram offers it), then blocks, never deletes the chat; audited", async () => {
    const fs = setUp();
    const { envoy, library, links } = make(fs);
    await envoy.sync();
    const client = library.clients[0] as FakeClient;
    envoy.linkEvent("personal", "my_bot", event());
    await untilPeerAnswer(links);
    expect(client.peerCalls).toEqual([
      "messages.getPeerSettings 7",
      "messages.reportSpam 7",
      "contacts.block 7",
    ]);
    expect(peerAnswers(links)).toEqual([
      {
        type: "account-peer-action",
        request: "p1",
        sessionId: "envoy:personal",
        account: "personal",
        results: [
          { action: "report-spam", outcome: "done", method: "messages.reportSpam" },
          { action: "block", outcome: "done", method: "contacts.block" },
        ],
      },
    ]);
    const audit = auditLines(fs);
    expect(audit.map((entry) => [entry.action, entry.chatId, entry.outcome])).toEqual([
      ["messages.getPeerSettings", 7, "done"],
      ["messages.reportSpam", 7, "done"],
      ["contacts.block", 7, "done"],
    ]);
    expect(audit[2]?.by).toEqual({ kind: "bot", bot: "my_bot", press: "cbq123", userId: 42 });
  });

  it("reports with account.reportPeer when the chat is no longer a new one", async () => {
    const { envoy, library, links } = make(setUp());
    await envoy.sync();
    const client = library.clients[0] as FakeClient;
    client.reportSpamOffered = false;
    envoy.linkEvent("personal", "my_bot", event({ actions: ["report-spam"] }));
    await untilPeerAnswer(links);
    expect(client.peerCalls).toEqual(["messages.getPeerSettings 7", "account.reportPeer 7"]);
    expect(peerAnswers(links)[0]?.results).toEqual([
      { action: "report-spam", outcome: "done", method: "account.reportPeer" },
    ]);
  });

  it("blocks even when the report fails, and waits a flood wait out once", async () => {
    const waits: number[] = [];
    const { envoy, library, links } = make(setUp(), {
      sleep: async (ms) => {
        waits.push(ms);
      },
    });
    await envoy.sync();
    const client = library.clients[0] as FakeClient;
    client.peerFailures.set("messages.reportSpam", ["PEER_ID_INVALID"]);
    client.peerFailures.set("contacts.block", ["FLOOD_WAIT_3"]);
    envoy.linkEvent("personal", "my_bot", event());
    await untilPeerAnswer(links);
    expect(waits).toEqual([3000]);
    expect(peerAnswers(links)[0]?.results).toEqual([
      {
        action: "report-spam",
        outcome: "failed",
        code: "PEER_ID_INVALID",
        error: "Telegram answered PEER_ID_INVALID",
      },
      { action: "block", outcome: "done", method: "contacts.block" },
    ]);
    // A second flood wait is told back, not waited out again.
    client.peerFailures.set("contacts.block", ["FLOOD_WAIT_5", "FLOOD_WAIT_5"]);
    envoy.linkEvent("personal", "my_bot", event({ request: "p2", actions: ["block"] }));
    await untilPeerAnswer(links, 2);
    expect(waits).toEqual([3000, 5000]);
    expect(peerAnswers(links)[1]?.results).toEqual([
      {
        action: "block",
        outcome: "failed",
        code: "FLOOD_WAIT_5",
        error: "Telegram answered FLOOD_WAIT_5",
      },
    ]);
  });

  it("deletes the chat only when asked, for both sides only with revoke", async () => {
    const { envoy, library, links } = make(setUp());
    await envoy.sync();
    const client = library.clients[0] as FakeClient;
    envoy.linkEvent(
      "personal",
      "my_bot",
      event({ actions: ["delete-history", "block"], revoke: true }),
    );
    await untilPeerAnswer(links);
    expect(client.peerCalls).toEqual(["contacts.block 7", "messages.deleteHistory:revoke 7"]);
  });

  it("fails an unknown peer as a backfill does, and looks it up once by a username that still names it", async () => {
    const fs = setUp();
    const { envoy, library, links } = make(fs);
    await envoy.sync();
    const client = library.clients[0] as FakeClient;
    client.unknownPeers.add(7);
    envoy.linkEvent("personal", "my_bot", event());
    await untilPeerAnswer(links);
    expect(client.peerCalls).toEqual([]);
    expect(peerAnswers(links)[0]?.results).toEqual([
      {
        action: "report-spam",
        outcome: "failed",
        code: "UNKNOWN_PEER",
        error: expect.stringContaining("doesn't know user 7"),
      },
      {
        action: "block",
        outcome: "failed",
        code: "UNKNOWN_PEER",
        error: expect.stringContaining("nothing to look them up by"),
      },
    ]);
    // A username that now names someone else: nobody is blocked.
    client.usernames.set("spammer", 8);
    client.unknownPeers.add(8);
    envoy.linkEvent("personal", "my_bot", event({ request: "p2", username: "spammer" }));
    await untilPeerAnswer(links, 2);
    expect(client.peerCalls).toEqual(["contacts.resolveUsername @spammer"]);
    expect(peerAnswers(links)[1]?.results).toMatchObject([
      { outcome: "failed", code: "UNKNOWN_PEER", error: expect.stringContaining("someone else") },
      { outcome: "failed", code: "UNKNOWN_PEER" },
    ]);
    // One that names the chat's user: looked up once, then reported and blocked.
    client.usernames.set("spammer", 7);
    client.peerCalls.length = 0;
    envoy.linkEvent("personal", "my_bot", event({ request: "p3", username: "spammer" }));
    await untilPeerAnswer(links, 3);
    expect(client.peerCalls).toEqual([
      "contacts.resolveUsername @spammer",
      "messages.getPeerSettings 7",
      "messages.reportSpam 7",
      "contacts.block 7",
    ]);
    expect(auditLines(fs).map((entry) => entry.action)).toContain("contacts.resolveUsername");
  });

  it("makes no lookup for a peer the session knows, even with a message and a username", async () => {
    const { envoy, library, links } = make(setUp());
    await envoy.sync();
    const client = library.clients[0] as FakeClient;
    envoy.linkEvent("personal", "my_bot", event({ messageId: 55, username: "spammer" }));
    await untilPeerAnswer(links);
    expect(client.peerCalls).toEqual([
      "messages.getPeerSettings 7",
      "messages.reportSpam 7",
      "contacts.block 7",
    ]);
  });

  it("looks an unknown peer up by the flagged message, then reports and blocks", async () => {
    const fs = setUp();
    const { envoy, library, links } = make(fs);
    await envoy.sync();
    const client = library.clients[0] as FakeClient;
    client.unknownPeers.add(7);
    client.messageChats.set(55, 7);
    envoy.linkEvent("personal", "my_bot", event({ messageId: 55, username: "spammer" }));
    await untilPeerAnswer(links);
    // The message found them: the username isn't looked up.
    expect(client.peerCalls).toEqual([
      "messages.getMessages 55",
      "messages.getPeerSettings 7",
      "messages.reportSpam 7",
      "contacts.block 7",
    ]);
    expect(peerAnswers(links)[0]?.results).toMatchObject([
      { action: "report-spam", outcome: "done" },
      { action: "block", outcome: "done" },
    ]);
    expect(auditLines(fs).map((entry) => entry.action)).toContain("messages.getMessages");
  });

  it("looks an unknown peer up by the username when no message finds them", async () => {
    const { envoy, library, links } = make(setUp());
    await envoy.sync();
    const client = library.clients[0] as FakeClient;
    client.unknownPeers.add(7);
    client.usernames.set("spammer", 7);
    envoy.linkEvent("personal", "my_bot", event({ username: "spammer" }));
    await untilPeerAnswer(links);
    expect(client.peerCalls).toEqual([
      "contacts.resolveUsername @spammer",
      "messages.getPeerSettings 7",
      "messages.reportSpam 7",
      "contacts.block 7",
    ]);
    // A message of another chat: not taken; the username is tried after it.
    client.unknownPeers.add(7);
    client.messageChats.set(56, 8);
    client.peerCalls.length = 0;
    envoy.linkEvent(
      "personal",
      "my_bot",
      event({ request: "p2", messageId: 56, username: "spammer" }),
    );
    await untilPeerAnswer(links, 2);
    expect(client.peerCalls).toEqual([
      "messages.getMessages 56",
      "contacts.resolveUsername @spammer",
      "messages.getPeerSettings 7",
      "messages.reportSpam 7",
      "contacts.block 7",
    ]);
  });

  it("fails with UNKNOWN_PEER, saying why, when neither the message nor the username finds them", async () => {
    const { envoy, library, links } = make(setUp());
    await envoy.sync();
    const client = library.clients[0] as FakeClient;
    client.unknownPeers.add(7);
    client.peerFailures.set("messages.getMessages", ["MESSAGE_IDS_EMPTY"]);
    envoy.linkEvent("personal", "my_bot", event({ messageId: 55, username: "spammer" }));
    await untilPeerAnswer(links);
    expect(client.peerCalls).toEqual([
      "messages.getMessages 55",
      "contacts.resolveUsername @spammer",
    ]);
    const results = peerAnswers(links)[0]?.results;
    expect(results).toMatchObject([
      { action: "report-spam", outcome: "failed", code: "UNKNOWN_PEER" },
      { action: "block", outcome: "failed", code: "UNKNOWN_PEER" },
    ]);
    const error = (results?.[0] as { error?: string } | undefined)?.error;
    expect(error).toContain("couldn't look them up");
    expect(error).toContain("looking up message 55 failed: MESSAGE_IDS_EMPTY");
    expect(error).toContain("@spammer names no user");
    expect(error).toContain("opening the chat in the account's Telegram app lets it");
  });

  it("stops at a code that says the login is gone, and the account's state follows", async () => {
    const { envoy, library, links } = make(setUp());
    await envoy.sync();
    const client = library.clients[0] as FakeClient;
    client.peerFailures.set("messages.getPeerSettings", ["SESSION_REVOKED"]);
    envoy.linkEvent("personal", "my_bot", event());
    await untilPeerAnswer(links);
    expect(client.peerCalls).toEqual(["messages.getPeerSettings 7"]);
    expect(peerAnswers(links)[0]?.results).toMatchObject([
      { action: "report-spam", outcome: "failed", code: "SESSION_REVOKED" },
      { action: "block", outcome: "failed", code: "SESSION_REVOKED" },
    ]);
    expect(envoy.status().accounts[0]?.state).toBe("revoked");
  });

  it("refuses a bot the account doesn't serve, an account not logged in, and a malformed event", async () => {
    const fs = setUp();
    const { envoy, library, links, logs } = make(fs);
    await envoy.sync();
    const client = library.clients[0] as FakeClient;
    envoy.linkEvent("personal", "other_bot", event());
    await untilPeerAnswer(links);
    expect(peerAnswers(links)[0]).toMatchObject({
      results: [],
      error: expect.stringContaining("no account personal for other_bot"),
    });
    expect(auditLines(fs).at(-1)).toMatchObject({ action: "peer-action", outcome: "refused" });
    // block and unblock together, a group's id, no press: not an event the envoy takes.
    for (const bad of [
      event({ actions: ["block", "unblock"] }),
      event({ chatId: -1001 }),
      event({ by: undefined }),
    ]) {
      envoy.linkEvent("personal", "my_bot", bad);
    }
    await flush(10);
    expect(client.peerCalls).toEqual([]);
    expect(peerAnswers(links)).toHaveLength(1);
    expect(logs.filter((line) => line.includes("doesn't take (envoy-peer-action)"))).toHaveLength(
      3,
    );
    const out = make(new FakeFiles().file(paths.file, YAML));
    await out.envoy.sync();
    out.envoy.linkEvent("personal", "my_bot", event());
    await untilPeerAnswer(out.links);
    expect(peerAnswers(out.links)[0]).toMatchObject({
      results: [],
      error: "account personal isn't logged in (logged-out)",
    });
  });
});

describe("one account per Telegram user", () => {
  const NAMED =
    "# my accounts\naccounts:\n  personal: # set up from the bot\n    api-id: 1234567\n    bots: [my_bot]\n";
  const renamed = accountFiles(paths, "anna_k");

  /** An account set up, never logged in: its folder and api_hash, no database. */
  function provisional(yaml = NAMED): FakeFiles {
    return new FakeFiles()
      .file(paths.file, yaml)
      .dir(paths.dir)
      .dir(files.dir)
      .file(files.apiHash, `${HASH}\n`);
  }

  /** A QR login of `personal` from the host, to its last step. */
  async function qrLogin(envoy: Envoy, login: string): Promise<LoginStep> {
    await ask(envoy, { type: "login-start", login, account: "personal", method: "qr" });
    await ask(envoy, { type: "login-next", login });
    await ask(envoy, { type: "login-next", login });
    await ask(envoy, { type: "login-answer", login, answer: PASSWORD });
    return stepOf(await ask(envoy, { type: "login-next", login }));
  }

  it("renames the account after its user's username once logged in, keeping everything", async () => {
    const fs = provisional();
    const library = new FakeLibrary();
    library.user = { id: 42, username: "Anna_K" };
    library.files = fs;
    const spans: SpanRecord[] = [];
    const tracer = new Tracer({ enabled: true, sink: (span) => spans.push(span) });
    const { envoy, links } = make(fs, { library, tracer });
    await envoy.sync();
    expect(await qrLogin(envoy, "r1")).toEqual({ kind: "done", userId: 42, account: "anna_k" });
    // envoy.yaml: the key renamed, its comments kept.
    expect(fs.entries.get(paths.file)?.text).toBe(NAMED.replace("personal:", "anna_k:"));
    // The folder moved, with the session, the api_hash and the audit log.
    expect(fs.entries.has(files.dir)).toBe(false);
    expect(fs.entries.get(renamed.apiHash)?.text).toBe(`${HASH}\n`);
    expect(fs.entries.has(renamed.database)).toBe(true);
    const audit = (fs.entries.get(renamed.audit)?.text ?? "").trim().split("\n");
    expect(audit.map((line) => JSON.parse(line).action)).toEqual(["login", "rename"]);
    expect(JSON.parse(audit[1] ?? "{}")).toMatchObject({ from: "personal", to: "anna_k" });
    // The client was stopped, then started again under the new name.
    expect(library.clients).toHaveLength(2);
    expect(library.clients[0]?.closed).toBe(true);
    expect(library.clients[1]?.options.database).toBe(renamed.database);
    expect(envoy.status().accounts).toMatchObject([
      { name: "anna_k", state: "logged-in", userId: 42, username: "Anna_K" },
    ]);
    // The switchboard was told on the old link, which closed; the new name links.
    expect(links.told).toEqual([{ from: "personal", to: "anna_k", merged: false, bot: "my_bot" }]);
    expect(links.sets.at(-1)).toEqual({ account: "anna_k", bots: ["my_bot"], userId: 42 });
    expect(links.sets).toContainEqual({ account: "personal", bots: [] });
    await flush(4);
    // Told every bot: the journal is gone.
    expect(fs.entries.has(renamesFile(paths))).toBe(false);
    expect(links.renames.size).toBe(0);
    const span = spans.find((each) => each.name === "account rename");
    expect(span?.attributes).toMatchObject({
      "teleclaude.envoy.account": "personal",
      "teleclaude.envoy.account.to": "anna_k",
      "teleclaude.outcome": "done",
    });
    expect(JSON.stringify(span?.attributes)).not.toContain("42");
  });

  it("keeps the name without a username, or when the username's is taken", async () => {
    const plain = make(provisional());
    await plain.envoy.sync();
    expect(await qrLogin(plain.envoy, "r2")).toMatchObject({ kept: "no-username" });
    expect(plain.envoy.status().accounts[0]?.name).toBe("personal");

    const taken = `${NAMED}  anna_k:\n    api-id: 7\n    bots: [other_bot]\n`;
    const library = new FakeLibrary();
    library.user = { id: 42, username: "anna_k" };
    const held = make(provisional(taken), { library });
    await held.envoy.sync();
    const step = await qrLogin(held.envoy, "r3");
    expect(step).toEqual({ kind: "done", userId: 42, kept: "taken" });
    expect(held.logs.join("\n")).toContain("anna_k is taken by another account");
  });

  it("finishes a rename the envoy stopped in the middle of, and tells the bots it missed", async () => {
    const fs = provisional();
    const library = new FakeLibrary();
    library.user = { id: 42, username: "anna_k" };
    library.files = fs;
    const first = make(fs, { library });
    await first.envoy.sync();
    fs.failRename = true;
    // The folder's rename fails: the login stands under the old name.
    expect(await qrLogin(first.envoy, "r4")).toEqual({ kind: "done", userId: 42 });
    expect(JSON.parse(fs.entries.get(renamesFile(paths))?.text ?? "{}")).toEqual({
      renames: [{ from: "personal", to: "anna_k", merged: false, bots: ["my_bot"] }],
    });
    await first.envoy.stop();
    // The next envoy finishes the files' steps, and its new links tell the bot first.
    const second = make(fs, { library });
    await second.envoy.sync();
    expect(fs.entries.get(paths.file)?.text).toContain("anna_k:");
    expect(fs.entries.has(renamed.database)).toBe(true);
    expect(second.envoy.status().accounts).toMatchObject([{ name: "anna_k", state: "logged-in" }]);
    expect(second.links.renames.get("anna_k")).toEqual([
      { from: "personal", merged: false, bots: ["my_bot"] },
    ]);
    second.envoy.renameTold("anna_k", "personal", "my_bot");
    await flush(4);
    expect(fs.entries.has(renamesFile(paths))).toBe(false);
    expect(second.links.renames.size).toBe(0);
  });

  it("keeps a rename for a bot whose switchboard isn't running until it links", async () => {
    const fs = provisional();
    const library = new FakeLibrary();
    library.user = { id: 42, username: "anna_k" };
    library.files = fs;
    const { envoy, links } = make(fs, { library });
    links.up = () => false;
    await envoy.sync();
    expect(await qrLogin(envoy, "r5")).toMatchObject({ account: "anna_k" });
    await flush(4);
    expect(links.renames.get("anna_k")).toEqual([
      { from: "personal", merged: false, bots: ["my_bot"] },
    ]);
    expect(fs.entries.has(renamesFile(paths))).toBe(true);
  });

  it("merges a second login of the same Telegram user into its account", async () => {
    const yaml = `${NAMED}  anna:\n    api-id: 1234567\n    bots: [other_bot]\n`;
    const anna = accountFiles(paths, "anna");
    const fs = provisional(yaml)
      .dir(anna.dir)
      .file(anna.apiHash, `${HASH}\n`)
      .file(anna.database, "");
    const library = new FakeLibrary();
    library.user = { id: 42, username: "anna" };
    library.files = fs;
    const spans: SpanRecord[] = [];
    const tracer = new Tracer({ enabled: true, sink: (span) => spans.push(span) });
    const { envoy, links } = make(fs, { library, tracer });
    await envoy.sync();
    expect(envoy.status().accounts.find((each) => each.name === "anna")?.state).toBe("logged-in");
    expect(await qrLogin(envoy, "m1")).toEqual({
      kind: "done",
      userId: 42,
      account: "anna",
      merged: true,
    });
    // The duplicate's session was logged out, its folder dropped; the account kept its own.
    const duplicate = library.clients.find((client) => client.options.database === files.database);
    expect(duplicate?.loggedOut).toBe(true);
    expect(fs.entries.has(files.dir)).toBe(false);
    expect(fs.entries.has(anna.database)).toBe(true);
    expect(fs.entries.get(paths.file)?.text).toBe(
      "# my accounts\naccounts:\n  anna:\n    api-id: 1234567\n    bots: [other_bot, my_bot]\n",
    );
    expect(envoy.status().accounts).toMatchObject([
      { name: "anna", bots: ["other_bot", "my_bot"], state: "logged-in" },
    ]);
    expect(links.told).toEqual([{ from: "personal", to: "anna", merged: true, bot: "my_bot" }]);
    expect(links.sets.at(-1)).toEqual({
      account: "anna",
      bots: ["other_bot", "my_bot"],
      userId: 42,
    });
    const audit = (fs.entries.get(anna.audit)?.text ?? "")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(audit.at(-1)).toMatchObject({
      action: "merge",
      from: "personal",
      to: "anna",
      outcome: "done",
    });
    expect(spans.find((each) => each.name === "account merge")?.attributes).toMatchObject({
      "teleclaude.envoy.account": "personal",
      "teleclaude.envoy.account.to": "anna",
    });
  });

  it("tells a bot's login its end on the new name's link", async () => {
    const fs = provisional();
    const library = new FakeLibrary();
    library.user = { id: 42, username: "anna_k" };
    library.files = fs;
    const { envoy, links } = make(fs, { library });
    await envoy.sync();
    envoy.linkEvent("personal", "my_bot", {
      type: "envoy-login",
      account: "personal",
      login: "b9",
      method: "qr",
    });
    await nextStep(links, 2);
    expect(await nextStep(links, 3)).toMatchObject({ kind: "ask", ask: "password" });
    envoy.linkEvent("personal", "my_bot", {
      type: "envoy-login-answer",
      login: "b9",
      answer: PASSWORD,
    });
    expect(await nextStep(links, 4)).toEqual({ kind: "done", userId: 42, account: "anna_k" });
    expect(links.requests.at(-1)).toMatchObject({
      account: "anna_k",
      bot: "my_bot",
      body: { type: "account-login", sessionId: "envoy:anna_k", account: "anna_k" },
    });
  });

  it("removes an account never logged in, and refuses a logged-in one", async () => {
    const fs = provisional(`${NAMED}  other:\n    api-id: 5\n    bots: [other_bot]\n`);
    const { envoy, links } = make(fs);
    await envoy.sync();
    const reply = await ask(envoy, { type: "account-remove", account: "personal", bot: "my_bot" });
    expect(reply).toMatchObject({ ok: true, type: "account-removed", account: "personal" });
    expect(links.removedAccounts).toEqual(["personal"]);
    expect(fs.entries.has(files.dir)).toBe(false);
    expect(fs.entries.has(files.apiHash)).toBe(false);
    expect(fs.entries.get(paths.file)?.text).toBe(
      "# my accounts\naccounts:\n  other:\n    api-id: 5\n    bots: [other_bot]\n",
    );
    expect(envoy.status().accounts.map((each) => each.name)).toEqual(["other"]);

    const live = make(setUp());
    await live.envoy.sync();
    expect(
      await ask(live.envoy, { type: "account-remove", account: "personal", bot: "my_bot" }),
    ).toMatchObject({ ok: false, error: "account personal is logged in: log it out first" });
  });
});
