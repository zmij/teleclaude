/**
 * The envoy's links to the switchboards of the bots its accounts serve
 * (docs/design/user-login.md#the-service-and-its-wiring): a client connection to each bot's
 * private socket, registering as the envoy of the account (`envoy`), then telling the account's
 * state (`account-state`) once linked and at each change. The switchboard decides whether it takes
 * the link (its bot names the account, the account is its owner); the envoy links only to bots
 * its account lists, of its own OS user, on this host.
 *
 * An account links whether or not it is logged in: logged out, the link carries its state and the
 * owner's login from the bot's dialogue (the switchboard's events, {@link LinksDeps.onEvent}), and
 * nothing read through the account. When it logs in or out the envoy registers again on each
 * link, with its user or without, and the switchboard checks it again.
 *
 * A link that can't be made (no switchboard runs) or that closes waits for the bot's socket to
 * change (a switchboard starting makes it anew): `retry` is called then, with no timer of its own.
 */
import { SwitchboardError } from "../shared/client.js";
import { type AccountState, envoyLinkKey, type LinkInfo } from "../shared/envoy.js";
import type { RequestBody } from "../shared/protocol.js";
import type { TraceContext } from "../shared/telemetry/traces.js";

/** A connection to a switchboard, as the envoy uses one. */
export interface LinkConnection {
  request(body: RequestBody): Promise<unknown>;
  /** The switchboard's events on the link (checked by the listener: they are not trusted here). */
  onEvent(listener: (event: unknown, trace?: TraceContext) => void): void;
  onClose(listener: () => void): void;
  close(): void;
}

export interface LinksDeps {
  /**
   * Connects to a bot's switchboard (never starting one); rejects when none listens, or with why
   * the envoy doesn't link to it (another user's or host's switchboard, no such bot).
   */
  connect(bot: string): Promise<LinkConnection>;
  version: string;
  log(line: string): void;
  /** An event a bot's switchboard pushed on an account's link (the owner's login, a logout). */
  onEvent?(account: string, bot: string, event: unknown, trace?: TraceContext): void;
  /** An account's link to a bot closed (a login under way through it ends). */
  onClose?(account: string, bot: string): void;
  /** A bot's switchboard took an account's rename (`account-renamed`): it names `account` now. */
  onRenamed?(account: string, from: string, bot: string): void;
}

/** A rename a new link of an account tells first, to these bots, before it registers. */
export interface PendingRename {
  from: string;
  merged: boolean;
  bots: readonly string[];
}

interface Link {
  bot: string;
  info: LinkInfo;
  connection?: LinkConnection;
  /** A connect under way. */
  connecting?: Promise<void>;
}

interface AccountLinks {
  /** The Telegram user it is logged in as; none: not logged in. */
  userId?: number;
  state: AccountState;
  /**
   * The state the owner was told of, through the first link that took it: the account's other
   * links tell it marked `toldElsewhere`, so its bots don't each post the same notice.
   */
  announced?: AccountState["state"];
  links: Map<string, Link>;
}

export class Links {
  readonly #deps: LinksDeps;
  readonly #accounts = new Map<string, AccountLinks>();
  /** The renames each account's new links tell first (docs/design/user-login.md). */
  readonly #renames = new Map<string, PendingRename[]>();

  constructor(deps: LinksDeps) {
    this.#deps = deps;
  }

  /**
   * Links an account to these bots (logged in as `userId`, or not logged in, in `state`): links
   * to bots no longer listed close, new ones are made; a change of the user registers again on
   * each link. No bots (the account is gone): every link closes.
   */
  set(
    account: string,
    bots: readonly string[],
    userId: number | undefined,
    state: AccountState,
  ): void {
    const held = this.#accounts.get(account);
    if (bots.length === 0) {
      if (held !== undefined) {
        for (const link of held.links.values()) {
          link.connection?.close();
        }
        this.#accounts.delete(account);
      }
      return;
    }
    const entry: AccountLinks = held ?? {
      ...(userId !== undefined && { userId }),
      state,
      links: new Map(),
    };
    entry.state = state;
    this.#accounts.set(account, entry);
    const changed = held !== undefined && held.userId !== userId;
    if (changed) {
      if (userId === undefined) {
        delete entry.userId;
      } else {
        entry.userId = userId;
      }
    }
    for (const [bot, link] of entry.links) {
      if (!bots.includes(bot)) {
        link.connection?.close();
        entry.links.delete(bot);
      } else if (changed) {
        if (link.connection !== undefined) {
          void this.#register(account, entry, link, link.connection);
        } else {
          // Refused before (another user, say): this login may be taken.
          void this.#open(account, entry, link);
        }
      }
    }
    for (const bot of bots) {
      if (!entry.links.has(bot)) {
        const link: Link = { bot, info: { bot, state: "waiting" } };
        entry.links.set(bot, link);
        void this.#open(account, entry, link);
      }
    }
  }

