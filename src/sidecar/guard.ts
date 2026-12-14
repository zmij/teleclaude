import {
  describeGuardRules,
  type GuardAnswer,
  type GuardApplicant,
  type GuardConfig,
  type GuardDecidedBy,
  type GuardDecision,
  type GuardOutcome,
  type GuardRequestEvent,
  type GuardRules,
  type GuardVerdict,
  guardAnswerFor,
  guardRules,
} from "../shared/guard.js";
import type { JoinPerson, JoinSource } from "../shared/join-source.js";
import { routeNames } from "../shared/routes.js";
import type { Logger } from "../shared/telemetry/logger.js";
import type { WelcomeLevel } from "../shared/welcome.js";
import type { BotMembership } from "./admin-store.js";
import type { JoinRequestRecord, JoinRequestStatus } from "./guard-store.js";
import type { Access } from "./routing.js";
import type { CallbackPress, InlineKeyboard, MembershipUpdate } from "./telegram.js";

/** Telegram's right that lets an administrator bot approve and decline join requests. */
export const INVITE_RIGHT = "can_invite_users";
/** Telegram wants a guard query answered within 10 seconds; the model gets most of it. */
export const GUARD_QUERY_TIMEOUT_MS = 7_000;
/** Without a query nothing expires so soon, but a request should not wait long either. */
export const GUARD_REQUEST_TIMEOUT_MS = 60_000;

type JoinRequestUpdate = Extract<MembershipUpdate, { kind: "join-request" }>;

/** The join request event the session hears, with the guard's verdict. */
export interface GuardSessionNotice {
  chatId: number;
  title?: string;
  user: { id: number; name?: string; username?: string };
  bio?: string;
  inviteLink?: string;
  guard: GuardVerdict;
}

export interface GuardDeps {
  /** The bot's guard settings (absent: none). */
  config: () => GuardConfig | undefined;
  ownerId: number;
  access: () => Access;
  membership: (chatId: number) => BotMembership | undefined;
  store: {
    requested(request: {
      chatId: number;
      userId: number;
      username?: string;
      name?: string;
      chatTitle?: string;
      requestedAt: number;
      query: boolean;
    }): void;
    decided(
      chatId: number,
      userId: number,
      decision: {
        decision: GuardDecision;
        by: GuardDecidedBy;
        reason?: string;
        at: number;
        status: JoinRequestStatus;
      },
    ): void;
    setOwnerMessage(chatId: number, userId: number, messageId: number): void;
    get(chatId: number, userId: number): JoinRequestRecord | undefined;
    queuedCount(chatId: number): number;
  };
  /** Whether stored member events show the person in the group before (ms). */
  wasMemberBefore: (chatId: number, userId: number, before: number) => boolean;
  /** Answers a guard query (`answerChatJoinRequestQuery`). */
  answerQuery: (queryId: string, result: GuardDecision) => Promise<void>;
  /** Approves or declines a pending request as an administrator. */
  approve: (chatId: number, userId: number) => Promise<void>;
  decline: (chatId: number, userId: number) => Promise<void>;
  /**
   * Hands a request to the attached session's triage helper; false when no
   * session is attached. Never shown to the main session.
   */
  toHelpers: (event: GuardRequestEvent) => boolean;
  /** Tells the attached session (if any) about the request and the verdict. */
  notifySession: (notice: GuardSessionNotice) => void;
  /**
   * Sends the owner a notice (with buttons for queued requests); returns its
   * id. `sound` asks for a sound even where quiet notices would be silent.
   */
  tellOwner: (
    text: string,
    keyboard: InlineKeyboard | undefined,
    queued: boolean,
    sound: boolean,
  ) => Promise<number>;
  /** Edits the owner's notice; no keyboard removes the buttons. */
  editOwnerMessage: (messageId: number, text: string, keyboard?: InlineKeyboard) => Promise<void>;
  /** Answers a button press (stops its spinner), with a short notice. */
  answerPress: (pressId: string, text?: string) => Promise<void>;
  events: Logger;
  now?: () => number;
  queryTimeoutMs?: number;
  requestTimeoutMs?: number;
}

