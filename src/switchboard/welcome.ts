import path from "node:path";
import type { Formatted } from "../shared/format.js";
import { classifyJoin, type JoinPerson, type JoinSource } from "../shared/join-source.js";
import { routeNames } from "../shared/routes.js";
import {
  answerForSource,
  renderWelcome,
  type WelcomeAnswer,
  type WelcomeConfig,
  type WelcomeJoiner,
  type WelcomeLevel,
  type WelcomeOutcome,
  type WelcomeRequestEvent,
  type WelcomeRules,
  type WelcomeValues,
  type WelcomeVisibility,
  type WelcomeWriter,
  welcomeRules,
  welcomesAnyone,
} from "../shared/welcome.js";
import type { BotMembership } from "./admin-store.js";
import type { Access } from "./routing.js";
import type { MembershipUpdate } from "./telegram.js";

/** Telegram's right that lets a bot send welcome messages (Bot API 10.3). */
export const WELCOME_RIGHT = "can_send_welcome_messages";
/** How long a helper has to write a welcome before the fallback text (if any) goes out. */
export const WELCOME_HELPER_TIMEOUT_MS = 2 * 60_000;
/** One join is welcomed once, however many updates Telegram sends about it. */
const DEDUPE_MS = 60_000;

/** Statuses that make someone a member of a group. */
const IN = new Set(["member", "administrator", "creator"]);

/** Whether a member update is someone joining (from outside the group to inside it). */
export function isJoin(
  oldMember: { status: string; [k: string]: unknown },
  newMember: {
    status: string;
    [k: string]: unknown;
  },
): boolean {
  const inside = (m: { status: string; [k: string]: unknown }) =>
    IN.has(m.status) || (m.status === "restricted" && m.is_member === true);
  return !inside(oldMember) && inside(newMember);
}

/**
 * How someone joined, for a member update that is a join (else undefined).
 * `ownerId` marks the owner's guests.
 */
export function joinSourceOf(update: MembershipUpdate, ownerId: number): JoinSource | undefined {
  if (update.kind !== "member" || !isJoin(update.old, update.new)) {
    return undefined;
  }
  const from = update.from;
  const name = [from.first_name, from.last_name]
    .filter((part) => part !== undefined && part !== "")
    .join(" ");
  const person: JoinPerson = {
    id: from.id,
    ...(from.username !== undefined && { username: from.username }),
    ...(name !== "" && { name }),
  };
  return classifyJoin(
    {
      joinerId: update.new.user.id,
      from: person,
      ...(update.link !== undefined && { link: update.link }),
      ...(update.viaJoinRequest === true && { viaJoinRequest: true }),
      ...(update.viaFolderLink === true && { viaFolderLink: true }),
    },
    ownerId,
  );
}

/** A welcome to post: text and pictures, where and how. */
export interface WelcomePost {
  chatId: number;
  threadId?: number;
  /** Ephemeral to this user. */
  ephemeralTo?: number;
  text?: Formatted;
  /** Absolute paths: one picture, or an album. */
  photos: string[];
  /** Who wrote it, for the store and logs: `switchboard`, `triage` or `delegate`. */
  by: string;
}

export interface WelcomeDeps {
  /** The bot's welcome settings (absent: none). */
  config: () => WelcomeConfig | undefined;
  ownerId: number;
  access: () => Access;
  membership: (chatId: number) => BotMembership | undefined;
  /** Counts of earlier welcomes and pending deletions. */
  store: {
    welcomedBefore(chatId: number, userId: number): number;
    noteWelcomed(chatId: number, userId: number, at?: number): void;
    scheduleDelete(chatId: number, messageId: number, deleteAt: number): void;
    dueDeletes(now: number, limit?: number): { chatId: number; messageId: number }[];
    nextDelete(): number | undefined;
    dropDelete(chatId: number, messageId: number): void;
  };
  /** Whether stored member events show the person in the group before (ms). */
  wasMemberBefore: (chatId: number, userId: number, before: number) => boolean;
  /** Posts a welcome; returns the sent message ids (ephemeral ids when ephemeral). */
  post: (post: WelcomePost) => Promise<number[]>;
  /** Deletes a message; throws when Telegram refuses. */
  deleteMessage: (chatId: number, messageId: number) => Promise<void>;
  /**
   * Hands a join to the attached session's helpers (triage or delegate); false
   * when no session is attached. Never shown to the main session.
   */
  toHelpers: (event: WelcomeRequestEvent) => boolean;
  log: (line: string) => void;
  now?: () => number;
  helperTimeoutMs?: number;
}

