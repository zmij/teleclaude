import { randomBytes, timingSafeEqual } from "node:crypto";
import type { EndpointAnswer, EndpointDefinition } from "../extension-sdk/index.js";
import { Secret } from "../shared/config.js";
import type { WebhookState } from "../shared/protocol.js";
import { TELEGRAM_WEBHOOK_PATH } from "../shared/webhooks.js";
import type { WebhookUpdate } from "./telegram.js";

/**
 * Telegram's updates by webhook (`telegram.updates: webhook`,
 * docs/design/tenants.md#the-switchboards-one-new-end): the route on the
 * bot's listener Telegram delivers to, and what status shows of the
 * subscription (getWebhookInfo).
 *
 * Every request must carry the secret the switchboard gave setWebhook, in
 * `X-Telegram-Bot-Api-Secret-Token`; anything else is refused before its body
 * is looked at. A taken update is written to the update log (update-log.ts),
 * answered, and handled in turn (the port queues it), so a slow handler never
 * holds Telegram's request and a stop before it is handled doesn't lose it.
 */

/** The header Telegram puts the subscription's secret in. */
export const SECRET_HEADER = "x-telegram-bot-api-secret-token";

/**
 * A new secret for one subscription: 32 random bytes, base64url (43 of the
 * A-Z, a-z, 0-9, _ and - Telegram allows, at most 256). A new one each start,
 * so none is ever written down.
 */
export function newWebhookSecret(): Secret {
  return new Secret(randomBytes(32).toString("base64url"));
}

/** The URL Telegram delivers to: the listener's base path as the public URL serves it. */
export function telegramWebhookUrl(publicUrl: string): string {
  return `${publicUrl}${TELEGRAM_WEBHOOK_PATH}`;
}

/** Whether a request's header holds the secret; compared in constant time. */
export function secretMatches(secret: Secret, header: string | undefined): boolean {
  if (header === undefined) {
    return false;
  }
  const expected = Buffer.from(secret.reveal());
  const given = Buffer.from(header);
  // Lengths differ only for a wrong secret; the length of ours is no secret (always 43).
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** An update from a request's body, or undefined when it isn't one. */
export function parseWebhookUpdate(body: Buffer): WebhookUpdate | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body.toString("utf8"));
  } catch {
    return undefined;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return undefined;
  }
  const id = (parsed as { update_id?: unknown }).update_id;
  return typeof id === "number" && Number.isSafeInteger(id) && id >= 0
    ? (parsed as WebhookUpdate)
    : undefined;
}

export interface TelegramWebhookRouteDeps {
  secret: Secret;
  /** Takes an update to handle; false when updates aren't taken now (Telegram retries). */
  take: (update: WebhookUpdate) => boolean;
  /** A refused request, for the log (never its body or headers). */
  refused?: (why: "secret" | "body") => void;
}

/** Telegram's updates are small; a request past this is not one. */
const MAX_UPDATE_BYTES = 1024 * 1024;

/** The route Telegram delivers the bot's updates to. */
export function telegramWebhookRoute(deps: TelegramWebhookRouteDeps): EndpointDefinition {
  const answer = (status: number, body: string): EndpointAnswer => ({ status, body: `${body}\n` });
  return {
    path: TELEGRAM_WEBHOOK_PATH,
    methods: ["POST"],
    maxBodyBytes: MAX_UPDATE_BYTES,
    handle: async (request) => {
      if (!secretMatches(deps.secret, request.headers[SECRET_HEADER])) {
        deps.refused?.("secret");
        return answer(401, "unauthorized");
      }
      const update = parseWebhookUpdate(request.body);
      if (update === undefined) {
        deps.refused?.("body");
        return answer(400, "not an update");
      }
      // Not subscribed (yet, or any more): Telegram keeps the update and retries.
      return deps.take(update) ? answer(200, "ok") : answer(503, "not taking updates now");
    },
  };
}

/** Reads getWebhookInfo's answer; undefined when it isn't one. */
export function parseWebhookInfo(raw: unknown, url: string): WebhookState | undefined {
  if (raw === null || typeof raw !== "object") {
    return undefined;
  }
  const info = raw as {
    url?: unknown;
    pending_update_count?: unknown;
    last_error_date?: unknown;
    last_error_message?: unknown;
  };
  if (typeof info.url !== "string" || typeof info.pending_update_count !== "number") {
    return undefined;
  }
  return {
    subscribed: info.url === url,
    pending: info.pending_update_count,
    ...(typeof info.last_error_date === "number" && {
      lastError: {
        at: info.last_error_date * 1000,
        message:
          typeof info.last_error_message === "string"
            ? info.last_error_message.slice(0, 300)
            : "unknown",
      },
    }),
  };
}
