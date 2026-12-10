import {
  type BoostConfig,
  type BoostRules,
  type BoostValues,
  boostRules,
} from "../shared/boosts.js";
import type { Formatted } from "../shared/format.js";
import type { Logger } from "../shared/telemetry/logger.js";
import { renderTemplate } from "../shared/welcome.js";
import type { Booster } from "./boost-store.js";
import { senderName, type TgMessage } from "./routing.js";
import type { BoostUpdate } from "./telegram.js";

/** A thanks to post. */
export interface BoostThanksPost {
  chatId: number;
  threadId?: number;
  /** Ephemeral to this user (the booster). */
  ephemeralTo?: number;
  text: Formatted;
}

export interface BoostDeps {
  /** The bot's boost settings (absent: none, so only recorded and logged). */
  config: () => BoostConfig | undefined;
  store: {
    added(boost: {
      chatId: number;
      boostId: string;
      userId?: number;
      username?: string;
      source: BoostUpdate["source"];
      addedAt: number;
      expiresAt: number;
    }): void;
    removed(boost: {
      chatId: number;
      boostId: string;
      userId?: number;
      username?: string;
      source: BoostUpdate["source"];
      removedAt: number;
    }): void;
    active(chatId: number, now?: number): unknown[];
    boosters(chatId: number, now?: number): Booster[];
  };
  events: Logger;
  /** Posts a thanks in the group. */
  post: (post: BoostThanksPost) => Promise<void>;
  /** A silent notice to the owner. */
  tellOwner: (text: string) => Promise<void>;
  now?: () => number;
}

/**
 * Group boosts: records every boost and removal Telegram reports, logs them,
 * and, where the bot's `boosts:` settings say, thanks the booster and tells
 * the owner. A booster's name is someone else's text: it only ever goes into
 * a template's placeholders, never to a model.
 */
export class BoostService {
  readonly #deps: BoostDeps;
  readonly #now: () => number;

  constructor(deps: BoostDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
  }

  /** A `chat_boost` or `removed_chat_boost` update. */
  async onBoost(update: BoostUpdate): Promise<void> {
    const chatId = update.chat.id;
    const user = update.user;
    const who = {
      ...(user !== undefined && { userId: user.id }),
      ...(user?.username !== undefined && { username: user.username }),
    };
    const attributes = {
      chat_id: chatId,
      boost_source: update.source,
      ...(user !== undefined && { user_id: user.id }),
      ...(user?.username !== undefined && { username: user.username }),
      user_name: this.#deps.events.personName(senderName(user)),
    };
    if (update.kind === "added") {
      this.#deps.store.added({
        chatId,
        boostId: update.boostId,
        ...who,
        source: update.source,
        addedAt: update.addedAt * 1000,
        expiresAt: update.expiresAt * 1000,
      });
    } else {
      this.#deps.store.removed({
        chatId,
        boostId: update.boostId,
        ...who,
        source: update.source,
        removedAt: update.removedAt * 1000,
      });
    }
    const count = this.#deps.store.active(chatId, this.#now()).length;
    this.#deps.events.info(
      update.kind === "added" ? "chat.boost.added" : "chat.boost.removed",
      update.kind === "added" ? "a group was boosted" : "a group boost was removed",
      { ...attributes, boosts_active: count },
    );
    const rules = boostRules(this.#deps.config(), chatId);
    if (rules === undefined) {
      return;
    }
    if (rules.notifyOwner) {
      await this.#notifyOwner(update, count);
    }
    if (update.kind === "added") {
      await this.#thank(rules, update, count);
    }
  }

  /**
   * The group's "boosted the group" service message: logged; the boost itself
   * comes (to administrators) as a `chat_boost` update.
   */
  onServiceMessage(message: TgMessage): void {
    if (message.boost_added === undefined) {
      return;
    }
    this.#deps.events.info("chat.boost.message", "a group's boost service message", {
      chat_id: message.chat.id,
      message_id: message.message_id,
      boost_count: message.boost_added.boost_count,
      ...(message.from !== undefined && { user_id: message.from.id }),
      ...(message.from?.username !== undefined && { username: message.from.username }),
      user_name: this.#deps.events.personName(senderName(message.from)),
    });
  }

  /** The group's active boosts and boosters, for `info`; undefined when none are known. */
  describe(chatId: number): string | undefined {
    const now = this.#now();
    const boosters = this.#deps.store.boosters(chatId, now);
    const total = boosters.reduce((sum, b) => sum + b.boosts, 0);
    if (total === 0) {
      return undefined;
    }
    const names = boosters.map((b) => {
      const name =
        b.username !== undefined
          ? `@${b.username}`
          : b.userId !== undefined
            ? `user ${b.userId}`
            : "unclaimed giveaway";
      return b.boosts > 1 ? `${name} ×${b.boosts}` : name;
    });
    return `${total} active (${names.join(", ")})`;
  }

  async #thank(rules: BoostRules, update: BoostUpdate, count: number): Promise<void> {
    const thanks = rules.thanks;
    const user = update.user;
    // An unclaimed giveaway has no one to thank; bots don't boost.
    if (thanks === undefined || user === undefined || user.is_bot === true) {
      return;
    }
    const values = boostValues(user, update.chat.title, count);
    const text = renderTemplate(thanks.text, thanks.format, values);
    try {
      await this.#deps.post({
        chatId: update.chat.id,
        ...(thanks.topic !== undefined && { threadId: thanks.topic }),
        ...(thanks.visibility === "ephemeral" && { ephemeralTo: user.id }),
        text,
      });
    } catch (error) {
      this.#deps.events.warn("chat.boost.thanks_failed", "thanking a booster failed", {
        chat_id: update.chat.id,
        user_id: user.id,
        error: (error as Error).message,
      });
    }
  }

  async #notifyOwner(update: BoostUpdate, count: number): Promise<void> {
    const user = update.user;
    const who =
      user === undefined
        ? "An unclaimed giveaway"
        : user.username !== undefined
          ? `@${user.username}`
          : (senderName(user) ?? `User ${user.id}`);
    const group = update.chat.title ?? `chat ${update.chat.id}`;
    const source = update.source.replace("_", " ");
    const text =
      update.kind === "added"
        ? `🚀 ${who} boosted "${group}" (${source}). Active boosts: ${count}.`
        : `${who}'s boost of "${group}" was removed (${source}). Active boosts: ${count}.`;
    try {
      await this.#deps.tellOwner(text);
    } catch (error) {
      this.#deps.events.warn("chat.boost.notice_failed", "telling the owner of a boost failed", {
        chat_id: update.chat.id,
        error: (error as Error).message,
      });
    }
  }
}

/** The placeholder values for a booster. */
export function boostValues(
  user: { id: number; first_name?: string; last_name?: string; username?: string },
  group: string | undefined,
  count: number,
): BoostValues {
  const name =
    [user.first_name, user.last_name]
      .filter((part) => part !== undefined && part !== "")
      .join(" ") || (user.username !== undefined ? `@${user.username}` : `user ${user.id}`);
  return {
    name,
    first_name: user.first_name ?? name,
    username: user.username !== undefined ? `@${user.username}` : name,
    group: group ?? "the group",
    count: String(count),
  };
}