interface Pending {
  event: WelcomeRequestEvent;
  answer: WelcomeAnswer;
  values: WelcomeValues;
  threadId?: number;
  visibility: WelcomeVisibility;
  retentionMs?: number;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Welcomes people who join groups, as the bot's `welcome:` settings say:
 * by access level, from settings or written by a helper. Telegram's setting
 * decides first: without the `can_send_welcome_messages` right in a group,
 * nothing happens there. Bots that join are never welcomed.
 */
export class WelcomeService {
  readonly #deps: WelcomeDeps;
  readonly #now: () => number;
  readonly #helperTimeoutMs: number;
  /** Joins seen lately (chat:user → when), so one join is welcomed once. */
  readonly #recent = new Map<string, number>();
  /** Welcomes sent per chat in the last minute (times). */
  readonly #rate = new Map<number, number[]>();
  /** Chats where welcomes are configured but Telegram's right is missing (logged once). */
  readonly #warned = new Set<number>();
  /** Joins waiting for a helper's welcome, by welcome id. */
  readonly #pending = new Map<number, Pending>();
  /** Turns of `alternate` pictures, per chat. */
  readonly #turn = new Map<number, number>();
  #nextId = 1;
  #deleteTimer: ReturnType<typeof setTimeout> | undefined;
  #stopped = false;

  constructor(deps: WelcomeDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
    this.#helperTimeoutMs = deps.helperTimeoutMs ?? WELCOME_HELPER_TIMEOUT_MS;
  }

  /** Starts deleting welcomes whose retention ended (also those left from before a restart). */
  start(): void {
    this.#armDeletes();
  }

  stop(): void {
    this.#stopped = true;
    if (this.#deleteTimer !== undefined) {
      clearTimeout(this.#deleteTimer);
      this.#deleteTimer = undefined;
    }
    for (const pending of this.#pending.values()) {
      clearTimeout(pending.timer);
    }
    this.#pending.clear();
  }

  /**
   * Whether welcomes are on in a group, and why not, for `info`: a line for
   * people, or undefined when the bot has no welcome settings for the group.
   */
  describe(chatId: number): string | undefined {
    const config = this.#deps.config();
    const rules = config === undefined ? undefined : welcomeRules(config, chatId);
    if (!welcomesAnyone(rules)) {
      return undefined;
    }
    const levels = [...(rules as WelcomeRules).levels.keys()].join(", ");
    return this.#allowed(chatId)
      ? `active (${levels})`
      : `configured (${levels}) but off: the bot needs Telegram's "send welcome messages" admin right here`;
  }

  /** A membership update: welcomes the person when it is a join that should be welcomed. */
  async onMembership(update: MembershipUpdate): Promise<void> {
    if (update.kind !== "member" || update.chat.id >= 0) {
      return;
    }
    const user = update.new.user;
    if (user.is_bot === true || !isJoin(update.old, update.new)) {
      return;
    }
    const chatId = update.chat.id;
    const config = this.#deps.config();
    const rules = config === undefined ? undefined : welcomeRules(config, chatId);
    if (rules === undefined || !welcomesAnyone(rules)) {
      return;
    }
    // Telegram's setting is the king: no right, no welcome.
    if (!this.#allowed(chatId)) {
      if (!this.#warned.has(chatId)) {
        this.#warned.add(chatId);
        this.#deps.log(
          `welcome: not welcoming in chat ${chatId}: the bot lacks Telegram's ${WELCOME_RIGHT} right there`,
        );
      }
      return;
    }
    this.#warned.delete(chatId);
    const level = this.#levelOf(user.id);
    const source = joinSourceOf(update, this.#deps.ownerId);
    const levelAnswer = rules.levels.get(level);
    const answer = levelAnswer === undefined ? undefined : answerForSource(levelAnswer, source);
    if (answer === undefined) {
      return;
    }
    const now = this.#now();
    const key = `${chatId}:${user.id}`;
    const seen = this.#recent.get(key);
    if (seen !== undefined && now - seen < DEDUPE_MS) {
      return;
    }
    this.#recent.set(key, now);
    this.#forgetOld(now);
    if (!this.#underRate(chatId, rules.maxPerMinute, now)) {
      this.#deps.log(
        `welcome: not welcoming a join in chat ${chatId}: over ${rules.maxPerMinute} welcomes a minute`,
      );
      return;
    }
    const joinedAt = update.date * 1000;
    const rejoin =
      this.#deps.store.welcomedBefore(chatId, user.id) > 0 ||
      this.#deps.wasMemberBefore(chatId, user.id, joinedAt);
    const joiner: WelcomeJoiner = {
      id: user.id,
      ...(user.first_name !== undefined && { firstName: user.first_name }),
      ...(user.last_name !== undefined && { lastName: user.last_name }),
      ...(user.username !== undefined && { username: user.username }),
    };
    const values = welcomeValues(joiner, update.chat.title, source);
    const visibility = answer.visibility ?? rules.visibility;
    const where = {
      chatId,
      ...(rules.topic !== undefined && { threadId: rules.topic }),
      visibility,
      ...(rules.retentionMs !== undefined && { retentionMs: rules.retentionMs }),
    };
    if (answer.route === "deterministic") {
      await this.#postFromSettings(answer, values, where, user.id);
      return;
    }
    const definition = answer.route === "agent" ? undefined : answer[answer.route];
    const welcomeId = this.#nextId++;
    const event: WelcomeRequestEvent = {
      type: "welcome-request",
      welcomeId,
      chatId,
      ...(update.chat.title !== undefined && { title: update.chat.title }),
      route: answer.route,
      level,
      rejoin,
      ...(source !== undefined && { source }),
      joiner,
      instructions: definition?.instructions ?? "",
      ...(definition?.model !== undefined && { model: definition.model }),
      ...(answer.photos.length > 0 && { photos: answer.photos.map((p) => path.basename(p)) }),
      deadline: now + this.#helperTimeoutMs,
      ...routeNames(answer),
    };
    const timer = setTimeout(() => {
      void this.#fallback(welcomeId, "the helper wrote no welcome in time");
    }, this.#helperTimeoutMs);
    timer.unref?.();
    this.#pending.set(welcomeId, {
      event,
      answer,
      values,
      ...(where.threadId !== undefined && { threadId: where.threadId }),
      visibility,
      ...(where.retentionMs !== undefined && { retentionMs: where.retentionMs }),
      timer,
    });
    if (!this.#deps.toHelpers(event)) {
      await this.#fallback(welcomeId, "no session is attached to write it");
    }
  }

