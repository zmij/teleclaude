/**
 * Blocking and reporting a secretary chat's other side through the owner's own login, for the
 * owner's press on a spam flag's ⛔ Block and report
 * (docs/design/spam-filter.md#part-3-blocking-and-reporting-in-secretary-mode).
 *
 * The switchboard decides, not the extension: the press is checked against the core's own record
 * of the callback query (its id, its presser, its time), and refused when it isn't the owner's,
 * is older than {@link PRESS_MAX_AGE_MS}, or was used already: one request per press. The chat
 * must be a person's private chat with the owner whose other side secretary mode's record shows
 * writing among the flagged messages, never the owner's or the bot's. The bot's envoy account
 * (`envoy: { account }`) must be linked, logged in as the bot's owner. Then one
 * `envoy-peer-action` goes on the account's link, recorded where the admin tools record actions
 * (`admin_actions`), and its answer (`account-peer-action`) finishes the record. Nothing waits
 * in a queue: a link that closes before the answer fails the request, and the press can be made
 * again. No session command or ctl verb reaches this: only `sdk.envoy.peerAction`, with the
 * press being handled; `sdk.envoy.autoBlock`, the owner's standing word
 * (`actions.sure-spam: auto`) for spam the filter and the model agree on: a report and a block
 * only, never of someone with access to the bot, the owner or the bot, checked here as well; and
 * `sdk.envoy.sessionAction`, a tool call of a session holding the secretary role, which the host
 * checks is the call being handled: a report and a block, recorded as that session's.
 */

import { randomUUID } from "node:crypto";
import type {
  EnvoyPeerAction,
  EnvoyPeerOutcome,
  EnvoySessionAction,
  EnvoyStanding,
} from "../extension-sdk/index.js";
import type { AdminAction } from "../shared/admin.js";
import { describeAction } from "../shared/admin.js";
import {
  type AccountState,
  type EnvoyLinkEvent,
  orderPeerActions,
  type PeerActionResult,
} from "../shared/envoy.js";
import type { Logger } from "../shared/telemetry/logger.js";
import type { Tracer } from "../shared/telemetry/traces.js";
import type { AdminStore } from "./admin-store.js";
import type { ModerationSecretaryDeps } from "./moderation.js";

/**
 * How old a press may be when its block and report is asked: the design's "a few minutes". A
 * press is only taken while its handler runs, so this bounds a slow handler, not the owner.
 */
export const PRESS_MAX_AGE_MS = 5 * 60_000;

/** The core's record of a callback query, taken before the extension saw the press. */
export interface PressRecord {
  /** The callback query's id. */
  id: string;
  /** Who pressed, as Telegram said. */
  userId: number;
  /** When the switchboard got it (ms). */
  at: number;
}

export interface EnvoyPeerActionsDeps {
  ownerId: number;
  botId: number;
  /** The envoy account the bot's config binds (`envoy.account`); none: none. */
  account: () => Promise<string | undefined>;
  /** The account's link as the switchboard knows it (`server.envoyLink`). */
  link: (account: string) => { linked: boolean; state?: AccountState; userId?: number } | undefined;
  /** Pushes an event on the account's link; false when it isn't linked. */
  send: (account: string, event: EnvoyLinkEvent) => boolean;
  /** Secretary mode's record and connection; none: refused. */
  secretary?: Pick<ModerationSecretaryDeps, "connection" | "messages"> & {
    /** The chat's other side's username as the record keeps it, for the envoy's one lookup. */
    username?: (connectionId: string, chatId: number) => string | undefined;
    /** Whether the chat's other side ever wrote in it, as the record keeps it (a session's call). */
    wrote?: (connectionId: string, chatId: number) => boolean;
    /**
     * The id of the other side's latest message in the chat, as the record keeps it: the
     * message the envoy looks the user up by when a session's call names none of theirs.
     */
    latestIncomingId?: (connectionId: string, chatId: number) => number | undefined;
  };
  admin: Pick<AdminStore, "recordAction" | "finishAction">;
  /** Whether a person has access to the bot now: an automatic block never takes them. */
  hasAccess?: (userId: number) => boolean;
  events: Pick<Logger, "info" | "warn">;
  tracer?: Tracer;
  now?: () => number;
  /** A request's id (tests fix it). */
  newId?: () => string;
}

