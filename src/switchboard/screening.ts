/**
 * Screening's hand-overs (docs/design/spam-filter.md#what-follows-a-verdict): a message the
 * screener holds is stored as usual, and what would have been handed to a model is kept on its
 * row (`screen_held`, JSON) instead, until a label says it isn't spam. Each path that holds
 * gives its own kind of hand-over; the strangers' paths add theirs.
 */

import type { ScreenAnswer } from "../extension-sdk/index.js";
import type { RouteNames } from "../shared/routes.js";
import {
  parseScreenMark,
  SCREEN_PATHS,
  type ScreenMark,
  type ScreenPath,
} from "../shared/screen.js";
import type { BusinessMessageEvent } from "../shared/secretary.js";
import type { IncomingMessage } from "./server.js";

/** What a held message would have been handed over as. */
export type HeldHandOver =
  | {
      /** A message of the bot's chats, for the sessions (`deliverMessage`). */
      kind: "message";
      path: ScreenPath;
      delivery: IncomingMessage;
      names?: RouteNames;
    }
  | {
      /** A secretary chat's message, for the secretary role (`deliverSecretary`). */
      kind: "secretary";
      path: ScreenPath;
      /** The owner's connection the record has it under (to mark it routed once released). */
      connectionId: string;
      event: BusinessMessageEvent;
    };

/**
 * A held hand-over read back from the store: undefined when it can't be read (written by a
 * newer version, or damaged); the message then stays held, as it was.
 */
export function parseHeldHandOver(raw: string): HeldHandOver | undefined {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (value === null || typeof value !== "object") {
    return undefined;
  }
  const held = value as Record<string, unknown>;
  if (!(SCREEN_PATHS as readonly unknown[]).includes(held.path)) {
    return undefined;
  }
  if (held.kind === "message" && held.delivery !== null && typeof held.delivery === "object") {
    return held as unknown as HeldHandOver;
  }
  if (
    held.kind === "secretary" &&
    typeof held.connectionId === "string" &&
    held.event !== null &&
    typeof held.event === "object"
  ) {
    return held as unknown as HeldHandOver;
  }
  return undefined;
}

/** The mark of a screening answer (without whether to hold it). */
export function markOf(answer: ScreenAnswer | undefined): ScreenMark | undefined {
  return answer === undefined ? undefined : parseScreenMark(answer);
}
