import { createHmac, timingSafeEqual } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import type {
  EndpointAnswer,
  EndpointDefinition,
  EndpointRequest,
  ExtensionLog,
} from "../../src/extension-sdk/index.js";
import { Secret } from "../../src/shared/config.js";
import { GITHUB_WEBHOOK_PATH, type WebhooksConfig } from "../../src/shared/webhooks.js";
import { GITHUB_WEBHOOK_EVENTS } from "./poll.js";

/**
 * GitHub's deliveries at `<base-path>/webhooks/github`, an endpoint on the
 * bot's webhook listener (which checks the method and the 1 MiB cap):
 *
 * - refused without a usable secret (403: none configured, or its
 *   `secret-file` is missing, empty, or readable by group or others), and when the
 *   `X-Hub-Signature-256` HMAC of the raw body doesn't match (401);
 * - JSON only (415);
 * - a delivery id seen before is answered and not handled again;
 * - `ping` answers 200; issue and pull request events answer 202 and are
 *   handled after the answer; anything else is answered 204 and ignored, but
 *   counted by event type and logged once per type, and status says so. A
 *   webhook left on GitHub's default ("Just the push event") delivers only
 *   pushes, which no watch takes: status shows that instead of looking healthy.
 *
 * Bodies are never logged: titles and texts are written by people on GitHub.
 */

/** How many delivery ids are remembered, to answer GitHub's redeliveries once. */
export const REMEMBERED_DELIVERIES = 1000;

export type GithubWebhookConfig = NonNullable<WebhooksConfig["github"]>;

export interface GithubWebhookDeps {
  /** Absent: deliveries are refused (no secret). */
  config: GithubWebhookConfig | undefined;
  log: ExtensionLog;
  /** A verified delivery to handle (called after the answer went out). */
  onDelivery: (event: string, payload: unknown) => Promise<unknown>;
  /**
   * A verified `installation` or `installation_repositories` delivery (an App
   * the bot created being installed: docs/design/github-app-form.md#after-the-action).
   */
  onInstallation?: (event: string, payload: unknown) => void;
  now?: () => number;
}

export class GithubWebhook {
  #deps: GithubWebhookDeps;
  readonly #now: () => number;
  readonly #seen = new Set<string>();
  #refused = 0;
  #lastDeliveryAt: number | undefined;
  /** Issue and pull request deliveries handed to the watch. */
  #accepted = 0;
  /** Verified deliveries of other event types, by `X-GitHub-Event`. */
  readonly #ignored = new Map<string, number>();
  #warnedNoSecret = false;
  #secret: Secret | undefined;
  /** Why the configured secret can't be used, for status. */
  #secretError: string | undefined;

  constructor(deps: GithubWebhookDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
  }