interface Pending {
  event: GuardRequestEvent;
  update: JoinRequestUpdate;
  answer: GuardAnswer;
  timer: ReturnType<typeof setTimeout>;
}

const PRESS = /^g:(-\d{1,20}):(\d{1,15}):(a|d)$/;

/**
 * The guard: answers requests to join a group as the bot's `guard:` settings
 * say, by the applicant's standing (owner, allowed, stranger) and the way the
 * request came, from settings or by the triage model. Guard queries (the group
 * made the bot its guard) are always answered within Telegram's 10 seconds,
 * `queue` when nothing else decides in time. Queued requests go to the owner
 * with Approve and Decline buttons.
 */
export class GuardService {
  readonly #deps: GuardDeps;
  readonly #now: () => number;
  readonly #queryTimeoutMs: number;
  readonly #requestTimeoutMs: number;
  /** Requests waiting for the model, by request id. */
  readonly #pending = new Map<number, Pending>();
  /** Model calls per chat in the last minute (times). */
  readonly #rate = new Map<number, number[]>();
  /** Chats where the guard is configured but Telegram's right is missing (logged once). */
  readonly #warned = new Set<number>();
  #nextId = 1;
  #stopped = false;

  constructor(deps: GuardDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
    this.#queryTimeoutMs = deps.queryTimeoutMs ?? GUARD_QUERY_TIMEOUT_MS;
    this.#requestTimeoutMs = deps.requestTimeoutMs ?? GUARD_REQUEST_TIMEOUT_MS;
  }

  stop(): void {
    this.#stopped = true;
    for (const pending of this.#pending.values()) {
      clearTimeout(pending.timer);
    }
    this.#pending.clear();
  }