class Refused extends Error {
  constructor(
    message: string,
    readonly login?: string,
  ) {
    super(message);
  }
}

/** Why the owner's login can't act now, in words for the flag. */
export function loginWhy(state: string | undefined, until?: number): string {
  switch (state) {
    case "logged-out":
    case undefined:
      return "your account isn't logged in through the envoy: /envoy to log in";
    case "revoked":
      return "your account's login was revoked: /envoy to log in again";
    case "deactivated":
      return "your Telegram account is deleted";
    case "frozen":
      return "Telegram froze your account (read-only)";
    case "flood-wait":
      return `Telegram asked your account to wait${until === undefined ? "" : ` until ${new Date(until).toISOString().slice(11, 16)} UTC`}`;
    case "unavailable":
      return "the envoy can't run your account now (teleclaude envoy status says why)";
    default:
      return `your account is ${state}`;
  }
}

/** A result's words for the record and the log (codes only, never a message's text). */
function resultWords(result: PeerActionResult): string {
  const how = result.method === undefined ? "" : ` (${result.method})`;
  return result.outcome === "done"
    ? `${result.action} done${how}`
    : `${result.action} ${result.outcome}${result.code === undefined ? "" : `: ${result.code}`}`;
}

/** Checks an extension's block and report at the boundary. Throws on a malformed one. */
export function parseEnvoyPeerAction(value: unknown): EnvoyPeerAction {
  if (value === null || typeof value !== "object") {
    throw new Error("a block and report must be an object");
  }
  const r = value as Record<string, unknown>;
  if (typeof r.chatId !== "number" || !Number.isSafeInteger(r.chatId) || r.chatId <= 0) {
    throw new Error("a block and report needs a private chat's user id");
  }
  const ids = r.messageIds;
  if (
    !Array.isArray(ids) ||
    ids.length === 0 ||
    ids.length > 100 ||
    !ids.every((id) => Number.isSafeInteger(id) && (id as number) > 0)
  ) {
    throw new Error("messageIds must be 1-100 message ids");
  }
  const actions = orderPeerActions(r.actions);
  if (actions === undefined) {
    throw new Error(
      "actions must be report-spam, block, delete-history or unblock, each once (block and unblock not together)",
    );
  }
  if (r.revoke !== undefined && typeof r.revoke !== "boolean") {
    throw new Error("revoke must be true or false");
  }
  return {
    chatId: r.chatId,
    messageIds: [...new Set(ids as number[])],
    actions,
    ...(r.revoke === true && { revoke: true }),
  };
}

/** A session's call (`sdk.envoy.sessionAction`): who called, for the record and the log. */
export interface SessionCaller {
  identity: string;
  name?: string;
}

/** Who asks: the owner's press, the owner's setting (`auto`), or a secretary session's call. */
type Asker =
  | { kind: "press"; press: PressRecord }
  | { kind: "auto" }
  | { kind: "session"; session: SessionCaller };

/** Checks a session's report and block at the boundary. Throws on a malformed one. */
export function parseEnvoySessionAction(value: unknown): EnvoySessionAction {
  if (value === null || typeof value !== "object") {
    throw new Error("a report and block must be an object");
  }
  const r = value as Record<string, unknown>;
  if (typeof r.chatId !== "number" || !Number.isSafeInteger(r.chatId) || r.chatId <= 0) {
    throw new Error("a report and block needs a private chat's user id");
  }
  const actions = orderPeerActions(r.actions);
  if (actions === undefined || !actions.every((a) => a === "report-spam" || a === "block")) {
    throw new Error("actions must be report-spam, block or both, each once");
  }
  const ids = r.messageIds;
  if (
    ids !== undefined &&
    (!Array.isArray(ids) ||
      ids.length > 100 ||
      !ids.every((id) => Number.isSafeInteger(id) && (id as number) > 0))
  ) {
    throw new Error("messageIds must be up to 100 message ids");
  }
  return {
    chatId: r.chatId,
    actions: actions as EnvoySessionAction["actions"],
    ...(Array.isArray(ids) && ids.length > 0 && { messageIds: [...new Set(ids as number[])] }),
  };
}

