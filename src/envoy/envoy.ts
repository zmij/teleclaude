/**
 * The envoy (docs/design/user-login.md): one process per OS user, beside the switchboards, that
 * holds the user's Telegram accounts (a user login over MTProto each) and links each to the
 * switchboards of the bots it serves. It listens on a socket in the user's runtime folder (mode
 * 600, in a folder only the user can enter), for `teleclaude envoy` and the runner.
 *
 * It reads `envoy.yaml` when it starts and at each `status` and login (a hand edit counts then),
 * and checks each account's folder and files before it uses them: owned by the user, no link, not
 * open to others; an account that fails is `unavailable` and its problem said in the status.
 *
 * The auth key stays in the account's database, read by the library alone; the api_hash goes from
 * its file to the library as a {@link Secret}; the phone, a login code and the 2FA password pass
 * through a login as secrets, and none of them goes into a reply, a log line, a span or the
 * audit log.
 *
 * The files and Telegram sit behind {@link EnvoyFiles} and {@link TelegramLibrary}, so the logic
 * is tested with fakes.
 */
import { createServer, type Server, type Socket } from "node:net";
import path from "node:path";
import { Secret } from "../shared/config.js";
import {
  type AccountFiles,
  type AccountInfo,
  type AccountState,
  type AccountStateName,
  API_HASH,
  accountFiles,
  accountNameOf,
  addAccountToEnvoyFile,
  type EnvoyAccount,
  EnvoyError,
  type EnvoyFile,
  type EnvoyLinkEvent,
  type EnvoyPaths,
  type EnvoyReply,
  type EnvoyRequest,
  envoyLine,
  envoyLinkKey,
  formatRenames,
  type HistoryLookup,
  type HistoryStep,
  type LinkInfo,
  type LoginMethod,
  type LoginStep,
  mergeAccountInEnvoyFile,
  type PeerActionResult,
  parseEnvoyFile,
  parseEnvoyLinkEvent,
  parseEnvoyRequest,
  parseRenames,
  type RenameRecord,
  removeAccountFromEnvoyFile,
  renameAccountInEnvoyFile,
  renamesFile,
  unknownEnvoyRequestOf,
} from "../shared/envoy.js";
import { NdjsonDecoder } from "../shared/ndjson.js";
import {
  parseTraceContext,
  type Span,
  type SpanContext,
  type TraceContext,
  type Tracer,
} from "../shared/telemetry/traces.js";
import { type AuditBy, type AuditEntry, auditLine } from "./audit.js";
import { type BackfillLookup, type ChatFailure, failedList, runBackfill } from "./backfill.js";
import { HistoryCache } from "./cache.js";
import type { Links, PendingRename } from "./links.js";
import { type LoginChannel, Logins } from "./logins.js";
import { runPeerAction } from "./peer-action.js";
import {
  type CallTracer,
  type LoginPrompts,
  type TelegramClient,
  type TelegramLibrary,
  telegramCode,
} from "./telegram.js";

/** What the envoy needs to know of a path, without following a symbolic link. */
export interface PathFacts {
  kind: "file" | "dir" | "link" | "other";
  /** The permission bits. */
  mode: number;
  uid: number;
}

export interface EnvoyFiles {
  /** A file's text; undefined when there is no such file. */
  read(file: string): Promise<string | undefined>;
  /** A path's facts; undefined when nothing is there. */
  facts(file: string): Promise<PathFacts | undefined>;
  /** Replaces a file's text (mode 600). */
  write(file: string, text: string): Promise<void>;
  /** Appends to a file, made mode 600 when new. */
  append(file: string, text: string): Promise<void>;
  /** Removes a file; nothing when it isn't there. */
  remove(file: string): Promise<void>;
  /** Makes a folder and its parents, mode 700 (one already there is left as it is). */
  mkdir(dir: string): Promise<void>;
  /** Renames a folder; rejects when something is at `to` already. */
  rename(from: string, to: string): Promise<void>;
  /** Removes a folder and what is in it; nothing when it isn't there. */
  removeTree(dir: string): Promise<void>;
}

/** The account's links to switchboards, as the envoy drives them ({@link Links}). */
export type EnvoyLinks = Pick<
  Links,
  | "set"
  | "state"
  | "info"
  | "retry"
  | "close"
  | "request"
  | "settled"
  | "renaming"
  | "renamed"
  | "removed"
>;

export interface EnvoyDeps {
  paths: EnvoyPaths;
  files: EnvoyFiles;
  /** The user it runs as: every file must be theirs. */
  uid: number;
  /** The plugin version it runs from. */
  version: string;
  log(line: string): void;
  /** The MTProto library, loaded; rejects with what to do when it can't be. */
  library(): Promise<TelegramLibrary>;
  /** Its links to switchboards; none: it links nowhere (tests of the accounts alone). */
  links?: EnvoyLinks;
  /**
   * Its tracer (docs/observability.md#traces): a server span per request, the child of the
   * caller's span when the request carries one; a span per login, per account start, per MTProto
   * call. None: no spans.
   */
  tracer?: Tracer;
  /** Now, ms since the epoch. */
  now?: () => number;
  /** Waits (a flood wait); rejects when the signal aborts. Default: a timer. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

/** Waits `ms`, or rejects as soon as the signal aborts. */
function sleepFor(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error("aborted"));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, ms);
    const stop = (): void => {
      clearTimeout(timer);
      reject(new Error("aborted"));
    };
    signal.addEventListener("abort", stop, { once: true });
  });
}

/** Telegram's answers that end a login made elsewhere, or the account itself. */
const STATE_OF_CODE: Readonly<Record<string, AccountStateName>> = {
  AUTH_KEY_UNREGISTERED: "revoked",
  SESSION_REVOKED: "revoked",
  SESSION_EXPIRED: "revoked",
  AUTH_KEY_INVALID: "revoked",
  USER_DEACTIVATED: "deactivated",
  USER_DEACTIVATED_BAN: "deactivated",
  FROZEN_METHOD_INVALID: "frozen",
  FROZEN_PARTICIPANT_MISSING: "frozen",
};

interface Account {
  config: EnvoyAccount;
  state: AccountState;
  problem?: string;
  userId?: number;
  /** Its user's username, when it has one. */
  username?: string;
  client?: TelegramClient;
  cache?: HistoryCache;
  /** An account start, login or logout under way: the next waits for it. */
  busy: Promise<unknown>;
}

export class Envoy {
  readonly #deps: EnvoyDeps;
  readonly #accounts = new Map<string, Account>();
  readonly #logins = new Logins();
  /** The logins started from a bot, by id: their account and bot (answers come only from there). */
  readonly #botLogins = new Map<string, { account: string; bot: string }>();
  /** The backfills under way, by run: their account and bot, and how to stop them. */
  readonly #backfills = new Map<
    string,
    { account: string; bot: string; abort: AbortController; done: Promise<void> }
  >();
  #warnings: string[] = [];
  #library: string | undefined;
  #sync: Promise<void> = Promise.resolve();
  /** The rename journal's edits, one at a time. */
  #journal: Promise<unknown> = Promise.resolve();
  /** The accounts whose links were handed pending renames. */
  #renaming = new Set<string>();
  #stopped = false;

  constructor(deps: EnvoyDeps) {
    this.#deps = deps;
  }

  get #now(): number {
    return (this.#deps.now ?? Date.now)();
  }

  /**
   * Reads `envoy.yaml` again and brings the accounts in line: new ones start, removed ones stop,
   * changed ones start again; the links follow their `bots:`. One at a time.
   */
  sync(): Promise<void> {
    const next = this.#sync.then(() => this.#syncNow());
    this.#sync = next.catch(() => undefined);
    return next;
  }