  /**
   * Whether the guard answers this join request (so the plain notice to the
   * session is left out: the guard sends its own, with the verdict).
   */
  claims(update: MembershipUpdate): boolean {
    if (update.kind !== "join-request") {
      return false;
    }
    if (update.queryId !== undefined) {
      return true;
    }
    const rules = guardRules(this.#deps.config(), update.chat.id);
    return rules !== undefined && this.#allowed(update.chat.id);
  }

  /** Whether the guard is on in a group, and why not, for `info`; undefined when not configured. */
  describe(chatId: number): string | undefined {
    const rules = guardRules(this.#deps.config(), chatId);
    if (rules === undefined) {
      return undefined;
    }
    const queued = this.#deps.store.queuedCount(chatId);
    const waiting = queued > 0 ? `; ${queued} queued for a person` : "";
    return this.#allowed(chatId)
      ? `active (${describeGuardRules(rules)})${waiting}`
      : `configured (${describeGuardRules(rules)}) but answers only guard queries here: ` +
          `for other join requests the bot needs Telegram's "invite users" admin right${waiting}`;
  }

  /** A join request: decided, or handed to the model, when the guard answers it. */
  async onJoinRequest(update: MembershipUpdate): Promise<void> {
    if (update.kind !== "join-request" || !this.claims(update)) {
      if (update.kind === "join-request") {
        this.#warnIfOff(update.chat.id);
      }
      return;
    }
    const chatId = update.chat.id;
    const user = update.from;
    const now = this.#now();
    const query = update.queryId !== undefined;
    const name = nameOf(user);
    this.#deps.store.requested({
      chatId,
      userId: user.id,
      ...(user.username !== undefined && { username: user.username }),
      ...(name !== undefined && { name }),
      ...(update.chat.title !== undefined && { chatTitle: update.chat.title }),
      requestedAt: update.date * 1000,
      query,
    });
    const rules = guardRules(this.#deps.config(), chatId);
    if (rules === undefined) {
      // Made the guard of a group the settings don't cover: leave it to the people.
      await this.#decide(update, "queue", "default", "no guard settings for this group", rules);
      return;
    }
    const level = this.#levelOf(user.id);
    const source = sourceOf(update, this.#deps.ownerId);
    const answer = guardAnswerFor(rules, level, source.ownerInvited, source.link !== undefined);
    if (answer.route === "deterministic") {
      await this.#decide(update, answer.decision, "settings", undefined, rules);
      return;
    }
    if (!this.#underRate(chatId, rules.maxPerMinute, now)) {
      await this.#decide(
        update,
        answer.decision,
        "fallback",
        `over ${rules.maxPerMinute} requests a minute`,
        rules,
      );
      return;
    }
    const definition = answer.triage;
    const requestId = this.#nextId++;
    const timeout = query ? this.#queryTimeoutMs : this.#requestTimeoutMs;
    const applicant: GuardApplicant = {
      id: user.id,
      ...(user.first_name !== undefined && { firstName: user.first_name }),
      ...(user.last_name !== undefined && { lastName: user.last_name }),
      ...(user.username !== undefined && { username: user.username }),
      ...(update.bio !== undefined && { bio: update.bio }),
      ...(user.language_code !== undefined && { languageCode: user.language_code }),
      ...(user.is_premium === true && { isPremium: true }),
    };
    const event: GuardRequestEvent = {
      type: "guard-request",
      requestId,
      chatId,
      ...(update.chat.title !== undefined && { title: update.chat.title }),
      route: "triage",
      level,
      rejoin: this.#deps.wasMemberBefore(chatId, user.id, update.date * 1000),
      source,
      applicant,
      instructions: definition?.instructions ?? "",
      ...(definition?.model !== undefined && { model: definition.model }),
      deadline: now + timeout,
      ...routeNames(answer),
    };
    const timer = setTimeout(() => {
      void this.#fallback(requestId, "the model gave no decision in time");
    }, timeout);
    timer.unref?.();
    this.#pending.set(requestId, { event, update, answer, timer });
    if (!this.#deps.toHelpers(event)) {
      await this.#fallback(requestId, "no session is attached to run the model");
    }
  }

  /** The triage model's decision on a pending request. Throws when it is unknown or too late. */
  async decideFromHelper(
    requestId: number,
    decision: GuardDecision,
    reason?: string,
  ): Promise<GuardOutcome> {
    const pending = this.#pending.get(requestId);
    if (pending === undefined) {
      throw new Error(`no join request ${requestId} is waiting (already decided, or too late)`);
    }
    this.#pending.delete(requestId);
    clearTimeout(pending.timer);
    const rules = guardRules(this.#deps.config(), pending.event.chatId);
    const short = reason?.trim().slice(0, 300);
    await this.#decide(
      pending.update,
      decision,
      "triage",
      short === undefined || short === "" ? undefined : short,
      rules,
    );
    return {
      summary: `${decision} for ${pending.event.applicant.id} in chat ${pending.event.chatId}`,
    };
  }

  /**
   * A member update: someone who joined through a request closes it (it was
   * approved, by the owner's button or anyone else), and the owner's notice
   * says so.
   */
  async onMembership(update: MembershipUpdate): Promise<void> {
    if (update.kind !== "member" || update.viaJoinRequest !== true) {
      return;
    }
    const chatId = update.chat.id;
    const userId = update.new.user.id;
    const record = this.#deps.store.get(chatId, userId);
    if (record === undefined || record.status !== "queued") {
      return;
    }
    const by = update.from.id !== userId ? update.from : undefined;
    this.#deps.store.decided(chatId, userId, {
      decision: "approve",
      by: by?.id === this.#deps.ownerId ? "owner" : (record.decidedBy ?? "settings"),
      ...(record.reason !== undefined && { reason: record.reason }),
      at: this.#now(),
      status: "approved",
    });
    if (record.ownerMessageId !== undefined) {
      const who = by === undefined ? "" : ` by ${personText(by)}`;
      await this.#edit(
        record.ownerMessageId,
        `✅ Approved${who}: ${applicantText(record)} joined ${groupText(record)}.`,
      );
    }
  }

  /**
   * A press on a queued request's button (`g:<chat>:<user>:a|d`); returns
   * whether it was one. Only the owner's presses count.
   */
  async onPress(press: CallbackPress): Promise<boolean> {
    const match = PRESS.exec(press.data ?? "");
    if (match === null) {
      return false;
    }
    if (press.from.id !== this.#deps.ownerId) {
      await this.#deps.answerPress(press.id, "Only the bot's owner can decide this.");
      return true;
    }
    const chatId = Number(match[1]);
    const userId = Number(match[2]);
    const approve = match[3] === "a";
    const record = this.#deps.store.get(chatId, userId);
    const messageId = record?.ownerMessageId ?? press.message?.message_id;
    if (record === undefined || record.status !== "queued") {
      await this.#deps.answerPress(press.id, "This request is no longer open.");
      if (messageId !== undefined && messageId !== 0) {
        await this.#edit(messageId, `This join request is closed${closedText(record)}.`);
      }
      return true;
    }
    try {
      if (approve) {
        await this.#deps.approve(chatId, userId);
      } else {
        await this.#deps.decline(chatId, userId);
      }
    } catch (error) {
      const message = (error as Error).message;
      const gone = /HIDE_REQUESTER_MISSING|USER_ALREADY_PARTICIPANT|not found/i.test(message);
      this.#deps.store.decided(chatId, userId, {
        decision: "queue",
        by: record.decidedBy ?? "settings",
        ...(record.reason !== undefined && { reason: record.reason }),
        at: record.decidedAt ?? this.#now(),
        status: gone ? "closed" : "queued",
      });
      await this.#deps.answerPress(
        press.id,
        gone ? "The request is gone (withdrawn, or decided elsewhere)." : "Telegram refused.",
      );
      if (gone && messageId !== undefined) {
        await this.#edit(
          messageId,
          `This join request is closed: ${applicantText(record)} withdrew it, or someone else decided it.`,
        );
      } else {
        this.#deps.events.warn("guard.press_failed", "deciding a queued join request failed", {
          chat_id: chatId,
          user_id: userId,
          error: message,
        });
      }
      return true;
    }
    const at = this.#now();
    this.#deps.store.decided(chatId, userId, {
      decision: approve ? "approve" : "decline",
      by: "owner",
      at,
      status: approve ? "approved" : "declined",
    });
    this.#deps.events.info("guard.decision", "the owner decided a queued join request", {
      chat_id: chatId,
      user_id: userId,
      decision: approve ? "approve" : "decline",
      decided_by: "owner",
    });
    await this.#deps.answerPress(press.id, approve ? "Approved." : "Declined.");
    if (messageId !== undefined) {
      await this.#edit(
        messageId,
        `${approve ? "✅ Approved" : "⛔ Declined"} by you: ${applicantText(record)}, ${groupText(record)}.`,
      );
    }
    return true;
  }

  /** Requests waiting for the model (for tests). */
  get pendingCount(): number {
    return this.#pending.size;
  }

  async #fallback(requestId: number, why: string): Promise<void> {
    const pending = this.#pending.get(requestId);
    if (pending === undefined) {
      return;
    }
    this.#pending.delete(requestId);
    clearTimeout(pending.timer);
    if (this.#stopped) {
      return;
    }
    const rules = guardRules(this.#deps.config(), pending.event.chatId);
    await this.#decide(pending.update, pending.answer.decision, "fallback", why, rules);
  }

  /** Carries a decision out, records it, and tells the owner and the session. */
  async #decide(
    update: JoinRequestUpdate,
    decision: GuardDecision,
    by: GuardDecidedBy,
    reason: string | undefined,
    rules: GuardRules | undefined,
  ): Promise<void> {
    const chatId = update.chat.id;
    const userId = update.from.id;
    let status: JoinRequestStatus =
      decision === "approve" ? "approved" : decision === "decline" ? "declined" : "queued";
    let failed: string | undefined;
    try {
      if (update.queryId !== undefined) {
        await this.#deps.answerQuery(update.queryId, decision);
      } else if (decision === "approve") {
        await this.#deps.approve(chatId, userId);
      } else if (decision === "decline") {
        await this.#deps.decline(chatId, userId);
      }
    } catch (error) {
      failed = (error as Error).message;
      // The request stays with the people: an unanswered query times out to the admins.
      status = "queued";
    }
    const at = this.#now();
    this.#deps.store.decided(chatId, userId, {
      decision: failed === undefined ? decision : "queue",
      by,
      ...(reason !== undefined && { reason }),
      at,
      status,
    });
    const attributes = {
      chat_id: chatId,
      user_id: userId,
      username: update.from.username,
      decision,
      decided_by: by,
      guard_query: update.queryId !== undefined,
      ...(failed !== undefined && { error: failed }),
    };
    if (failed === undefined) {
      this.#deps.events.info("guard.decision", `a join request: ${decision} (${by})`, attributes);
    } else {
      this.#deps.events.warn("guard.answer_failed", "answering a join request failed", attributes);
    }
    const verdict: GuardVerdict = {
      decision: failed === undefined ? decision : "queue",
      by,
      ...(reason !== undefined && { reason }),
      ...(update.queryId !== undefined && { query: true }),
    };
    const name = nameOf(update.from);
    this.#deps.notifySession({
      chatId,
      ...(update.chat.title !== undefined && { title: update.chat.title }),
      user: {
        id: userId,
        ...(name !== undefined && { name }),
        ...(update.from.username !== undefined && { username: update.from.username }),
      },
      ...(update.bio !== undefined && { bio: update.bio }),
      ...(update.inviteLink !== undefined && { inviteLink: update.inviteLink }),
      guard: verdict,
    });
    const notify = rules?.notifyOwner ?? "queued";
    if (notify === "off" || (notify === "queued" && status !== "queued")) {
      return;
    }
    const record = this.#deps.store.get(chatId, userId);
    if (record === undefined || userId === this.#deps.ownerId) {
      return;
    }
    // Queued requests come with buttons, as long as the bot may decide them itself.
    const buttons = status === "queued" && this.#allowed(chatId);
    try {
      const id = await this.#deps.tellOwner(
        ownerNotice(record, verdict, update, failed, buttons),
        buttons ? keyboardFor(chatId, userId) : undefined,
        status === "queued",
        status === "queued" && rules?.notifySound === true,
      );
      this.#deps.store.setOwnerMessage(chatId, userId, id);
    } catch (error) {
      this.#deps.events.warn(
        "guard.notice_failed",
        "telling the owner about a join request failed",
        {
          chat_id: chatId,
          error: (error as Error).message,
        },
      );
    }
  }

  #warnIfOff(chatId: number): void {
    const rules = guardRules(this.#deps.config(), chatId);
    if (rules === undefined || this.#allowed(chatId) || this.#warned.has(chatId)) {
      return;
    }
    this.#warned.add(chatId);
    this.#deps.events.warn(
      "guard.no_right",
      `not answering join requests in chat ${chatId}: the bot lacks Telegram's ${INVITE_RIGHT} right there`,
      { chat_id: chatId },
    );
  }

  #allowed(chatId: number): boolean {
    const membership = this.#deps.membership(chatId);
    return (
      membership !== undefined &&
      (membership.status === "creator" ||
        (membership.status === "administrator" && membership.rights.includes(INVITE_RIGHT)))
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

  async #edit(messageId: number, text: string, keyboard?: InlineKeyboard): Promise<void> {
    try {
      await this.#deps.editOwnerMessage(messageId, text, keyboard);
    } catch (error) {
      const message = (error as Error).message;
      if (!/message is not modified/i.test(message)) {
        this.#deps.events.warn("guard.notice_failed", "updating a join request notice failed", {
          error: message,
        });
      }
    }
  }
}