  /**
   * The renames an account's links tell before registering, to the bots each lists (the envoy's
   * journal, until every bot took it); none: nothing to tell.
   */
  renaming(account: string, renames: readonly PendingRename[]): void {
    if (renames.length === 0) {
      this.#renames.delete(account);
    } else {
      this.#renames.set(account, [...renames]);
    }
  }

  /**
   * Tells the switchboards an account's links are up to that it is renamed (or merged into `to`):
   * on `from`'s links, while they are up. The bots that took it.
   */
  async renamed(from: string, to: string, merged: boolean): Promise<string[]> {
    const told: string[] = [];
    for (const link of this.#accounts.get(from)?.links.values() ?? []) {
      if (
        link.connection !== undefined &&
        (await this.#tellRename(link, link.connection, from, to, merged, from))
      ) {
        told.push(link.bot);
      }
    }
    return told;
  }

  /** Tells the switchboards an account's links are up to that it is removed (best effort). */
  async removed(account: string): Promise<void> {
    for (const link of this.#accounts.get(account)?.links.values() ?? []) {
      await link.connection
        ?.request({ type: "account-removed", sessionId: envoyLinkKey(account), account })
        .catch((error: unknown) =>
          this.#deps.log(
            `account ${account}: telling ${link.bot} of its removal failed: ${(error as Error).message}`,
          ),
        );
    }
  }