export class EnvoyPeerActions {
  readonly #deps: EnvoyPeerActionsDeps;
  /** The presses a request went for (their callback query ids), until they are too old anyway. */
  readonly #used = new Map<string, number>();
  readonly #pending = new Map<
    string,
    {
      account: string;
      resolve: (answer: { results: PeerActionResult[]; error?: string }) => void;
      reject: (error: Error) => void;
    }
  >();

  constructor(deps: EnvoyPeerActionsDeps) {
    this.#deps = deps;
  }

  #now(): number {
    return (this.#deps.now ?? Date.now)();
  }

  /** The owner's login as the bot uses it now (`sdk.envoy.status`). */
  async status(): Promise<EnvoyStanding> {
    const account = await this.#deps.account();
    if (account === undefined) {
      return { linked: false };
    }
    const link = this.#deps.link(account);
    return {
      account,
      linked: link?.linked === true && link.userId === this.#deps.ownerId,
      ...(link?.state !== undefined && { state: link.state.state }),
      ...(link?.state?.until !== undefined && { until: link.state.until }),
    };
  }

  /** Carries out an extension's block and report for a press the core recorded. */
  act(extension: string, press: PressRecord, value: unknown): Promise<EnvoyPeerOutcome> {
    return this.#guarded(extension, { kind: "press", press }, value);
  }

  /**
   * An automatic report and block of agreed spam (`sdk.envoy.autoBlock`, the owner's
   * `actions.sure-spam: auto`): no press, so only `report-spam` and `block`, and never on
   * someone with access to the bot; otherwise checked as a press is.
   */
  auto(extension: string, value: unknown): Promise<EnvoyPeerOutcome> {
    return this.#guarded(extension, { kind: "auto" }, value);
  }

  /**
   * A report and a block asked by a session holding the secretary role
   * (`sdk.envoy.sessionAction`, a tool call the host checked is being handled): only
   * `report-spam` and `block`, of a secretary chat's other side, recorded as that session's.
   */
  session(extension: string, session: SessionCaller, value: unknown): Promise<EnvoyPeerOutcome> {
    return this.#guarded(extension, { kind: "session", session }, value);
  }