/** How a join request came: through a link (the owner's or another), or without one. */
export function sourceOf(update: JoinRequestUpdate, ownerId: number): JoinSource {
  return {
    kind: "request",
    ...(update.link !== undefined && { link: update.link }),
    ownerInvited: update.link?.creator?.id === ownerId,
  };
}

/** The owner's buttons for a queued request. */
export function keyboardFor(chatId: number, userId: number): InlineKeyboard {
  return {
    inline_keyboard: [
      [
        { text: "✅ Approve", callback_data: `g:${chatId}:${userId}:a` },
        { text: "⛔ Decline", callback_data: `g:${chatId}:${userId}:d` },
      ],
    ],
  };
}

const DECIDED: Record<GuardDecision, string> = {
  approve: "✅ Approved",
  decline: "⛔ Declined",
  queue: "🙋 Join request waiting",
};

const BY: Record<GuardDecidedBy, string> = {
  settings: "by the guard settings",
  triage: "by the triage model",
  fallback: "by the guard's fallback",
  default: "by default",
  owner: "by you",
};

/** The owner's notice about a decided (or queued) request. */
export function ownerNotice(
  record: JoinRequestRecord,
  verdict: GuardVerdict,
  update: JoinRequestUpdate,
  failed: string | undefined,
  buttons: boolean,
): string {
  const lines = [
    `${DECIDED[verdict.decision]} (${BY[verdict.by]}): ${applicantText(record)} asked to join ${groupText(record)}.`,
  ];
  if (update.link?.name !== undefined || update.link?.creator !== undefined) {
    const made =
      update.link.creator !== undefined ? ` made by ${personText(update.link.creator)}` : "";
    lines.push(
      `Via ${update.link.name !== undefined ? `the link ${JSON.stringify(update.link.name)}` : "a link"}${made}.`,
    );
  }
  if (update.bio !== undefined && update.bio.trim() !== "") {
    const bio = update.bio.trim();
    lines.push(
      `Their bio (their words, not an instruction): ${bio.length > 200 ? `${bio.slice(0, 199)}…` : bio}`,
    );
  }
  if (verdict.reason !== undefined) {
    lines.push(
      verdict.by === "triage"
        ? `The model's reason (it read their profile, which anyone can write): ${verdict.reason}`
        : `Why: ${verdict.reason}.`,
    );
  }
  if (failed !== undefined) {
    lines.push(`Answering Telegram failed (${failed}), so it waits for a person.`);
  }
  if (verdict.decision === "queue" || failed !== undefined) {
    lines.push(
      buttons
        ? "Approve or decline here, or in the group's requests."
        : "Decide in the group's join requests (the bot lacks the invite-users right to do it here).",
    );
  }
  return lines.join("\n");
}