  /**
   * The secret: inline, or read from `secret-file`, which must be a file only
   * its owner can read. Its contents never reach a log or status.
   */
  async loadSecret(): Promise<void> {
    const github = this.#deps.config;
    if (github === undefined) {
      return;
    }
    if (github.secret !== undefined) {
      this.#secret = github.secret;
      return;
    }
    const file = github.secretFile;
    try {
      const info = await stat(file);
      if (!info.isFile()) {
        throw new Error("it is not a file");
      }
      if ((info.mode & 0o077) !== 0) {
        throw new Error("group or others can read it; chmod 600 it");
      }
      const value = (await readFile(file, "utf8")).trim();
      if (value.length < 16) {
        throw new Error("it holds no secret of at least 16 characters");
      }
      this.#secret = new Secret(value);
    } catch (error) {
      const reason =
        (error as NodeJS.ErrnoException).code === "ENOENT"
          ? "it does not exist"
          : (error as Error).message;
      this.#secretError = `secret-file ${file} refused: ${reason}`;
      this.#deps.log.warn(
        "webhook.secret_refused",
        "the webhook secret file can't be used: GitHub deliveries are refused",
        { file, reason },
      );
    }
  }

  /** Takes a reloaded `webhooks.github` and reads its secret again. */
  async update(config: GithubWebhookConfig | undefined): Promise<void> {
    const { config: _old, ...rest } = this.#deps;
    this.#deps = { ...rest, config };
    this.#secret = undefined;
    this.#secretError = undefined;
    this.#warnedNoSecret = false;
    await this.loadSecret();
  }

  /** The endpoint on the bot's listener. */
  endpoint(): EndpointDefinition {
    return {
      path: GITHUB_WEBHOOK_PATH,
      methods: ["POST"],
      handle: async (request) => this.#handle(request),
    };
  }

  /** One part of the webhooks status line. */
  describe(): string {
    const parts: string[] = [];
    if (this.#secretError !== undefined) {
      parts.push(`${this.#secretError}, deliveries refused`);
    } else if (this.#secret === undefined) {
      parts.push("no GitHub secret, deliveries refused");
    } else if (this.#lastDeliveryAt !== undefined) {
      const minutes = Math.max(0, Math.round((this.#now() - this.#lastDeliveryAt) / 60_000));
      parts.push(`last GitHub delivery ${minutes} min ago`);
    } else {
      parts.push("no GitHub delivery yet");
    }
    if (this.#refused > 0) {
      parts.push(`${this.#refused} refused (bad signature)`);
    }
    if (this.#ignored.size > 0) {
      const total = [...this.#ignored.values()].reduce((sum, count) => sum + count, 0);
      const types = [...this.#ignored.keys()].slice(0, 5).join(", ");
      parts.push(`${total} ignored (${types}): watches take only Issues and Pull requests`);
      if (this.#accepted === 0) {
        parts.push("no Issues or Pull requests delivery yet: check the webhook's events on GitHub");
      }
    }
    return `GitHub webhook: ${parts.join("; ")}`;
  }

  async #handle(request: EndpointRequest): Promise<EndpointAnswer> {
    const log = this.#deps.log;
    const secret = this.#secret;
    if (secret === undefined) {
      if (!this.#warnedNoSecret) {
        this.#warnedNoSecret = true;
        log.warn(
          "webhook.no_secret",
          "a GitHub delivery came, but there is no usable webhook secret: refused",
        );
      }
      return text(403, "not configured");
    }
    const type = request.headers["content-type"] ?? "";
    if (!/^application\/json\b/i.test(type)) {
      return text(415, "application/json only");
    }
    if (!signatureMatches(secret.reveal(), request.body, request.headers["x-hub-signature-256"])) {
      this.#refused += 1;
      log.warn("webhook.bad_signature", "a GitHub delivery's signature does not match: refused", {
        refused: this.#refused,
      });
      return text(401, "bad signature");
    }
    const event = request.headers["x-github-event"] ?? "";
    const delivery = request.headers["x-github-delivery"];
    if (delivery !== undefined && this.#seen.has(delivery)) {
      return text(200, "already delivered");
    }
    if (delivery !== undefined) {
      this.#remember(delivery);
    }
    this.#lastDeliveryAt = this.#now();
    if (event === "ping") {
      log.info("webhook.ping", "GitHub pinged the webhook");
      return text(200, "pong");
    }
    const installation = event === "installation" || event === "installation_repositories";
    if (installation && this.#deps.onInstallation !== undefined) {
      const onInstallation = this.#deps.onInstallation;
      let payload: unknown;
      try {
        payload = JSON.parse(request.body.toString("utf8"));
      } catch {
        return text(400, "unreadable JSON");
      }
      return { ...text(202, "accepted"), after: async () => onInstallation(event, payload) };
    }
    if (!GITHUB_WEBHOOK_EVENTS.includes(event)) {
      this.#ignore(event);
      return { status: 204 };
    }
    let payload: unknown;
    try {
      payload = JSON.parse(request.body.toString("utf8"));
    } catch {
      return text(400, "unreadable JSON");
    }
    this.#accepted += 1;
    return {
      ...text(202, "accepted"),
      after: async () => {
        log.info("webhook.received", "a GitHub delivery came", { event });
        await this.#deps.onDelivery(event, payload);
      },
    };
  }

  /** Counts a delivery of an event type no watch takes; logs each type once. */
  #ignore(event: string): void {
    // The header is external input: keep the name short and plain for status and logs.
    const name = /^[a-z_]{1,40}$/.test(event) ? event : "unknown";
    const seen = this.#ignored.get(name);
    if (seen === undefined && this.#ignored.size >= 20) {
      this.#ignored.set("other", (this.#ignored.get("other") ?? 0) + 1);
      return;
    }
    this.#ignored.set(name, (seen ?? 0) + 1);
    if (seen === undefined) {
      this.#deps.log.info(
        "webhook.ignored",
        "a GitHub delivery of an event no watch takes: ignored (watches take Issues and Pull requests)",
        { event: name },
      );
    }
  }

  #remember(delivery: string): void {
    this.#seen.add(delivery);
    if (this.#seen.size > REMEMBERED_DELIVERIES) {
      const oldest = this.#seen.values().next().value;
      if (oldest !== undefined) {
        this.#seen.delete(oldest);
      }
    }
  }
}

function text(status: number, body: string): EndpointAnswer {
  return { status, body: `${body}\n`, contentType: "text/plain; charset=utf-8" };
}

/** Whether `X-Hub-Signature-256` is the HMAC-SHA256 of the body under the secret. */
export function signatureMatches(
  secret: string,
  body: Buffer,
  header: string | undefined,
): boolean {
  if (header === undefined || !header.startsWith("sha256=")) {
    return false;
  }
  const expected = createHmac("sha256", secret).update(body).digest();
  const given = Buffer.from(header.slice("sha256=".length), "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}