  async #syncNow(): Promise<void> {
    if (this.#stopped) {
      return;
    }
    // A rename or merge an envoy stopped in the middle of: its files' steps are finished first.
    try {
      await this.#journalEdit(async (records) => {
        for (const record of records) {
          await this.#finishFiles(record);
        }
        return records;
      });
    } catch (error) {
      this.#deps.log(`finishing a rename: ${(error as Error).message}`);
    }
    let file: EnvoyFile;
    try {
      file = await this.#readFile();
    } catch (error) {
      this.#warnings = [(error as Error).message];
      return;
    }
    this.#warnings = file.warnings;
    for (const [name, account] of this.#accounts) {
      if (!file.accounts.has(name)) {
        this.#accounts.delete(name);
        this.#deps.links?.set(name, [], undefined, { state: "logged-out" });
        await account.busy;
        await account.client?.close().catch(() => undefined);
        this.#deps.log(`account ${name}: no longer in ${this.#deps.paths.file}; stopped`);
      }
    }
    for (const config of file.accounts.values()) {
      const held = this.#accounts.get(config.name);
      if (held !== undefined && held.config.apiId === config.apiId) {
        held.config = config;
        this.#deps.links?.set(config.name, config.bots, linkedUser(held), held.state);
        if (held.state.state === "unavailable" && held.problem !== undefined) {
          // A fixed folder counts at the next sync.
          await this.#run(held, () => this.#start(held));
        }
        continue;
      }
      if (held !== undefined) {
        await held.busy;
        await held.client?.close().catch(() => undefined);
      }
      const account: Account = {
        config,
        state: { state: "logged-out" },
        busy: Promise.resolve(),
      };
      this.#accounts.set(config.name, account);
      await this.#run(account, () => this.#start(account));
    }
  }

  /**
   * The owner's setup from a bot's `/envoy` (docs/envoy.md#setting-it-up): the account written
   * into `envoy.yaml` (made when there is none, mode 600; its comments and other accounts kept),
   * with this bot among its `bots`, then the accounts synced and the link to the bot waited for.
   * In turn with the syncs, so a hand edit and this don't cross. The account's folder is made
   * (mode 700) for its audit log, which records the addition.
   */
  async addAccount(
    account: string,
    bot: string,
    apiId: number | undefined,
  ): Promise<{ created: boolean; link: LinkInfo }> {
    if (this.#stopped) {
      throw new EnvoyError("the envoy is stopping");
    }
    const edit = this.#sync.then(async () => {
      const { file } = this.#deps.paths;
      const facts = await this.#deps.files.facts(file);
      if (facts !== undefined) {
        const loose = this.#loose(facts, "file", 0o022);
        if (loose !== undefined) {
          throw new EnvoyError(`${file} ${loose} (chmod 600 ${file})`);
        }
      }
      const text = facts === undefined ? "" : ((await this.#deps.files.read(file)) ?? "");
      const edited = addAccountToEnvoyFile(text, file, {
        account,
        bot,
        ...(apiId !== undefined && { apiId }),
      });
      if (edited.changed) {
        await this.#deps.files.mkdir(path.dirname(file));
        await this.#deps.files.write(file, edited.text);
        this.#deps.log(
          `account ${account}: ${edited.created ? "added" : `${bot} added to its bots`} from ${bot}'s /envoy`,
        );
      }
      return edited;
    });
    this.#sync = edit.then(
      () => undefined,
      () => undefined,
    );
    const { created, changed } = await edit;
    await this.sync();
    if (changed) {
      const files = accountFiles(this.#deps.paths, account);
      await this.#deps.files.mkdir(files.dir).catch(() => undefined);
      await this.#audit(account, {
        action: created ? "add" : "add-bot",
        by: { kind: "bot", bot },
        outcome: "done",
      });
    }
    const link = (await this.#deps.links?.settled(account, bot)) ?? {
      bot,
      state: "waiting" as const,
      reason: "the envoy links nowhere",
    };
    return { created, link };
  }

  /** Runs one account's work after the work before it. */
  #run<T>(account: Account, work: () => Promise<T>): Promise<T> {
    const next = account.busy.then(work);
    account.busy = next.catch(() => undefined);
    return next;
  }

  /** `envoy.yaml`, after checking that only its user can change it; none: no accounts. */
  async #readFile(): Promise<EnvoyFile> {
    const { file } = this.#deps.paths;
    const facts = await this.#deps.files.facts(file);
    if (facts === undefined) {
      return { accounts: new Map(), warnings: [] };
    }
    const loose = this.#loose(facts, "file", 0o022);
    if (loose !== undefined) {
      throw new EnvoyError(`${file} ${loose} (chmod 600 ${file})`);
    }
    const text = (await this.#deps.files.read(file)) ?? "";
    return parseEnvoyFile(text, file);
  }

  /**
   * Starts an account: its folder checked, and, when it has a database (it was logged in), its
   * client opened and asked who it is, in a span of its own.
   */
  async #start(account: Account): Promise<void> {
    const name = account.config.name;
    await this.#stopBackfills(name);
    await account.client?.close().catch(() => undefined);
    delete account.client;
    delete account.cache;
    delete account.userId;
    delete account.username;
    delete account.problem;
    const files = accountFiles(this.#deps.paths, name);
    // Never logged in (no database): its folder may not be there yet; the login makes it.
    const loggedIn = (await this.#deps.files.facts(files.database)) !== undefined;
    const problem = await this.#problem(files, { apiHash: loggedIn });
    if (problem !== undefined) {
      account.problem = problem;
      this.#setState(account, { state: "unavailable" });
      this.#deps.log(`account ${name}: ${problem}`);
      return;
    }
    if (!loggedIn) {
      this.#setState(account, { state: "logged-out" });
      return;
    }
    const tracer = this.#deps.tracer;
    const span = tracer?.start("account start", {
      kind: "internal",
      parent: null,
      attributes: { "teleclaude.envoy.account": name },
    });
    const work = async (): Promise<void> => {
      let client: TelegramClient | undefined;
      try {
        client = await this.#open(account, files);
        const me = await client.me();
        account.client = client;
        account.userId = me.id;
        if (me.username === undefined) {
          delete account.username;
        } else {
          account.username = me.username;
        }
        account.cache = new HistoryCache(await client.database());
        this.#setState(account, { state: "logged-in" });
      } catch (error) {
        await client?.close().catch(() => undefined);
        this.#failed(account, error);
      }
      span?.setAttribute("teleclaude.envoy.state", account.state.state);
    };
    try {
      await (span === undefined || tracer === undefined ? work() : tracer.run(span, work));
    } finally {
      span?.end();
    }
  }

  /** An account whose client failed: its state from Telegram's answer, or unavailable. */
  #failed(account: Account, error: unknown): void {
    const code = telegramCode(error);
    const name = account.config.name;
    if (code !== undefined) {
      const state = STATE_OF_CODE[code];
      if (state !== undefined) {
        this.#setState(account, { state });
        this.#deps.log(`account ${name}: Telegram answered ${code}: ${state}`);
        if (state === "revoked") {
          void this.#audit(name, { action: "revoked", by: { kind: "envoy" }, outcome: code });
        }
        return;
      }
      const wait = /^(?:FLOOD_WAIT|FLOOD_PREMIUM_WAIT)_(\d+)$/.exec(code);
      if (wait !== null) {
        this.#setState(account, {
          state: "flood-wait",
          until: this.#now + Number(wait[1]) * 1000,
        });
        this.#deps.log(`account ${name}: Telegram asks to wait ${wait[1]} s`);
        return;
      }
      account.problem = `Telegram answered ${code}`;
    } else {
      // Errors here are about files, the library or the network, never a secret's text.
      account.problem = (error as Error).message;
    }
    this.#setState(account, { state: "unavailable" });
    this.#deps.log(`account ${name}: ${account.problem}`);
  }

  async #open(account: Account, files: AccountFiles): Promise<TelegramClient> {
    let library: TelegramLibrary;
    try {
      library = await this.#deps.library();
      this.#library = undefined;
    } catch (error) {
      this.#library = (error as Error).message;
      throw error;
    }
    const hash = (await this.#deps.files.read(files.apiHash))?.trim() ?? "";
    if (!API_HASH.test(hash)) {
      throw new EnvoyError(`${files.apiHash} holds no api_hash (32 hex digits)`);
    }
    return library.open({
      apiId: account.config.apiId,
      apiHash: new Secret(hash),
      database: files.database,
      calls: this.#calls(account.config.name),
      log: this.#deps.log,
    });
  }

  /** The span of each MTProto call of an account (`mtproto <method>`). */
  #calls(account: string): CallTracer {
    return (method) => {
      const tracer = this.#deps.tracer;
      const span = tracer?.start(`mtproto ${method}`, {
        kind: "client",
        attributes: {
          "rpc.system": "telegram",
          "rpc.method": method,
          "teleclaude.envoy.account": account,
        },
      });
      let waited = 0;
      return {
        floodWait: (seconds) => {
          waited += seconds;
          span?.setAttribute("teleclaude.telegram.flood_wait_s", waited);
        },
        end: (outcome) => {
          span?.setAttribute("teleclaude.outcome", outcome);
          if (outcome !== "ok") {
            span?.setAttribute("error.type", outcome);
            span?.fail(outcome);
          }
          span?.end();
        },
      };
    };
  }

  #setState(account: Account, state: AccountState): void {
    const before = account.state;
    account.state = state;
    const name = account.config.name;
    // Linked whatever its state: logged out, the owner logs in from the bot through the link.
    this.#deps.links?.set(name, account.config.bots, linkedUser(account), state);
    if (before.state !== state.state || before.until !== state.until) {
      this.#deps.links?.state(name, state);
    }
  }

  /**
   * Why an account's folder and files can't be used, or undefined: the envoy's folder not
   * changeable by others, the account's folder and each of its files the user's own, no link,
   * closed to others. `apiHash`: a missing api_hash counts (it doesn't before a login).
   */
  async #problem(files: AccountFiles, need: { apiHash: boolean }): Promise<string | undefined> {
    const { paths } = this.#deps;
    const base = await this.#deps.files.facts(paths.dir);
    if (base === undefined) {
      return need.apiHash ? `there is no ${paths.dir}` : undefined;
    }
    const baseLoose = this.#loose(base, "dir", 0o022);
    if (baseLoose !== undefined) {
      return `${paths.dir} ${baseLoose} (chmod 700 ${paths.dir})`;
    }
    const dir = await this.#deps.files.facts(files.dir);
    if (dir === undefined) {
      return need.apiHash ? `there is no ${files.dir}` : undefined;
    }
    const dirLoose = this.#loose(dir, "dir", 0o077);
    if (dirLoose !== undefined) {
      return `${files.dir} ${dirLoose} (chmod 700 ${files.dir})`;
    }
    for (const file of [
      files.apiHash,
      files.database,
      `${files.database}-wal`,
      `${files.database}-shm`,
      files.audit,
    ]) {
      const facts = await this.#deps.files.facts(file);
      if (facts === undefined) {
        if (file === files.apiHash && need.apiHash) {
          return `there is no ${file} (teleclaude envoy login asks for it)`;
        }
        continue;
      }
      const loose = this.#loose(facts, "file", 0o077);
      if (loose !== undefined) {
        return `${file} ${loose} (chmod 600 ${file})`;
      }
    }
    return undefined;
  }

  /** What is wrong with a path's kind, owner or mode (`forbidden`: the bits others may not have). */
  #loose(facts: PathFacts, kind: "file" | "dir", forbidden: number): string | undefined {
    if (facts.kind !== kind) {
      return kind === "file" ? "is not a plain file" : "is not a folder";
    }
    if (facts.uid !== this.#deps.uid) {
      return "belongs to another user";
    }
    if ((facts.mode & forbidden) !== 0) {
      return forbidden === 0o077 ? "is open to other users" : "can be changed by other users";
    }
    return undefined;
  }

  async #audit(
    account: string,
    entry: Omit<AuditEntry, "at" | "account"> & { by: AuditBy },
  ): Promise<void> {
    const file = accountFiles(this.#deps.paths, account).audit;
    try {
      await this.#deps.files.append(
        file,
        auditLine({ at: new Date(this.#now).toISOString(), account, ...entry }),
      );
    } catch (error) {
      this.#deps.log(
        `account ${account}: writing the audit log failed: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}`,
      );
    }
  }

  /** The accounts, their states and links; never a secret. */
  status(): Extract<EnvoyReply, { type: "status" }> {
    const accounts: AccountInfo[] = [...this.#accounts.values()].map((account) => ({
      name: account.config.name,
      apiId: account.config.apiId,
      bots: account.config.bots,
      state: account.state.state,
      ...(account.state.until !== undefined && { until: account.state.until }),
      ...(account.userId !== undefined && { userId: account.userId }),
      ...(account.username !== undefined && { username: account.username }),
      ...(account.problem !== undefined && { problem: account.problem }),
      links: this.#deps.links?.info(account.config.name) ?? [],
    }));
    return {
      id: 0,
      ok: true,
      type: "status",
      version: this.#deps.version,
      ...(this.#library !== undefined && { library: this.#library }),
      accounts,
      warnings: this.#warnings,
    };
  }

  /**
   * A login's flow: the account's folder made (mode 700) and checked, its api_hash asked for when
   * it has none, then the library's flow. It ends in a `done` step (the account started, its
   * links made) or a `failed` one (the database it made removed). Each in a span, `login <method>`.
   * `by`: who started it, on the host or from a bot's dialogue.
   */
  async #login(
    account: Account,
    method: LoginMethod,
    channel: LoginChannel,
    parent: Span | SpanContext | undefined,
    by: AuditBy,
  ): Promise<LoginStep> {
    const name = account.config.name;
    const tracer = this.#deps.tracer;
    const span = tracer?.start(`login ${method}`, {
      kind: "internal",
      ...(parent !== undefined && { parent }),
      attributes: {
        "teleclaude.envoy.account": name,
        "teleclaude.envoy.login.method": method,
        "teleclaude.envoy.by": by.kind,
        ...(by.kind === "bot" && { "teleclaude.bot": by.bot }),
      },
    });
    const flow = async (): Promise<LoginStep> => {
      const files = accountFiles(this.#deps.paths, name);
      await this.#deps.files.mkdir(files.dir);
      const problem = await this.#problem(files, { apiHash: false });
      if (problem !== undefined) {
        throw new EnvoyError(problem);
      }
      if ((await this.#deps.files.facts(files.apiHash)) === undefined) {
        let retry = false;
        for (;;) {
          const hash = (await channel.ask("api-hash", undefined, retry)).reveal().trim();
          if (API_HASH.test(hash)) {
            await this.#deps.files.write(files.apiHash, `${hash}\n`);
            break;
          }
          retry = true;
        }
      }
      // A database left by an ended login holds a key Telegram no longer takes.
      await this.#removeDatabase(files);
      const client = await this.#open(account, files);
      const prompts: LoginPrompts = {
        qr: (url, expires) => channel.qr(url, expires),
        ask: (ask, hint, retry) => channel.ask(ask, hint, retry),
        signal: channel.signal,
      };
      try {
        const user =
          method === "qr" ? await client.loginQr(prompts) : await client.loginPhone(prompts);
        account.client = client;
        account.userId = user.id;
        if (user.username === undefined) {
          delete account.username;
        } else {
          account.username = user.username;
        }
        delete account.problem;
        account.cache = new HistoryCache(await client.database());
      } catch (error) {
        await client.close().catch(() => undefined);
        await this.#removeDatabase(files).catch(() => undefined);
        throw error;
      }
      this.#setState(account, { state: "logged-in" });
      return { kind: "done", userId: account.userId };
    };
    let outcome = "done";
    try {
      const step = await (span === undefined || tracer === undefined
        ? flow()
        : tracer.run(span, flow));
      this.#deps.log(`account ${name}: logged in (${method})`);
      return step;
    } catch (error) {
      outcome = channel.signal.aborted
        ? "cancelled"
        : (telegramCode(error) ?? (error as Error).name ?? "failed");
      this.#deps.log(`account ${name}: the login (${method}) ended: ${outcome}`);
      span?.setAttribute("error.type", outcome);
      span?.fail(outcome);
      const code = telegramCode(error);
      return {
        kind: "failed",
        error: channel.signal.aborted
          ? "the login was cancelled"
          : code !== undefined
            ? `Telegram answered ${code}`
            : (error as Error).message,
      };
    } finally {
      span?.setAttribute("teleclaude.outcome", outcome);
      span?.end();
      await this.#audit(name, { action: "login", method, by, outcome });
    }
  }

  async #removeDatabase(files: AccountFiles): Promise<void> {
    for (const file of [files.database, `${files.database}-wal`, `${files.database}-shm`]) {
      await this.#deps.files.remove(file);
    }
  }

  /** Logs an account out: `auth.logOut` (when it is logged in), its database removed. */
  async #logout(account: Account, by: AuditBy): Promise<void> {
    const name = account.config.name;
    const files = accountFiles(this.#deps.paths, name);
    let outcome = "done";
    // Its backfills end before the database they read goes.
    await this.#stopBackfills(name);
    let client = account.client;
    try {
      if (client === undefined && (await this.#deps.files.facts(files.database)) !== undefined) {
        // Not running (revoked, unavailable): still told to Telegram, if it takes it.
        client = await this.#open(account, files).catch(() => undefined);
      }
      if (client !== undefined) {
        try {
          await client.logOut();
        } catch (error) {
          // Ended elsewhere already: Telegram's answer is the outcome, the folder goes anyway.
          outcome = telegramCode(error) ?? "failed";
        }
        await client.close().catch(() => undefined);
      }
      delete account.client;
      delete account.cache;
      delete account.userId;
      await this.#removeDatabase(files);
      this.#setState(account, { state: "logged-out" });
      this.#deps.log(`account ${name}: logged out (${outcome})`);
    } finally {
      await this.#audit(name, { action: "logout", by, outcome });
    }
  }

  /** A connection waiting for a login closed: nobody waits for it, so it ends. */
  abandon(login: string): void {
    this.#logins.cancel(login);
  }

  /**
   * An event a bot's switchboard pushed on an account's link (docs/design/user-login.md#logging-in):
   * the owner's login from the bot's dialogue, an answer to its question (a secret: it goes to the
   * login, nowhere else), its cancel, or a logout. Anything else is logged and dropped; an event
   * naming another account than its link's, or a login another link started, is refused.
   */
  linkEvent(account: string, bot: string, value: unknown, trace?: TraceContext): void {
    const event = parseEnvoyLinkEvent(value);
    if (event === undefined) {
      const type = (value as { type?: unknown } | null)?.type;
      this.#deps.log(
        `account ${account}: ${bot}'s switchboard sent an event the envoy doesn't take (${typeof type === "string" ? type.slice(0, 40) : "?"})`,
      );
      return;
    }
    const parent =
      trace === undefined ? undefined : parseTraceContext(trace.traceparent, trace.tracestate);
    switch (event.type) {
      case "envoy-login":
        if (event.account === account) {
          void this.#botLogin(account, bot, event.login, event.method, parent);
        }
        return;
      case "envoy-login-answer": {
        const held = this.#botLogins.get(event.login);
        if (held?.account !== account || held.bot !== bot) {
          return;
        }
        try {
          this.#logins.answer(event.login, event.answer);
        } catch (error) {
          this.#deps.log(`account ${account}: an answer from ${bot}: ${(error as Error).message}`);
        }
        return;
      }
      case "envoy-login-cancel": {
        const held = this.#botLogins.get(event.login);
        if (held?.account === account && held.bot === bot) {
          this.#logins.cancel(event.login);
        }
        return;
      }
      case "envoy-logout": {
        const held = this.#accounts.get(account);
        if (event.account !== account || held === undefined) {
          return;
        }
        const tracer = this.#deps.tracer;
        const logout = () => this.#run(held, () => this.#logout(held, { kind: "bot", bot }));
        // In a server span, the child of the dialogue's (its event carries the context).
        void (
          tracer === undefined || !tracer.enabled
            ? logout()
            : tracer.withSpan(
                "logout",
                {
                  kind: "server",
                  parent: parent ?? null,
                  attributes: {
                    "teleclaude.envoy.request": "envoy-logout",
                    "teleclaude.envoy.account": account,
                    "teleclaude.envoy.by": "bot",
                    "teleclaude.bot": bot,
                  },
                },
                logout,
              )
        ).catch((error: unknown) => {
          this.#deps.log(
            `account ${account}: the logout from ${bot} failed: ${(error as Error).message}`,
          );
        });
        return;
      }
      case "envoy-history":
        if (event.account === account) {
          this.#backfill(account, bot, event.run, event.chats, event.since, parent, event.lookups);
        }
        return;
      case "envoy-history-cancel": {
        const held = this.#backfills.get(event.run);
        if (held?.account === account && held.bot === bot) {
          held.abort.abort();
        }
        return;
      }
      case "envoy-media":
        if (event.account === account) {
          void this.#downloadMedia(account, bot, event, parent);
        }
        return;
      case "envoy-peer-action":
        if (event.account === account) {
          void this.#peerAction(account, bot, event, parent);
        }
        return;
    }
  }

  /**
   * A spam flag's block and report, on the owner's press (docs/design/spam-filter.md#the-request):
   * on a logged-in account whose bots include this one, the steps carried out in order and told
   * back with `account-peer-action`. Each call is audited, by the bot and the owner's press; it
   * runs in a server span, the child of the switchboard's, and each MTProto call's span is its
   * child. Never a message's text, only ids.
   */
  async #peerAction(
    name: string,
    bot: string,
    event: Extract<EnvoyLinkEvent, { type: "envoy-peer-action" }>,
    parent: SpanContext | undefined,
  ): Promise<void> {
    const by: AuditBy = { kind: "bot", bot, press: event.by.press, userId: event.by.userId };
    const tell = (results: PeerActionResult[], error?: string): Promise<void> =>
      this.#tellBot(name, bot, {
        type: "account-peer-action",
        request: event.request,
        results,
        ...(error !== undefined && { error }),
      }).catch((failure: unknown) =>
        this.#deps.log(
          `account ${name}: a block and report's outcome couldn't be told to ${bot}: ${(failure as Error).message}`,
        ),
      );
    const refuse = async (error: string): Promise<void> => {
      await this.#audit(name, {
        action: "peer-action",
        chatId: event.chatId,
        by,
        outcome: "refused",
      });
      this.#deps.log(`account ${name}: a block and report from ${bot} refused: ${error}`);
      await tell([], error);
    };
    const account = this.#accounts.get(name);
    if (this.#stopped || account === undefined || !account.config.bots.includes(bot)) {
      await refuse(`there is no account ${name} for ${bot} in ${this.#deps.paths.file}`);
      return;
    }
    const client = account.client;
    if (account.state.state !== "logged-in" || client === undefined) {
      await refuse(`account ${name} isn't logged in (${account.state.state})`);
      return;
    }
    if (event.chatId === account.userId) {
      await refuse("the account's own chat is no one to block or report");
      return;
    }
    const tracer = this.#deps.tracer;
    const span = tracer?.start("peer action", {
      kind: "server",
      parent: parent ?? null,
      attributes: {
        "teleclaude.envoy.request": "envoy-peer-action",
        "teleclaude.envoy.account": name,
        "teleclaude.envoy.by": "bot",
        "teleclaude.bot": bot,
        "teleclaude.envoy.peer_action.actions": event.actions.join(","),
      },
    });
    let waited = 0;
    const sleep = this.#deps.sleep ?? sleepFor;
    const work = () =>
      runPeerAction(
        {
          client,
          audit: (call) =>
            this.#audit(name, {
              action: call.method,
              chatId: call.chatId,
              by,
              outcome: call.outcome,
            }),
          sleep: (ms) => sleep(ms, new AbortController().signal),
          floodWait: (seconds) => {
            waited += seconds;
            span?.setAttribute("teleclaude.telegram.flood_wait_s", waited);
          },
        },
        {
          chatId: event.chatId,
          actions: event.actions,
          ...(event.revoke === true && { revoke: true }),
          ...(event.messageId !== undefined && { messageId: event.messageId }),
          ...(event.username !== undefined && { username: event.username }),
        },
      );
    this.#deps.log(
      `account ${name}: a block and report (${event.actions.join(", ")}) for ${bot}, on the owner's press`,
    );
    let results: PeerActionResult[];
    try {
      const outcome = await (span === undefined || tracer === undefined
        ? work()
        : tracer.run(span, work));
      results = outcome.results;
      if (outcome.fatal !== undefined) {
        // The account's login may be gone (revoked, deactivated): its state says so.
        this.#failed(account, outcome.fatal);
      }
    } catch (error) {
      // Only the storage's lookup can throw past runPeerAction: every action fails with it.
      const code = telegramCode(error) ?? "failed";
      results = event.actions.map((action) => ({
        action,
        outcome: "failed",
        code,
        error: (error as Error).message,
      }));
    }
    const failed = results.some((result) => result.outcome !== "done");
    span?.setAttribute(
      "teleclaude.outcome",
      failed ? (results.find((result) => result.outcome !== "done")?.code ?? "failed") : "done",
    );
    if (failed) {
      span?.setAttribute("error.type", "peer-action-failed");
      span?.fail("peer-action-failed");
    }
    span?.end();
    this.#deps.log(
      `account ${name}: the block and report for ${bot}: ${results.map((result) => `${result.action} ${result.outcome}${result.code === undefined ? "" : ` (${result.code})`}`).join(", ")}`,
    );
    await tell(results);
  }

  /** An account's link to a bot closed: the logins and backfills under way through it end. */
  linkClosed(account: string, bot: string): void {
    for (const [login, held] of this.#botLogins) {
      if (held.account === account && held.bot === bot) {
        this.#logins.cancel(login);
      }
    }
    for (const held of this.#backfills.values()) {
      if (held.account === account && held.bot === bot) {
        held.abort.abort();
      }
    }
  }

  /** Ends an account's backfills, and waits for them to stop. */
  async #stopBackfills(account: string): Promise<void> {
    const running = [...this.#backfills.values()].filter((held) => held.account === account);
    for (const held of running) {
      held.abort.abort();
    }
    await Promise.all(running.map((held) => held.done));
  }

  /** Tells a bot something on an account's link; rejects when it isn't taken. */
  async #tellBot(
    account: string,
    bot: string,
    body:
      | { type: "account-history"; run: string; step: HistoryStep }
      | {
          type: "account-media";
          request: string;
          ok: boolean;
          error?: string;
          mime?: string;
          fileName?: string;
        }
      | {
          type: "account-peer-action";
          request: string;
          results: PeerActionResult[];
          error?: string;
        },
  ): Promise<void> {
    const links = this.#deps.links;
    if (links === undefined) {
      throw new Error("the envoy links nowhere");
    }
    await links.request(account, bot, { ...body, sessionId: envoyLinkKey(account), account });
  }

  /**
   * The owner's backfill from a bot (docs/envoy.md#backfill): one at a time per account, on a
   * logged-in account whose bots include this one. Its steps go back on the link; it runs in a
   * server span, the child of the bot's, and each MTProto call's span is its child. A lazy run's
   * `lookups`: the one lookup by message of a chat whose peer the session doesn't have.
   */
  #backfill(
    name: string,
    bot: string,
    run: string,
    chats: readonly number[],
    since: number | undefined,
    parent: SpanContext | undefined,
    lookups?: readonly HistoryLookup[],
  ): void {
    const refuse = (error: string): void => {
      this.#tellBot(name, bot, {
        type: "account-history",
        run,
        step: { kind: "failed", error },
      }).catch((failure: unknown) =>
        this.#deps.log(
          `account ${name}: a backfill's refusal couldn't be told to ${bot}: ${(failure as Error).message}`,
        ),
      );
    };
    const account = this.#accounts.get(name);
    if (this.#stopped || account === undefined || !account.config.bots.includes(bot)) {
      refuse(`there is no account ${name} for ${bot} in ${this.#deps.paths.file}`);
      return;
    }
    const client = account.client;
    const cache = account.cache;
    if (account.state.state !== "logged-in" || client === undefined || cache === undefined) {
      refuse(`account ${name} isn't logged in (${account.state.state})`);
      return;
    }
    const other = [...this.#backfills.values()].find((held) => held.account === name);
    if (other !== undefined || this.#backfills.has(run)) {
      refuse(`a backfill of account ${name} is under way already (from ${other?.bot ?? bot})`);
      return;
    }
    const abort = new AbortController();
    const by: AuditBy = { kind: "bot", bot };
    const tracer = this.#deps.tracer;
    const span = tracer?.start("backfill", {
      kind: "server",
      parent: parent ?? null,
      attributes: {
        "teleclaude.envoy.request": "envoy-history",
        "teleclaude.envoy.account": name,
        "teleclaude.envoy.by": "bot",
        "teleclaude.bot": bot,
        "teleclaude.envoy.backfill.chats": chats.length,
      },
    });
    let waited = 0;
    const failures: ChatFailure[] = [];
    // A lazy run's lookups (the owner's amended ruling of 2027-01-01): one by message per chat
    // the session doesn't know, ever, recorded in the account's database. The owner's runs carry
    // none.
    const lookedUp = { ok: 0, failed: 0 };
    const lookup: BackfillLookup | undefined =
      lookups === undefined || lookups.length === 0
        ? undefined
        : {
            client,
            messages: new Map(lookups.map((each) => [each.chatId, each.messageId])),
            audit: (call) =>
              this.#audit(name, {
                action: "messages.getMessages",
                chatId: call.chatId,
                messageIds: [call.messageId],
                by,
                outcome: call.outcome,
              }),
            lookedUp: (chatId, outcome, reason) => {
              lookedUp[outcome] += 1;
              span?.setAttribute(
                "teleclaude.envoy.backfill.lookups",
                lookedUp.ok + lookedUp.failed,
              );
              span?.setAttribute("teleclaude.envoy.backfill.lookups_failed", lookedUp.failed);
              this.#deps.log(
                `account ${name}: the lazy backfill for ${bot} looked up chat ${chatId} by its message: ${outcome === "ok" ? "found" : `not found (${reason ?? "failed"})`}`,
              );
            },
            lookedUpBefore: (record) => {
              this.#deps.log(
                `account ${name}: the lazy backfill for ${bot} doesn't look chat ${record.chatId} up again: it was, by message ${record.messageId} at ${new Date(record.at).toISOString()} (${record.outcome})`,
              );
            },
          };
    const work = () =>
      runBackfill(
        {
          client,
          cache,
          tell: (step) => this.#tellBot(name, bot, { type: "account-history", run, step }),
          audit: (action) =>
            this.#audit(name, {
              action: "messages.getHistory",
              chatId: action.chatId,
              count: action.count,
              ...(action.range !== undefined && { range: action.range }),
              by,
              outcome: action.outcome,
            }),
          sleep: this.#deps.sleep ?? sleepFor,
          floodWait: (seconds) => {
            waited += seconds;
            span?.setAttribute("teleclaude.telegram.flood_wait_s", waited);
          },
          chatFailed: (failure) => {
            failures.push(failure);
            span?.setAttribute("teleclaude.envoy.backfill.failed", failures.length);
            span?.setAttribute("teleclaude.envoy.backfill.failure_reasons", [
              ...new Set(failures.map((each) => each.reason)),
            ]);
            this.#deps.log(
              `account ${name}: the backfill for ${bot} couldn't read chat ${failure.chatId}: ${failure.reason}`,
            );
          },
          ...(lookup !== undefined && { lookup }),
          signal: abort.signal,
          now: () => this.#now,
        },
        chats,
        since,
      );
    this.#deps.log(`account ${name}: a backfill of ${chats.length} chat(s) for ${bot}`);
    const done = (span === undefined || tracer === undefined ? work() : tracer.run(span, work))
      .then(
        (outcome) => {
          span?.setAttribute("teleclaude.outcome", "done");
          span?.setAttribute("teleclaude.envoy.backfill.cached", outcome.cached);
          span?.setAttribute("teleclaude.envoy.backfill.fetched", outcome.fetched);
          this.#deps.log(
            `account ${name}: the backfill for ${bot} is done (${outcome.fetched} fetched, ${outcome.cached} from the cache, ${outcome.failedChats} chat(s) failed${failedList(outcome.failures)})`,
          );
        },
        (error: unknown) => {
          const code = telegramCode(error);
          const outcome = abort.signal.aborted ? "cancelled" : (code ?? "failed");
          span?.setAttribute("teleclaude.outcome", outcome);
          span?.setAttribute("error.type", outcome);
          span?.fail(outcome);
          this.#deps.log(
            `account ${name}: the backfill for ${bot} ended: ${code ?? (error as Error).message}${failures.length > 0 ? ` (${failures.length} chat(s) failed before it${failedList(failures)})` : ""}`,
          );
          if (code !== undefined && !abort.signal.aborted) {
            // The account's login may be gone (revoked, deactivated): its state says so.
            this.#failed(account, error);
          }
        },
      )
      .finally(() => {
        span?.end();
        this.#backfills.delete(run);
      });
    this.#backfills.set(run, { account: name, bot, abort, done });
  }

  /**
   * Downloads the file of a message a backfill fetched (the cache has it, of a kind
   * {@link ENVOY_MEDIA_KINDS} names: a note to transcribe, or a photo, document and so on for the
   * secretary role) for a bot, into the file the switchboard named; told back with
   * `account-media`, with the file's MIME type and name. Nothing else is downloaded.
   */
  async #downloadMedia(
    name: string,
    bot: string,
    event: Extract<EnvoyLinkEvent, { type: "envoy-media" }>,
    parent: SpanContext | undefined,
  ): Promise<void> {
    const account = this.#accounts.get(name);
    const tracer = this.#deps.tracer;
    const span = tracer?.start("download media", {
      kind: "server",
      parent: parent ?? null,
      attributes: {
        "teleclaude.envoy.request": "envoy-media",
        "teleclaude.envoy.account": name,
        "teleclaude.bot": bot,
      },
    });
    let outcome = "done";
    let error: string | undefined;
    let file: { mime?: string; fileName?: string } = {};
    try {
      if (account === undefined || !account.config.bots.includes(bot)) {
        throw new Error(`there is no account ${name} for ${bot}`);
      }
      const client = account.client;
      if (account.state.state !== "logged-in" || client === undefined) {
        throw new Error(`account ${name} isn't logged in (${account.state.state})`);
      }
      const kind = account.cache?.media(event.chatId, event.messageId);
      if (kind === undefined) {
        throw new Error(
          `message ${event.messageId} in chat ${event.chatId} is no message with a file a backfill fetched`,
        );
      }
      span?.setAttribute("teleclaude.media.kind", kind);
      const work = () => client.downloadMedia(event.chatId, event.messageId, event.file);
      file = await (span === undefined || tracer === undefined ? work() : tracer.run(span, work));
    } catch (failure) {
      outcome = telegramCode(failure) ?? "failed";
      error = telegramCode(failure) ?? (failure as Error).message;
      span?.setAttribute("error.type", outcome);
      span?.fail(outcome);
    }
    span?.setAttribute("teleclaude.outcome", outcome);
    span?.end();
    await this.#audit(name, {
      action: "upload.getFile",
      chatId: event.chatId,
      messageIds: [event.messageId],
      by: { kind: "bot", bot },
      outcome,
    });
    await this.#tellBot(name, bot, {
      type: "account-media",
      request: event.request,
      ok: error === undefined,
      ...(error !== undefined && { error }),
      ...(error === undefined && file.mime !== undefined && { mime: file.mime }),
      ...(error === undefined && file.fileName !== undefined && { fileName: file.fileName }),
    }).catch((failure: unknown) =>
      this.#deps.log(
        `account ${name}: a download's end couldn't be told to ${bot}: ${(failure as Error).message}`,
      ),
    );
  }

  /**
   * A login the owner started from a bot: its steps go back on the link as `account-login`
   * requests, to its end; a step that can't be told (the link went) ends it.
   */
  async #botLogin(
    name: string,
    bot: string,
    login: string,
    method: LoginMethod,
    parent: SpanContext | undefined,
  ): Promise<void> {
    const tell = (step: LoginStep): Promise<unknown> =>
      this.#deps.links?.request(name, bot, {
        type: "account-login",
        sessionId: envoyLinkKey(name),
        account: name,
        login,
        step,
      }) ?? Promise.reject(new Error("the envoy links nowhere"));
    const failed = (error: string): void => {
      void tell({ kind: "failed", error }).catch(() => undefined);
    };
    if (this.#stopped) {
      failed("the envoy is stopping");
      return;
    }
    await this.sync();
    const account = this.#accounts.get(name);
    if (account === undefined || !account.config.bots.includes(bot)) {
      failed(`there is no account ${name} for ${bot} in ${this.#deps.paths.file}`);
      return;
    }
    if (account.state.state === "logged-in") {
      failed(`account ${name} is logged in already`);
      return;
    }
    try {
      this.#logins.start(login, name, (channel) =>
        this.#run(account, () =>
          this.#login(account, method, channel, parent, { kind: "bot", bot }),
        ).then((step) => this.#identify(account, step, { kind: "bot", bot }, parent)),
      );
    } catch (error) {
      failed((error as Error).message);
      return;
    }
    this.#botLogins.set(login, { account: name, bot });
    try {
      for (;;) {
        const step = await this.#logins.next(login);
        try {
          if (step.kind === "done" && step.account !== undefined && step.account !== name) {
            // Renamed, or merged: told on the new name's link, once it is made.
            await this.#deps.links?.settled(step.account, bot);
            await this.#deps.links?.request(step.account, bot, {
              type: "account-login",
              sessionId: envoyLinkKey(step.account),
              account: step.account,
              login,
              step,
            });
            return;
          }
          await tell(step);
        } catch (error) {
          this.#deps.log(
            `account ${name}: a login step couldn't be told to ${bot} (${(error as Error).message}); the login ends`,
          );
          this.#logins.cancel(login);
          return;
        }
        if (step.kind === "done" || step.kind === "failed") {
          return;
        }
      }
    } catch (error) {
      // Cancelled between two steps: the login is gone.
      failed((error as Error).message);
    } finally {
      this.#botLogins.delete(login);
    }
  }

  /**
   * After a login (docs/design/user-login.md#one-account-per-telegram-user): one account per
   * Telegram user, named by its username. A login as a user another logged-in account holds
   * merges into that one; else the account takes its user's username, lowercased, unless it has
   * none or the name is taken. In turn with the syncs, then the account's own work; a failure
   * leaves the login as it was (logged).
   */
  #identify(
    account: Account,
    step: LoginStep,
    by: AuditBy,
    parent: Span | SpanContext | undefined,
  ): Promise<LoginStep> {
    if (step.kind !== "done") {
      return Promise.resolve(step);
    }
    const next = this.#sync.then(() =>
      this.#run(account, () => this.#identifyNow(account, step, by, parent)),
    );
    this.#sync = next.then(
      () => undefined,
      () => undefined,
    );
    return next.catch((error: unknown) => {
      this.#deps.log(
        `account ${account.config.name}: after the login: ${(error as Error).message}`,
      );
      return step;
    });
  }

  async #identifyNow(
    account: Account,
    step: Extract<LoginStep, { kind: "done" }>,
    by: AuditBy,
    parent: Span | SpanContext | undefined,
  ): Promise<LoginStep> {
    const name = account.config.name;
    if (
      this.#stopped ||
      this.#accounts.get(name) !== account ||
      account.state.state !== "logged-in" ||
      account.userId !== step.userId
    ) {
      return step;
    }
    const other = [...this.#accounts.values()].find(
      (each) =>
        each !== account &&
        each.userId === step.userId &&
        (each.state.state === "logged-in" || each.state.state === "flood-wait"),
    );
    if (other !== undefined) {
      const into = other.config.name;
      await this.#traced("account merge", name, into, by, parent, () =>
        this.#merge(account, other, by),
      );
      return { ...step, account: into, merged: true };
    }
    const to = accountNameOf(account.username);
    if (to === undefined) {
      this.#deps.log(`account ${name}: its Telegram user has no username; it keeps its name`);
      return { ...step, kept: "no-username" };
    }
    if (to === name) {
      return step;
    }
    if (await this.#taken(to)) {
      this.#deps.log(`account ${name}: ${to} is taken by another account; it keeps its name`);
      return { ...step, kept: "taken" };
    }
    await this.#traced("account rename", name, to, by, parent, () => this.#rename(account, to, by));
    return { ...step, account: to };
  }

  /** A rename's or a merge's span: the names (never a user id), who asked, how it ended. */
  async #traced(
    spanName: string,
    from: string,
    to: string,
    by: AuditBy,
    parent: Span | SpanContext | undefined,
    work: () => Promise<void>,
  ): Promise<void> {
    const tracer = this.#deps.tracer;
    if (tracer === undefined || !tracer.enabled) {
      await work();
      return;
    }
    await tracer.withSpan(
      spanName,
      {
        kind: "internal",
        ...(parent !== undefined && { parent }),
        attributes: {
          "teleclaude.envoy.account": from,
          "teleclaude.envoy.account.to": to,
          "teleclaude.envoy.by": by.kind,
          ...(by.kind === "bot" && { "teleclaude.bot": by.bot }),
        },
      },
      async (span) => {
        try {
          await work();
          span.setAttribute("teleclaude.outcome", "done");
        } catch (error) {
          span.setAttributes({ "teleclaude.outcome": "failed", "error.type": "failed" });
          span.fail("failed");
          throw error;
        }
      },
    );
  }

  /** Whether an account name is taken: by an account, `envoy.yaml`, or a folder left there. */
  async #taken(name: string): Promise<boolean> {
    if (this.#accounts.has(name)) {
      return true;
    }
    const file = await this.#readFile();
    return (
      file.accounts.has(name) ||
      (await this.#deps.files.facts(accountFiles(this.#deps.paths, name).dir)) !== undefined
    );
  }

  /**
   * Renames a logged-in account: journaled first, then its client stopped, its folder and its key
   * in `envoy.yaml` renamed, the rename audited, the switchboards its links are up to told (on the
   * old links), its client started again under the new name, whose new links tell the bots not
   * told yet before they register. An envoy stopped midway finishes it from the journal.
   */
  async #rename(account: Account, to: string, by: AuditBy): Promise<void> {
    const from = account.config.name;
    const record: RenameRecord = { from, to, merged: false, bots: [...account.config.bots] };
    await this.#journalEdit((records) => [...records.filter((each) => each.from !== from), record]);
    await this.#stopBackfills(from);
    await account.client?.close().catch(() => undefined);
    delete account.client;
    delete account.cache;
    await this.#finishFiles(record);
    await this.#audit(to, { action: "rename", from, to, by, outcome: "done" });
    await this.#deps.links?.renamed(from, to, false);
    this.#deps.links?.set(from, [], undefined, { state: "logged-out" });
    this.#accounts.delete(from);
    account.config = { ...account.config, name: to };
    this.#accounts.set(to, account);
    // The journal's edits for the bots told are in: the new links tell the rest.
    await this.#journalEdit((records) => records);
    await this.#start(account);
    this.#deps.log(`account ${from}: renamed to ${to}, after its Telegram username`);
  }

  /**
   * Merges a fresh login's account into the account its Telegram user has already: journaled
   * first, then the new session logged out, `envoy.yaml` edited (the account gone, its bots added
   * to the other's), its folder removed, the merge audited in the other's log, and the switchboards
   * told; the other account's links then reach its new bots.
   */
  async #merge(account: Account, into: Account, by: AuditBy): Promise<void> {
    const from = account.config.name;
    const to = into.config.name;
    const record: RenameRecord = { from, to, merged: true, bots: [...account.config.bots] };
    await this.#journalEdit((records) => [...records.filter((each) => each.from !== from), record]);
    await this.#stopBackfills(from);
    let outcome = "done";
    try {
      await account.client?.logOut();
    } catch (error) {
      outcome = telegramCode(error) ?? "failed";
    }
    await account.client?.close().catch(() => undefined);
    delete account.client;
    delete account.cache;
    await this.#finishFiles(record);
    await this.#audit(to, { action: "merge", from, to, by, outcome });
    await this.#deps.links?.renamed(from, to, true);
    this.#deps.links?.set(from, [], undefined, { state: "logged-out" });
    this.#accounts.delete(from);
    const merged = (await this.#readFile()).accounts.get(to);
    if (merged !== undefined) {
      into.config = merged;
    }
    await this.#journalEdit((records) => records);
    this.#deps.links?.set(to, into.config.bots, linkedUser(into), into.state);
    this.#deps.log(
      `account ${from}: logged in as the Telegram user of ${to}; merged into it (its session logged out: ${outcome})`,
    );
  }

  /**
   * A rename's or merge's steps on the files, each done only when it isn't yet (so it finishes
   * one an envoy stopped in the middle of): the folder renamed (or a merged account's removed),
   * the key in `envoy.yaml` renamed (or merged).
   */
  async #finishFiles(record: RenameRecord): Promise<void> {
    const from = accountFiles(this.#deps.paths, record.from);
    const to = accountFiles(this.#deps.paths, record.to);
    const fromThere = (await this.#deps.files.facts(from.dir)) !== undefined;
    if (record.merged) {
      await this.#editFile((text, file) =>
        parseEnvoyFile(text, file).accounts.has(record.to)
          ? mergeAccountInEnvoyFile(text, file, record.from, record.to)
          : text,
      );
      if (fromThere) {
        if (
          (await this.#deps.files.facts(from.database)) !== undefined &&
          !this.#accounts.has(record.from)
        ) {
          this.#deps.log(
            `account ${record.from}: its folder goes with a session that may still be logged in: end it in Telegram (Settings, Devices)`,
          );
        }
        await this.#deps.files.removeTree(from.dir);
      }
      return;
    }
    if (fromThere && (await this.#deps.files.facts(to.dir)) === undefined) {
      await this.#deps.files.rename(from.dir, to.dir);
    }
    await this.#editFile((text, file) => {
      const accounts = parseEnvoyFile(text, file).accounts;
      return accounts.has(record.from) && !accounts.has(record.to)
        ? renameAccountInEnvoyFile(text, file, record.from, record.to)
        : text;
    });
  }

  /** `envoy.yaml` edited, after checking that only its user can change it; written when changed. */
  async #editFile(edit: (text: string, file: string) => string): Promise<void> {
    const { file } = this.#deps.paths;
    const facts = await this.#deps.files.facts(file);
    if (facts === undefined) {
      return;
    }
    const loose = this.#loose(facts, "file", 0o022);
    if (loose !== undefined) {
      throw new EnvoyError(`${file} ${loose} (chmod 600 ${file})`);
    }
    const text = (await this.#deps.files.read(file)) ?? "";
    const edited = edit(text, file);
    if (edited !== text) {
      await this.#deps.files.write(file, edited);
    }
  }

  /** Edits the rename journal, one edit at a time; the links get the renames pending. */
  #journalEdit(
    edit: (records: RenameRecord[]) => RenameRecord[] | Promise<RenameRecord[]>,
  ): Promise<RenameRecord[]> {
    const next = this.#journal.then(async () => {
      const file = renamesFile(this.#deps.paths);
      const text = await this.#deps.files.read(file);
      const before = text === undefined ? [] : parseRenames(text);
      const records = await edit(before);
      if (records.length === 0) {
        if (text !== undefined) {
          await this.#deps.files.remove(file);
        }
      } else if (formatRenames(records) !== text) {
        await this.#deps.files.mkdir(this.#deps.paths.dir);
        await this.#deps.files.write(file, formatRenames(records));
      }
      this.#pendingToLinks(records);
      return records;
    });
    this.#journal = next.catch(() => undefined);
    return next;
  }

  /** Each account's renames not told to every bot yet, handed to its links. */
  #pendingToLinks(records: readonly RenameRecord[]): void {
    const links = this.#deps.links;
    if (links === undefined) {
      return;
    }
    const pending = new Map<string, PendingRename[]>();
    for (const record of records) {
      const list = pending.get(record.to) ?? [];
      list.push({ from: record.from, merged: record.merged, bots: record.bots });
      pending.set(record.to, list);
    }
    for (const account of this.#renaming) {
      if (!pending.has(account)) {
        links.renaming(account, []);
      }
    }
    for (const [account, list] of pending) {
      links.renaming(account, list);
    }
    this.#renaming = new Set(pending.keys());
  }

  /** A bot's switchboard took an account's rename: the journal drops that bot from it. */
  renameTold(account: string, from: string, bot: string): void {
    void this.#journalEdit((records) =>
      records
        .map((record) =>
          record.to === account && record.from === from
            ? { ...record, bots: record.bots.filter((each) => each !== bot) }
            : record,
        )
        .filter((record) => record.bots.length > 0),
    ).catch((error: unknown) => this.#deps.log(`the rename journal: ${(error as Error).message}`));
  }

  /**
   * The owner's removal of an account that isn't logged in (a login never finished) from a bot's
   * `/envoy`: the switchboards its links are up to told (each stops naming it), then its folder
   * removed, then its entry in `envoy.yaml` (a crash between leaves an entry without a folder: as
   * one never logged in). Refused while it is logged in or a login of it is under way.
   */
  async removeAccount(name: string, bot: string): Promise<void> {
    if (this.#stopped) {
      throw new EnvoyError("the envoy is stopping");
    }
    const work = this.#sync.then(async () => {
      const file = await this.#readFile();
      if (!file.accounts.has(name)) {
        throw new EnvoyError(`there is no account ${name} in ${this.#deps.paths.file}`);
      }
      const held = this.#accounts.get(name);
      if (held?.state.state === "logged-in" || held?.state.state === "flood-wait") {
        throw new EnvoyError(`account ${name} is logged in: log it out first`);
      }
      if (this.#logins.busy(name)) {
        throw new EnvoyError(`a login of account ${name} is under way`);
      }
      const remove = async (): Promise<void> => {
        await this.#stopBackfills(name);
        await this.#deps.links?.removed(name);
        await held?.client?.close().catch(() => undefined);
        await this.#deps.files.removeTree(accountFiles(this.#deps.paths, name).dir);
        await this.#editFile((text, path) => removeAccountFromEnvoyFile(text, path, name));
        this.#deps.links?.set(name, [], undefined, { state: "logged-out" });
        this.#accounts.delete(name);
      };
      await (held === undefined ? remove() : this.#run(held, remove));
      this.#deps.log(`account ${name}: removed from ${bot}'s /envoy`);
    });
    this.#sync = work.then(
      () => undefined,
      () => undefined,
    );
    await work;
  }

  /** The envoy stops: logins end, links close, clients close. */
  async stop(): Promise<void> {
    this.#stopped = true;
    this.#logins.cancelAll();
    for (const held of this.#backfills.values()) {
      held.abort.abort();
    }
    await Promise.all([...this.#backfills.values()].map((held) => held.done));
    this.#deps.links?.close();
    for (const account of this.#accounts.values()) {
      await account.busy;
      await account.client?.close().catch(() => undefined);
    }
  }

  /**
   * Answers one request; never throws: a failure is an `ok: false` reply. Each in a server span
   * named by its type, the child of the caller's span when the request carries its trace context:
   * the account it names, how it ended (a refusal as an error of kind `refused`, never its words).
   */
  async handle(request: EnvoyRequest): Promise<EnvoyReply> {
    const tracer = this.#deps.tracer;
    if (tracer === undefined || !tracer.enabled) {
      return this.#handle(request, undefined);
    }
    return tracer.withSpan(
      request.type,
      {
        kind: "server",
        parent: parseTraceContext(request.traceparent, request.tracestate) ?? null,
        attributes: {
          "teleclaude.envoy.request": request.type,
          "teleclaude.envoy.account": "account" in request ? request.account : undefined,
          "teleclaude.envoy.login.method":
            request.type === "login-start" ? request.method : undefined,
        },
      },
      async (span) => {
        const reply = await this.#handle(request, span);
        if (!reply.ok) {
          span.setAttributes({ "teleclaude.outcome": "refused", "error.type": "refused" });
          span.fail("refused");
        } else {
          span.setAttribute("teleclaude.outcome", "ok");
        }
        return reply;
      },
    );
  }

  async #handle(request: EnvoyRequest, span: Span | undefined): Promise<EnvoyReply> {
    const { id } = request;
    try {
      switch (request.type) {
        case "version":
          return { id, ok: true, type: "version", version: this.#deps.version };
        case "status":
          await this.sync();
          this.#deps.links?.retry();
          return { ...this.status(), id };
        case "stop":
          return { id, ok: true, type: "stop" };
        case "login-start": {
          await this.sync();
          const account = this.#accounts.get(request.account);
          if (account === undefined) {
            return {
              id,
              ok: false,
              error: `there is no account ${request.account} in ${this.#deps.paths.file}`,
            };
          }
          if (account.state.state === "logged-in") {
            return {
              id,
              ok: false,
              error: `account ${request.account} is logged in already (teleclaude envoy logout ${request.account} first)`,
            };
          }
          this.#logins.start(request.login, request.account, (channel) =>
            this.#run(account, () =>
              this.#login(account, request.method, channel, span, { kind: "host" }),
            ).then((step) => this.#identify(account, step, { kind: "host" }, span)),
          );
          const step = await this.#logins.next(request.login);
          return { id, ok: true, type: "login-step", login: request.login, step };
        }
        case "login-next": {
          const step = await this.#logins.next(request.login);
          return { id, ok: true, type: "login-step", login: request.login, step };
        }
        case "login-answer":
          this.#logins.answer(request.login, request.answer);
          return { id, ok: true, type: "login-answered", login: request.login };
        case "login-cancel":
          this.#logins.cancel(request.login);
          return { id, ok: true, type: "login-cancelled", login: request.login };
        case "logout": {
          await this.sync();
          const account = this.#accounts.get(request.account);
          if (account === undefined) {
            return {
              id,
              ok: false,
              error: `there is no account ${request.account} in ${this.#deps.paths.file}`,
            };
          }
          await this.#run(account, () => this.#logout(account, { kind: "host" }));
          return { id, ok: true, type: "logged-out", account: request.account };
        }
        case "account-add": {
          const added = await this.addAccount(request.account, request.bot, request.apiId);
          span?.setAttributes({
            "teleclaude.bot": request.bot,
            "teleclaude.envoy.created": added.created,
            "teleclaude.envoy.link": added.link.state,
          });
          return {
            id,
            ok: true,
            type: "account-added",
            account: request.account,
            created: added.created,
            link: added.link,
          };
        }
        case "account-remove":
          span?.setAttribute("teleclaude.bot", request.bot);
          await this.removeAccount(request.account, request.bot);
          return { id, ok: true, type: "account-removed", account: request.account };
      }
    } catch (error) {
      // Errors here are about files, accounts and logins, never a secret's text.
      return { id, ok: false, error: (error as Error).message };
    }
  }
}