  async #guarded(extension: string, asker: Asker, value: unknown): Promise<EnvoyPeerOutcome> {
    let action: EnvoyPeerAction | EnvoySessionAction | undefined;
    try {
      action =
        asker.kind === "session" ? parseEnvoySessionAction(value) : parseEnvoyPeerAction(value);
      return await this.#act(extension, asker, action);
    } catch (error) {
      if (error instanceof Refused) {
        this.#deps.events.info("envoy.peer_action_refused", "a block and report was refused", {
          extension,
          ...(action !== undefined && { chat_id: action.chatId }),
          ...(asker.kind === "press"
            ? { user_id: asker.press.userId }
            : asker.kind === "session"
              ? { by: "session", session: asker.session.identity }
              : { by: "automatic" }),
          ...(error.login !== undefined && { login: error.login }),
          reason: error.message,
        });
        return {
          status: "refused",
          summary: error.message,
          ...(error.login !== undefined && { login: error.login }),
        };
      }
      throw error;
    }
  }

  async #act(
    extension: string,
    asker: Asker,
    action: EnvoyPeerAction | EnvoySessionAction,
  ): Promise<EnvoyPeerOutcome> {
    const press = asker.kind === "press" ? asker.press : undefined;
    const revoke = "revoke" in action && action.revoke === true;
    const now = this.#now();
    for (const [id, at] of this.#used) {
      if (now - at > PRESS_MAX_AGE_MS) {
        this.#used.delete(id);
      }
    }
    if (press !== undefined) {
      if (press.userId !== this.#deps.ownerId) {
        throw new Refused("only the bot's owner can do this");
      }
      if (now - press.at > PRESS_MAX_AGE_MS) {
        throw new Refused("this press is too old: press the button again");
      }
      if (this.#used.has(press.id)) {
        throw new Refused("this press was answered already");
      }
      // One request per press, whatever comes of it.
      this.#used.set(press.id, press.at);
    } else if (
      asker.kind === "auto" &&
      (!action.actions.every((each) => each === "report-spam" || each === "block") || revoke)
    ) {
      throw new Refused("only a report and a block are ever done without the owner's press");
    }
    const { chatId } = action;
    if (chatId === this.#deps.ownerId || chatId === this.#deps.botId) {
      throw new Refused("the bot and its owner are never blocked or reported");
    }
    if (asker.kind === "auto" && (this.#deps.hasAccess?.(chatId) ?? true)) {
      throw new Refused("someone with access to the bot is never blocked without your press");
    }
    const secretary = this.#deps.secretary;
    const connection = secretary?.connection();
    if (secretary === undefined || connection === undefined) {
      throw new Refused("the bot keeps no record of your private chats (secretary mode)");
    }
    // The other side's messages the action names, as the record keeps them: the newest is the
    // one the envoy looks the user up by if the account's session doesn't know them.
    const named = action.messageIds ?? [];
    const recorded =
      named.length === 0 ? undefined : secretary.messages(connection.id, chatId, named);
    const theirs = named.filter((id) => {
      const message = recorded?.get(id);
      return message?.incoming === true && message.fromId === chatId;
    });
    let messageId: number | undefined;
    if (asker.kind !== "session") {
      if (theirs.length === 0) {
        throw new Refused(
          "none of these messages is the other side's in this chat, as secretary mode's record keeps it",
        );
      }
      messageId = Math.max(...theirs);
    } else if (secretary.wrote?.(connection.id, chatId) !== true) {
      throw new Refused(
        `${chatId} never wrote in a secretary chat, as secretary mode's record keeps it`,
      );
    } else {
      messageId =
        theirs.length > 0
          ? Math.max(...theirs)
          : secretary.latestIncomingId?.(connection.id, chatId);
    }
    const account = await this.#deps.account();
    if (account === undefined) {
      throw new Refused(
        "blocking and reporting need your own Telegram login through the envoy (/envoy)",
        "none",
      );
    }
    const link = this.#deps.link(account);
    if (link === undefined || !link.linked) {
      throw new Refused(
        "the envoy isn't linked to this bot now: is it running? (teleclaude envoy status)",
        "not-linked",
      );
    }
    const state = link.state;
    const waitOver =
      state?.state === "flood-wait" && state.until !== undefined && state.until <= now;
    if (link.userId !== this.#deps.ownerId || (state?.state !== "logged-in" && !waitOver)) {
      throw new Refused(loginWhy(state?.state, state?.until), state?.state ?? "logged-out");
    }
    const username = secretary.username?.(connection.id, chatId);
    const record: AdminAction = {
      kind: "envoy-peer-action",
      actions: [...action.actions],
      ...(revoke && { revoke: true }),
    };
    const requestedBy =
      asker.kind === "press"
        ? `${extension} spam flag, pressed by the owner (secretary mode)`
        : asker.kind === "auto"
          ? `${extension} sure spam, automatically on the owner's setting (secretary mode)`
          : `${extension} tool, called by session ${asker.session.name ?? asker.session.identity} (${asker.session.identity}, secretary role)`;
    const actionId = this.#deps.admin.recordAction(
      chatId,
      record,
      describeAction(record, `user ${chatId}`),
      requestedBy,
      "running",
      now,
    );
    const request = (this.#deps.newId ?? (() => randomUUID().replaceAll("-", "")))();
    const answer = new Promise<{ results: PeerActionResult[]; error?: string }>(
      (resolve, reject) => {
        this.#pending.set(request, { account, resolve, reject });
      },
    );
    const event: EnvoyLinkEvent = {
      type: "envoy-peer-action",
      account,
      request,
      chatId,
      actions: [...action.actions] as Extract<
        EnvoyLinkEvent,
        { type: "envoy-peer-action" }
      >["actions"],
      ...(revoke && { revoke: true }),
      ...(messageId !== undefined && { messageId }),
      ...(username !== undefined && { username }),
      // No press: the request's own id stands for it, and the owner, whose setting or whose
      // secretary session it is.
      by:
        asker.kind === "press"
          ? { press: asker.press.id, userId: asker.press.userId }
          : {
              press: `${asker.kind === "auto" ? "auto" : "session"}-${request}`,
              userId: this.#deps.ownerId,
            },
    };
    const tracer = this.#deps.tracer;
    const span = tracer?.start("envoy peer action", {
      kind: "producer",
      attributes: {
        "teleclaude.envoy.account": account,
        "teleclaude.envoy.peer_action.actions": action.actions.join(","),
        "teleclaude.envoy.peer_action.automatic": asker.kind === "auto",
        "teleclaude.envoy.peer_action.by": asker.kind,
      },
    });
    // Sent in the span: the envoy's span of it is its child.
    const sent =
      span === undefined || tracer === undefined
        ? this.#deps.send(account, event)
        : tracer.run(span, () => this.#deps.send(account, event));
    const finish = (status: string, detail: string, outcome: string): void => {
      this.#deps.admin.finishAction(actionId, status, detail, this.#now());
      span?.setAttribute("teleclaude.outcome", outcome);
      if (outcome !== "done") {
        span?.fail(outcome);
      }
      span?.end();
      this.#deps.events.info("envoy.peer_action", "a block and report went to the envoy", {
        extension,
        chat_id: chatId,
        actions: action.actions.join(","),
        ...(asker.kind === "auto" && { automatic: true }),
        ...(asker.kind === "session" && { by: "session", session: asker.session.identity }),
        outcome,
        detail,
      });
    };
    const again = asker.kind === "session" ? "try again" : "press again";
    if (!sent) {
      this.#pending.delete(request);
      const why = `the envoy isn't linked to this bot now: nothing was done; ${again}`;
      finish("failed", why, "not-linked");
      return { status: "failed", summary: why, actionId };
    }
    let got: { results: PeerActionResult[]; error?: string };
    try {
      got = await answer;
    } catch (error) {
      const why = `${(error as Error).message}: ${again}`;
      finish("failed", why, "link-closed");
      return { status: "failed", summary: why, actionId };
    }
    if (got.error !== undefined) {
      finish("failed", `the envoy refused: ${got.error}`, "refused");
      return { status: "refused", summary: got.error, actionId };
    }
    const detail = got.results.map(resultWords).join("; ");
    const allDone = got.results.length > 0 && got.results.every((r) => r.outcome === "done");
    finish(allDone ? "done" : "failed", detail, allDone ? "done" : "partial");
    return { status: "done", summary: detail, results: got.results, actionId };
  }

  /** The envoy's answer (`account-peer-action`). */
  answered(account: string, request: string, results: PeerActionResult[], error?: string): void {
    const pending = this.#pending.get(request);
    if (pending?.account !== account) {
      return;
    }
    this.#pending.delete(request);
    pending.resolve({ results, ...(error !== undefined && { error }) });
  }

  /** The account's link closed: its requests under way fail (nothing is queued). */
  linkClosed(account: string, why?: string): void {
    for (const [request, pending] of this.#pending) {
      if (pending.account === account) {
        this.#pending.delete(request);
        pending.reject(new Error(why ?? "the envoy's link to this bot closed before it answered"));
      }
    }
  }
}