  /**
   * A helper's welcome for a pending join: posted once, where the settings
   * say. `photo` must be the file name of one of the level's pictures.
   */
  async postFromHelper(
    welcomeId: number,
    text: string,
    by: WelcomeWriter,
    photo?: string,
  ): Promise<WelcomeOutcome> {
    const pending = this.#pending.get(welcomeId);
    if (pending === undefined) {
      throw new Error(`no welcome ${welcomeId} is waiting (already posted, or too late)`);
    }
    const trimmed = text.trim();
    if (trimmed === "") {
      throw new Error("the welcome text is empty");
    }
    let photos: string[] = [];
    if (photo !== undefined) {
      const file = pending.answer.photos.find((p) => path.basename(p) === photo);
      if (file === undefined) {
        throw new Error(`${photo} is not one of this welcome's pictures`);
      }
      photos = [file];
    }
    this.#pending.delete(welcomeId);
    clearTimeout(pending.timer);
    const chatId = pending.event.chatId;
    const userId = pending.event.joiner.id;
    const ids = await this.#send(
      {
        chatId,
        ...(pending.threadId !== undefined && { threadId: pending.threadId }),
        ...(pending.visibility === "ephemeral" && { ephemeralTo: userId }),
        text: { text: trimmed, entities: [] },
        photos,
        by,
      },
      pending.retentionMs,
    );
    this.#deps.store.noteWelcomed(chatId, userId, this.#now());
    return {
      summary: `welcomed ${userId} in chat ${chatId} (${ids.length} message${ids.length === 1 ? "" : "s"}${pending.visibility === "ephemeral" ? ", ephemeral" : ""})`,
    };
  }

  /** Waiting welcomes (for tests). */
  get pendingCount(): number {
    return this.#pending.size;
  }

  #allowed(chatId: number): boolean {
    const membership = this.#deps.membership(chatId);
    return (
      membership !== undefined &&
      membership.status === "administrator" &&
      membership.rights.includes(WELCOME_RIGHT)
    );
  }

  #levelOf(userId: number): WelcomeLevel {
    if (userId === this.#deps.ownerId) {
      return "owner";
    }
    const access = this.#deps.access();
    return access.dmUsers.has(userId) || access.groupUsers.has(userId) ? "allowed" : "stranger";
  }

  #underRate(chatId: number, max: number, now: number): boolean {
    const times = (this.#rate.get(chatId) ?? []).filter((t) => now - t < 60_000);
    if (times.length >= max) {
      this.#rate.set(chatId, times);
      return false;
    }
    times.push(now);
    this.#rate.set(chatId, times);
    return true;
  }

  #forgetOld(now: number): void {
    for (const [key, at] of this.#recent) {
      if (now - at >= DEDUPE_MS) {
        this.#recent.delete(key);
      }
    }
  }

  async #postFromSettings(
    answer: WelcomeAnswer,
    values: WelcomeValues,
    where: {
      chatId: number;
      threadId?: number;
      visibility: WelcomeVisibility;
      retentionMs?: number;
    },
    userId: number,
  ): Promise<boolean> {
    const text =
      answer.text === undefined ? undefined : renderWelcome(answer.text, answer.format, values);
    let photos: string[] = [];
    if (answer.photos.length > 0) {
      if (answer.photoMode === "album" && where.visibility === "public") {
        photos = answer.photos;
      } else {
        // One picture per welcome, in turn (Telegram has no ephemeral albums).
        const turn = this.#turn.get(where.chatId) ?? 0;
        this.#turn.set(where.chatId, turn + 1);
        photos = [answer.photos[turn % answer.photos.length] as string];
      }
    }
    try {
      await this.#send(
        {
          chatId: where.chatId,
          ...(where.threadId !== undefined && { threadId: where.threadId }),
          ...(where.visibility === "ephemeral" && { ephemeralTo: userId }),
          ...(text !== undefined && { text }),
          photos,
          by: "switchboard",
        },
        where.retentionMs,
      );
    } catch (error) {
      this.#deps.log(
        `welcome: posting in chat ${where.chatId} failed: ${(error as Error).message}`,
      );
      return false;
    }
    this.#deps.store.noteWelcomed(where.chatId, userId, this.#now());
    return true;
  }

  /** A helper's welcome didn't come: the level's text from settings instead, if it has one. */
  async #fallback(welcomeId: number, why: string): Promise<void> {
    const pending = this.#pending.get(welcomeId);
    if (pending === undefined) {
      return;
    }
    this.#pending.delete(welcomeId);
    clearTimeout(pending.timer);
    const chatId = pending.event.chatId;
    if (this.#stopped) {
      return;
    }
    if (pending.answer.text === undefined) {
      this.#deps.log(
        `welcome: no welcome in chat ${chatId}: ${why}, and no text is set to fall back on`,
      );
      return;
    }
    this.#deps.log(`welcome: posting the settings' text in chat ${chatId}: ${why}`);
    await this.#postFromSettings(
      { ...pending.answer, route: "deterministic" },
      pending.values,
      {
        chatId,
        ...(pending.threadId !== undefined && { threadId: pending.threadId }),
        visibility: pending.visibility,
        ...(pending.retentionMs !== undefined && { retentionMs: pending.retentionMs }),
      },
      pending.event.joiner.id,
    );
  }

  async #send(post: WelcomePost, retentionMs: number | undefined): Promise<number[]> {
    const ids = await this.#deps.post(post);
    // Ephemeral messages expire by themselves; public ones are deleted when their time is up.
    if (retentionMs !== undefined && post.ephemeralTo === undefined) {
      const at = this.#now() + retentionMs;
      for (const id of ids) {
        this.#deps.store.scheduleDelete(post.chatId, id, at);
      }
      this.#armDeletes();
    }
    return ids;
  }

  #armDeletes(): void {
    if (this.#stopped) {
      return;
    }
    if (this.#deleteTimer !== undefined) {
      clearTimeout(this.#deleteTimer);
      this.#deleteTimer = undefined;
    }
    const next = this.#deps.store.nextDelete();
    if (next === undefined) {
      return;
    }
    const delay = Math.max(0, next - this.#now());
    this.#deleteTimer = setTimeout(() => {
      this.#deleteTimer = undefined;
      void this.#deleteDue();
    }, delay);
    this.#deleteTimer.unref?.();
  }

  async #deleteDue(): Promise<void> {
    const due = this.#deps.store.dueDeletes(this.#now());
    for (const item of due) {
      try {
        await this.#deps.deleteMessage(item.chatId, item.messageId);
      } catch (error) {
        // Gone already, or too old to delete: either way nothing more to do.
        this.#deps.log(
          `welcome: deleting welcome #${item.messageId} in chat ${item.chatId} failed: ${(error as Error).message}`,
        );
      }
      this.#deps.store.dropDelete(item.chatId, item.messageId);
    }
    this.#armDeletes();
  }
}

/** The placeholder values for a joiner. */
export function welcomeValues(
  joiner: WelcomeJoiner,
  group: string | undefined,
  source?: JoinSource,
): WelcomeValues {
  const name =
    [joiner.firstName, joiner.lastName]
      .filter((part) => part !== undefined && part !== "")
      .join(" ") || (joiner.username !== undefined ? `@${joiner.username}` : `user ${joiner.id}`);
  return {
    name,
    first_name: joiner.firstName ?? name,
    last_name: joiner.lastName ?? "",
    username: joiner.username !== undefined ? `@${joiner.username}` : name,
    group: group ?? "the group",
    added_by:
      source?.kind === "added" && source.by !== undefined
        ? (source.by.name ?? (source.by.username !== undefined ? `@${source.by.username}` : ""))
        : "",
    link_name: source?.link?.name ?? "",
  };
}
