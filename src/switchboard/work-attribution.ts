import type { SenderAccess, SenderRef, SessionEvent } from "../shared/protocol.js";
import type { WorkAttribution } from "../shared/session-trust.js";
import { isGithubItemEvent } from "../shared/watch.js";

/**
 * What starts a session's work (docs/design/multi-session.md#trust-between-sessions):
 * the switchboard looks at each event it delivers to a session. The latest
 * event that starts work says whom the session works for until the next one;
 * notices and the plugin's own requests change nothing. Pure.
 */

/** What the switchboard knows of people, to attribute work to one. */
export interface PeopleLookup {
  /** The owner's Telegram id. */
  ownerId: number;
  /** A person's access to the bot now; unset: the event's own word is used. */
  accessOf?: (userId: number) => SenderAccess;
  /** Whether a person is one of the bot's creators (docs/design/sandboxes.md). */
  isCreator: (userId: number) => boolean;
}

/**
 * What an event delivered to a session does to its work:
 *
 * - `{ start }`: it starts work, attributed so; `requester` is the session
 *   it came from (a session message asking something), whose identity
 *   replies to the session's posts go to; `keepRequester`: an answer to the
 *   session's own message, which works for whom it carries but leaves where
 *   replies go as it was;
 * - `undefined`: a notice, a plugin's own request, or the collected answers
 *   to the session's own multicast: what it works on doesn't change.
 */
export function workStartOf(
  event: SessionEvent,
  people: PeopleLookup,
): { start: WorkAttribution; requester?: string; keepRequester?: true } | undefined {
  const person = (
    ref: { id: number; access?: SenderAccess | string } | undefined,
  ): WorkAttribution => {
    // An event without its person (none should come): nobody known, never anyone's access.
    if (typeof ref?.id !== "number") {
      return { kind: "unknown" };
    }
    if (ref.id === people.ownerId) {
      return { kind: "person", id: ref.id, access: "owner" };
    }
    const given = people.accessOf?.(ref.id) ?? ref.access;
    const access =
      given === "owner" || given === "dm" || given === "group" || given === "both"
        ? given
        : "stranger";
    return {
      kind: "person",
      id: ref.id,
      access,
      ...(people.isCreator(ref.id) && { creator: true as const }),
    };
  };
  const sender = (ref: SenderRef | undefined): WorkAttribution =>
    ref?.peer === true ? { kind: "trigger", trigger: "peer-bot" } : person(ref);
  const trigger = (kind: Extract<WorkAttribution, { kind: "trigger" }>["trigger"]) => ({
    start: { kind: "trigger", trigger: kind } as WorkAttribution,
  });
  switch (event.type) {
    case "message":
      return { start: sender(event.from) };
    case "held-messages": {
      // Read as a whole: the latest of them is the instruction they end with.
      const last = event.messages?.at(-1);
      return last === undefined ? undefined : { start: sender(last.from) };
    }
    case "session-message": {
      if (event.collected !== undefined) {
        return undefined;
      }
      const start = event.attribution ?? { kind: "unknown" };
      if (event.answers === true || event.replyTo !== undefined) {
        return { start, keepRequester: true };
      }
      return {
        start,
        ...(event.from.identity !== undefined && { requester: event.from.identity }),
      };
    }
    case "poll-vote":
      return { start: sender(event.voter) };
    case "reaction":
      return event.user === undefined ? trigger("telegram-event") : { start: sender(event.user) };
    case "button-press":
    case "users-shared":
    case "widget-query":
      return { start: sender(event.user) };
    case "app-request":
      return { start: person(event.user) };
    case "command-request":
      // An extension's side task changes nothing of what the session works on.
      return event.side === true ? undefined : { start: person(event.user) };
    case "welcome-request":
      return { start: person(event.joiner) };
    case "guard-request":
      return { start: person(event.applicant) };
    case "join-request":
      return { start: sender(event.user) };
    case "member-change":
      return { start: sender(event.by ?? event.user) };
    case "bot-membership":
    case "topic-watch-event":
      return event.by === undefined ? trigger("telegram-event") : { start: person(event.by) };
    case "managed-bot":
      return trigger("telegram-event");
    case "watch-event": {
      const watched = event.event;
      if (watched !== undefined && isGithubItemEvent(watched)) {
        return trigger(watched.via === "webhook" ? "github-webhook" : "github-poll");
      }
      return trigger("event-source");
    }
    case "watch-backlog":
      return trigger("watch-backlog");
    case "poll-closed":
      return trigger("poll-closed");
    default:
      return undefined;
  }
}