  /** One `account-renamed` on a connection, on the link of `on`; whether it was taken. */
  async #tellRename(
    link: Link,
    connection: LinkConnection,
    from: string,
    to: string,
    merged: boolean,
    on: string,
  ): Promise<boolean> {
    try {
      await connection.request({
        type: "account-renamed",
        sessionId: envoyLinkKey(on),
        account: to,
        from,
        ...(merged && { merged: true }),
      });
    } catch (error) {
      this.#deps.log(
        `account ${to}: telling ${link.bot} of the rename from ${from} failed: ${(error as Error).message}`,
      );
      return false;
    }
    this.#deps.log(`account ${to}: ${link.bot} took the rename from ${from}`);
    this.#deps.onRenamed?.(to, from, link.bot);
    return true;
  }

  /** The account's state changed: told on each of its links. */
  state(account: string, state: AccountState): void {
    const entry = this.#accounts.get(account);
    if (entry === undefined) {
      return;
    }
    entry.state = state;
    // One link after another, in the account's order: the first that takes it tells the owner.
    void (async () => {
      for (const link of entry.links.values()) {
        if (link.connection !== undefined) {
          await this.#tell(account, entry, link);
        }
      }
    })();
  }

  /** The account's links, as the status tells them. */
  info(account: string): LinkInfo[] {
    return [...(this.#accounts.get(account)?.links.values() ?? [])].map((link) => link.info);
  }

  /**
   * An account's link to a bot once the connect under way, if any, has ended: linked, refused
   * (with the switchboard's reason), or waiting (no switchboard listens). Undefined when the
   * account doesn't link to that bot.
   */
  async settled(account: string, bot: string): Promise<LinkInfo | undefined> {
    const link = this.#accounts.get(account)?.links.get(bot);
    if (link === undefined) {
      return undefined;
    }
    await link.connecting;
    return link.info;
  }

  /** Sends a request on an account's link to a bot; rejects when that link isn't up. */
  request(account: string, bot: string, body: RequestBody): Promise<unknown> {
    const connection = this.#accounts.get(account)?.links.get(bot)?.connection;
    if (connection === undefined) {
      return Promise.reject(new Error(`account ${account} isn't linked to ${bot}`));
    }
    return connection.request(body);
  }

  /** Tries again the links that aren't up (a bot's socket changed, or the status asks). */
  retry(bot?: string): void {
    for (const [account, entry] of this.#accounts) {
      for (const link of entry.links.values()) {
        if ((bot === undefined || link.bot === bot) && link.connection === undefined) {
          void this.#open(account, entry, link);
        }
      }
    }
  }

  close(): void {
    for (const entry of this.#accounts.values()) {
      for (const link of entry.links.values()) {
        link.connection?.close();
      }
    }
    this.#accounts.clear();
  }

  #open(account: string, entry: AccountLinks, link: Link): Promise<void> {
    link.connecting ??= this.#connect(account, entry, link).finally(() => {
      delete link.connecting;
    });
    return link.connecting;
  }

  async #connect(account: string, entry: AccountLinks, link: Link): Promise<void> {
    const deps = this.#deps;
    let connection: LinkConnection;
    try {
      connection = await deps.connect(link.bot);
    } catch (error) {
      link.info = { bot: link.bot, state: "waiting", reason: (error as Error).message };
      return;
    }
    if (this.#accounts.get(account) !== entry || entry.links.get(link.bot) !== link) {
      // Unlinked meanwhile.
      connection.close();
      return;
    }
    connection.onEvent((event, trace) => {
      if (link.connection === connection) {
        deps.onEvent?.(account, link.bot, event, trace);
      }
    });
    // A rename the bot wasn't told yet goes first: its switchboard takes the new name only then.
    for (const rename of this.#renames.get(account) ?? []) {
      if (rename.bots.includes(link.bot)) {
        await this.#tellRename(link, connection, rename.from, account, rename.merged, account);
      }
    }
    if (!(await this.#register(account, entry, link, connection))) {
      return;
    }
    deps.log(`account ${account}: linked to ${link.bot}`);
    connection.onClose(() => {
      if (link.connection === connection) {
        delete link.connection;
        link.info = { bot: link.bot, state: "waiting", reason: "its switchboard closed the link" };
        deps.log(`account ${account}: the link to ${link.bot} closed`);
        deps.onClose?.(account, link.bot);
      }
    });
    await this.#tell(account, entry, link);
  }

  /**
   * Registers as the account's envoy on a connection (again, after a login or logout); a refusal
   * closes it and is kept as the link's reason. Whether it was taken.
   */
  async #register(
    account: string,
    entry: AccountLinks,
    link: Link,
    connection: LinkConnection,
  ): Promise<boolean> {
    const deps = this.#deps;
    try {
      await connection.request({
        type: "envoy",
        sessionId: envoyLinkKey(account),
        account,
        ...(entry.userId !== undefined && { userId: entry.userId }),
        version: deps.version,
      });
    } catch (error) {
      if (link.connection === connection) {
        delete link.connection;
      }
      connection.close();
      const reason =
        error instanceof SwitchboardError
          ? `${error.code}: ${error.message}`
          : (error as Error).message;
      link.info = { bot: link.bot, state: "refused", reason };
      deps.log(`account ${account}: ${link.bot}'s switchboard refused the link (${reason})`);
      return false;
    }
    link.connection = connection;
    link.info = { bot: link.bot, state: "linked" };
    return true;
  }

  async #tell(account: string, entry: AccountLinks, link: Link): Promise<void> {
    const connection = link.connection;
    if (connection === undefined) {
      return;
    }
    const state = entry.state;
    const announce = entry.announced !== state.state;
    if (announce) {
      entry.announced = state.state;
    }
    try {
      await connection.request({
        type: "account-state",
        sessionId: envoyLinkKey(account),
        account,
        state: state.state,
        ...(state.until !== undefined && { until: state.until }),
        ...(!announce && { toldElsewhere: true as const }),
      });
    } catch (error) {
      if (announce && entry.announced === state.state) {
        // Not told: the next link to tell it does.
        delete entry.announced;
      }
      this.#deps.log(
        `account ${account}: telling ${link.bot} its state failed: ${(error as Error).message}`,
      );
    }
  }
}