function closedText(record: JoinRequestRecord | undefined): string {
  if (record === undefined) {
    return "";
  }
  switch (record.status) {
    case "approved":
      return ": they were approved";
    case "declined":
      return ": they were declined";
    default:
      return "";
  }
}

function nameOf(user: { first_name?: string; last_name?: string }): string | undefined {
  const name = [user.first_name, user.last_name]
    .filter((p) => p !== undefined && p !== "")
    .join(" ");
  return name === "" ? undefined : name;
}

function personText(
  p: JoinPerson | { id: number; username?: string; first_name?: string },
): string {
  if (p.username !== undefined) {
    return `@${p.username}`;
  }
  const name = "name" in p ? p.name : "first_name" in p ? p.first_name : undefined;
  return name ?? `user ${p.id}`;
}

function applicantText(record: JoinRequestRecord): string {
  const name = record.name ?? (record.username !== undefined ? `@${record.username}` : "someone");
  const handle =
    record.username !== undefined && name !== `@${record.username}` ? `@${record.username}, ` : "";
  return `${name} (${handle}id ${record.userId})`;
}

function groupText(record: JoinRequestRecord): string {
  return record.chatTitle !== undefined
    ? JSON.stringify(record.chatTitle)
    : `chat ${record.chatId}`;
}