/**
 * Serves an envoy on a listening server: a reply per request line. Requests are answered as they
 * finish (a login's steps wait for Telegram and the person); a login whose `login-start` or
 * `login-next` loses its connection before the answer is cancelled, since nobody waits for it. A
 * `stop` ends the logins and the accounts, is answered, then `onStop` runs; requests after it are
 * refused. A request of a type it doesn't know (a newer client's) is answered with an error; a
 * connection that sends anything else that is not a request is closed.
 */
export function serveEnvoy(
  server: Server,
  envoy: Envoy,
  options: { log(line: string): void; onStop(): void },
): void {
  let stopping = false;
  server.on("connection", (socket: Socket) => {
    const decoder = new NdjsonDecoder(64 * 1024);
    socket.setEncoding("utf8");
    socket.on("error", () => socket.destroy());
    const write = (reply: EnvoyReply): void => {
      if (!socket.destroyed) {
        socket.write(envoyLine(reply));
      }
    };
    socket.on("data", (chunk: string) => {
      let values: unknown[];
      try {
        values = decoder.push(chunk);
      } catch {
        options.log("a client sent what is not a request; closing its connection");
        socket.destroy();
        return;
      }
      for (const value of values) {
        const request = parseEnvoyRequest(value);
        if (request === undefined) {
          const unknown = unknownEnvoyRequestOf(value);
          if (unknown !== undefined) {
            write({
              id: unknown.id,
              ok: false,
              error: `this envoy doesn't know the request ${unknown.type}`,
            });
            continue;
          }
          options.log("a client sent what is not a request; closing its connection");
          socket.destroy();
          return;
        }
        if (stopping) {
          write({ id: request.id, ok: false, error: "the envoy is stopping" });
          continue;
        }
        if (request.type === "stop") {
          stopping = true;
          options.log("asked to stop");
          void envoy.stop().then(() => {
            write({ id: request.id, ok: true, type: "stop" });
            socket.end(() => options.onStop());
          });
          continue;
        }
        let answered = false;
        const gone = (): void => {
          if (!answered) {
            envoy.abandon((request as { login: string }).login);
          }
        };
        const waits = request.type === "login-start" || request.type === "login-next";
        if (waits) {
          socket.once("close", gone);
        }
        void envoy.handle(request).then((reply) => {
          answered = true;
          if (waits) {
            socket.off("close", gone);
          }
          write(reply);
        });
      }
    });
  });
}

/** A fresh server, not listening yet. */
export function envoyServer(): Server {
  return createServer();
}

/**
 * The user an account registers on its links with: while it is logged in (a flood wait is a
 * pause of a login); otherwise none, and the switchboard takes its state and the owner's login.
 */
function linkedUser(account: Account): number | undefined {
  return account.state.state === "logged-in" || account.state.state === "flood-wait"
    ? account.userId
    : undefined;
}
