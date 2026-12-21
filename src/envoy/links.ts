/**
 * The envoy's links to the switchboards of the bots its accounts serve
 * (docs/design/user-login.md#the-service-and-its-wiring): a client connection to each bot's
 * private socket, registering as the envoy of the account (`envoy`), then telling the account's
 * state (`account-state`) once linked and at each change. The switchboard decides whether it takes
 * the link (its bot names the account, the account is its owner); the envoy links only to bots
 * its account lists, of its own OS user, on this host.
 *
 * A link that can't be made (no switchboard runs) or that closes waits for the bot's socket to
 * change (a switchboard starting makes it anew): `retry` is called then, with no timer of its own.
 */
import { SwitchboardError } from "../shared/client.js";
import { type AccountState, envoyLinkKey, type LinkInfo } from "../shared/envoy.js";
import type { RequestBody } from "../shared/protocol.js";

/** A connection to a switchboard, as the envoy uses one. */
export interface LinkConnection {
  request(body: RequestBody): Promise<unknown>;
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
}

interface Link {
  bot: string;
  info: LinkInfo;
  connection?: LinkConnection;
  /** A connect under way. */
  connecting?: Promise<void>;
}

interface AccountLinks {
  userId: number;
  state: AccountState;
  links: Map<string, Link>;
}

export class Links {
  readonly #deps: LinksDeps;
  readonly #accounts = new Map<string, AccountLinks>();

  constructor(deps: LinksDeps) {
    this.#deps = deps;
  }

  /**
   * Links an account to these bots (logged in as `userId`, in `state`): links to bots no longer
   * listed close, new ones are made. Undefined `userId` (not logged in): every link closes.
   */
  set(
    account: string,
    bots: readonly string[],
    userId: number | undefined,
    state: AccountState,
  ): void {
    const held = this.#accounts.get(account);
    if (userId === undefined) {
      if (held !== undefined) {
        for (const link of held.links.values()) {
          link.connection?.close();
        }
        this.#accounts.delete(account);
      }
      return;
    }
    const entry: AccountLinks =
      held !== undefined && held.userId === userId ? held : { userId, state, links: new Map() };
    if (held !== undefined && held !== entry) {
      for (const link of held.links.values()) {
        link.connection?.close();
      }
    }
    entry.state = state;
    this.#accounts.set(account, entry);
    for (const [bot, link] of entry.links) {
      if (!bots.includes(bot)) {
        link.connection?.close();
        entry.links.delete(bot);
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

  /** The account's state changed: told on each of its links. */
  state(account: string, state: AccountState): void {
    const entry = this.#accounts.get(account);
    if (entry === undefined) {
      return;
    }
    entry.state = state;
    for (const link of entry.links.values()) {
      if (link.connection !== undefined) {
        void this.#tell(account, entry, link);
      }
    }
  }

  /** The account's links, as the status tells them. */
  info(account: string): LinkInfo[] {
    return [...(this.#accounts.get(account)?.links.values() ?? [])].map((link) => link.info);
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
    try {
      await connection.request({
        type: "envoy",
        sessionId: envoyLinkKey(account),
        account,
        userId: entry.userId,
        version: deps.version,
      });
    } catch (error) {
      connection.close();
      const reason =
        error instanceof SwitchboardError
          ? `${error.code}: ${error.message}`
          : (error as Error).message;
      link.info = { bot: link.bot, state: "refused", reason };
      deps.log(`account ${account}: ${link.bot}'s switchboard refused the link (${reason})`);
      return;
    }
    link.connection = connection;
    link.info = { bot: link.bot, state: "linked" };
    deps.log(`account ${account}: linked to ${link.bot}`);
    connection.onClose(() => {
      if (link.connection === connection) {
        delete link.connection;
        link.info = { bot: link.bot, state: "waiting", reason: "its switchboard closed the link" };
        deps.log(`account ${account}: the link to ${link.bot} closed`);
      }
    });
    await this.#tell(account, entry, link);
  }

  async #tell(account: string, entry: AccountLinks, link: Link): Promise<void> {
    const connection = link.connection;
    if (connection === undefined) {
      return;
    }
    try {
      await connection.request({
        type: "account-state",
        sessionId: envoyLinkKey(account),
        account,
        state: entry.state.state,
        ...(entry.state.until !== undefined && { until: entry.state.until }),
      });
    } catch (error) {
      this.#deps.log(
        `account ${account}: telling ${link.bot} its state failed: ${(error as Error).message}`,
      );
    }
  }
}
