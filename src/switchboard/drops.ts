import { createWriteStream } from "node:fs";
import { lstat, mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type { EndpointAnswer } from "../extension-sdk/index.js";
import {
  DEFAULT_KEEP_UPLOADS_MS,
  DEFAULT_LINK_EXPIRY_MS,
  DEFAULT_UPLOAD_MAX_BYTES,
  LINK_RECORD_GRACE_MS,
  LINKS_PER_HOUR,
  type OneShotLinkOutcome,
  type OneShotLinkSpec,
  type OneShotLinksConfig,
  OWNER_LINKS_PER_HOUR,
  sanitizeFileName,
  type UploadReceivedEvent,
} from "../shared/one-shot-links.js";
import type { Logger } from "../shared/telemetry/logger.js";
import type { LinkDelivery } from "./apps-service.js";
import { messagePage, uploadPage } from "./drop-pages.js";
import { BodyTooLarge, type StreamRequest, type StreamRouteDefinition } from "./http-routes.js";
import { formatBytes } from "./media.js";
import {
  hashLinkToken,
  LINK_TOKEN,
  newLinkToken,
  type OneShotLink,
  type OneShotLinkStore,
  shortHash,
} from "./one-shot-links.js";

/**
 * One-shot upload links (docs/one-shot-links.md): a session asks for one
 * (`upload_link`), the switchboard sends the person a button to a page under
 * the bot's base path (`/_tc/drop/<token>`), and the file they pick is
 * streamed to the bot's uploads folder, past Telegram's 20 MB limit. The
 * session that asked is told the file's path; the link is used up.
 *
 * Access is the Mini Apps': the link is bound to one person, like an entry
 * link's ticket, and that person must still be allowed to open an app made
 * for them alone (the bot's access; `mayUse`) when the page is opened and
 * when the file comes. The token is the path's last segment only, stored as
 * its hash, never logged (logs show the hash's first 8 digits).
 */

/** Where the pages are, under the base path. */
export const DROP_PATH = "/_tc/drop";

/** The upload's own subfolder: the link's short hash and the time, so names never collide. */
function uploadFolder(dir: string, token: string, at: number): string {
  return path.join(dir, `${new Date(at).toISOString().slice(0, 10)}-${shortHash(token)}`);
}

export interface DropsDeps {
  store: OneShotLinkStore;
  /** What the tunnel serves the base path as (apps.public-url). */
  publicUrl: string;
  config?: OneShotLinksConfig;
  /** The bot's uploads folder (made 0700 on first use). */
  uploadsDir: string;
  ownerId: number;
  /** Whether a person may use a link made for them: as for an app whose access lists them. */
  mayUse: (userId: number) => Promise<boolean>;
  /** Sends the button: the person's private chat, or ephemerally in a group (apps' entry links). */
  sendLink: (link: LinkDelivery) => Promise<string>;
  /** A person's name and access, for the event (display data only). */
  sender: (userId: number) => { name?: string; username?: string; access?: string };
  /** Tells the session under an identity (held while it is away). */
  notify: (identity: string | undefined, event: UploadReceivedEvent) => void;
  events: Logger;
  now?: () => number;
}

/** An error the page shows, as JSON for its script. */
function failure(status: number, message: string): EndpointAnswer {
  return {
    status,
    contentType: "application/json; charset=utf-8",
    headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" },
    body: JSON.stringify({ error: message }),
  };
}

export class Drops {
  readonly #deps: DropsDeps;
  readonly #now: () => number;

  constructor(deps: DropsDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
    // Uses a restart cut off can be tried again.
    deps.store.reopenBusy();
  }

  get maxUploadBytes(): number {
    return this.#deps.config?.uploadMaxBytes ?? DEFAULT_UPLOAD_MAX_BYTES;
  }

  /** The route the listener serves (registered in app.ts). */
  route(): StreamRouteDefinition {
    return {
      body: "stream",
      path: DROP_PATH,
      under: true,
      methods: ["GET", "HEAD", "POST"],
      maxBodyBytes: this.maxUploadBytes,
      requireLength: true,
      handle: (request) => this.#handle(request),
    };
  }

  /**
   * Mints a link for a session's request and sends it (or hands its URL
   * back). The result never holds the token unless the URL was asked for.
   */
  async mint(spec: OneShotLinkSpec, identity: string | undefined): Promise<OneShotLinkOutcome> {
    const userId = spec.userId ?? this.#deps.ownerId;
    if (spec.chatId !== undefined && spec.chatId > 0 && spec.chatId !== userId) {
      throw new Error(
        "a link goes to the person's own private chat, or ephemerally in a group (chat_id of the group)",
      );
    }
    if (!(await this.#deps.mayUse(userId))) {
      throw new Error(`${userId} has no access to the bot, so can't be sent a link`);
    }
    const cap = this.maxUploadBytes;
    if (spec.maxBytes !== undefined && spec.maxBytes > cap) {
      throw new Error(
        `max_size is at most ${formatBytes(cap)} on this bot (apps.links.upload-max-size)`,
      );
    }
    const maxBytes = spec.maxBytes ?? cap;
    const now = this.#now();
    const limit = userId === this.#deps.ownerId ? OWNER_LINKS_PER_HOUR : LINKS_PER_HOUR;
    if (this.#deps.store.countSince(userId, now - 3_600_000) >= limit) {
      throw new Error(`too many links for ${userId} in the last hour (${limit}); try again later`);
    }
    const token = newLinkToken();
    const hash = hashLinkToken(token);
    const expiresAt = now + (spec.expiresMs ?? DEFAULT_LINK_EXPIRY_MS);
    this.#deps.store.add(hash, {
      kind: "upload",
      userId,
      ...(spec.chatId !== undefined && spec.chatId < 0 && { chatId: spec.chatId }),
      ...(identity !== undefined && { identity }),
      label: spec.label,
      spec: { maxBytes, ...(spec.returnUrl === true && { handedBack: true }) },
      createdAt: now,
      expiresAt,
    });
    const url = `${this.#deps.publicUrl}${DROP_PATH}/${token}`;
    const lasts = describeSpan(expiresAt - now);
    const what = `upload link for ${spec.label} (files up to ${formatBytes(maxBytes)}, works once, for ${lasts})`;
    if (spec.returnUrl === true) {
      this.#deps.events.info("links.minted", "a one-shot link was handed back", {
        kind: "upload",
        link: hash.slice(0, 8),
        user_id: userId,
      });
      return {
        summary: `Made an ${what}. Its URL is below: anyone who has it can use it once, so pass it only to ${userId === this.#deps.ownerId ? "the owner" : userId}, privately.`,
        expiresAt,
        url,
      };
    }
    let where: string;
    try {
      where = await this.#deps.sendLink({
        userId,
        ...(spec.chatId !== undefined && spec.chatId < 0 && { chatId: spec.chatId }),
        ...(spec.threadId !== undefined && { threadId: spec.threadId }),
        text:
          spec.text ??
          `${spec.label}: tap the button to upload the file (up to ${formatBytes(maxBytes)}). The link works once, for ${lasts}.`,
        button: "Upload a file",
        url,
      });
    } catch (error) {
      this.#deps.store.remove(hash);
      throw new Error(`the link could not be sent: ${(error as Error).message}`);
    }
    this.#deps.events.info("links.sent", "a one-shot link was sent", {
      kind: "upload",
      link: hash.slice(0, 8),
      user_id: userId,
    });
    return {
      summary: `Sent ${userId === this.#deps.ownerId ? "the owner" : userId} an ${what} ${where}. You'll get an upload-received message with the file's path when it's used.`,
      expiresAt,
    };
  }

  /** Forgets links that ended a while ago, and uploads older than `keep-uploads`. */
  async prune(): Promise<void> {
    const now = this.#now();
    const forgotten = this.#deps.store.prune(now - LINK_RECORD_GRACE_MS);
    if (forgotten > 0) {
      this.#deps.events.debug("links.pruned", "ended one-shot links were forgotten", {
        count: forgotten,
      });
    }
    const keep = this.#deps.config?.keepUploadsMs ?? DEFAULT_KEEP_UPLOADS_MS;
    const dir = this.#deps.uploadsDir;
    const entries = await readdir(dir).catch(() => [] as string[]);
    for (const entry of entries) {
      const folder = path.join(dir, entry);
      const info = await lstat(folder).catch(() => undefined);
      if (info === undefined || !info.isDirectory() || now - info.mtimeMs < keep) {
        continue;
      }
      await rm(folder, { recursive: true, force: true });
      this.#deps.events.info("links.upload_removed", "an old upload was removed", {
        folder: entry,
      });
    }
  }

  async #handle(request: StreamRequest): Promise<EndpointAnswer> {
    const token = request.path.slice(DROP_PATH.length + 1);
    const page = request.method !== "POST";
    if (!LINK_TOKEN.test(token)) {
      request.discard();
      return page
        ? messagePage(404, "There is no such link.")
        : failure(404, "There is no such link.");
    }
    const hash = hashLinkToken(token);
    const link = this.#deps.store.get(hash);
    const refusal = await this.#refusal(link);
    if (refusal !== undefined || link === undefined) {
      request.discard();
      const [status, message] = refusal ?? [404, "There is no such link."];
      return page ? messagePage(status, message) : failure(status, message);
    }
    if (page) {
      request.discard();
      const max = Number(link.spec.maxBytes) || this.maxUploadBytes;
      const answer = uploadPage({
        label: link.label,
        maxBytes: max,
        maxText: formatBytes(max),
        expiresText: `${new Date(link.expiresAt).toISOString().slice(0, 16).replace("T", " ")} UTC`,
      });
      return request.method === "HEAD" ? { ...answer, body: "" } : answer;
    }
    return await this.#upload(request, token, hash, link);
  }

  /** Why a link can't be used now, as a status and a message for the person. */
  async #refusal(link: OneShotLink | undefined): Promise<[number, string] | undefined> {
    if (link === undefined) {
      return [404, "There is no such link."];
    }
    if (link.state === "used") {
      return [409, "This link was used already. Ask for a new one if you need to send more."];
    }
    if (link.state === "busy") {
      return [409, "This link is being used right now."];
    }
    if (link.expiresAt <= this.#now()) {
      return [410, "This link has expired. Ask for a new one."];
    }
    if (!(await this.#deps.mayUse(link.userId))) {
      return [403, "You may not use this link any more."];
    }
    return undefined;
  }

  async #upload(
    request: StreamRequest,
    token: string,
    hash: string,
    link: OneShotLink,
  ): Promise<EndpointAnswer> {
    const origin = request.headers.origin;
    if (
      request.headers["x-teleclaude"] !== "1" ||
      origin === undefined ||
      origin !== new URL(this.#deps.publicUrl).origin
    ) {
      request.discard();
      return failure(403, "The upload must come from the link's own page.");
    }
    const max = Number(link.spec.maxBytes) || this.maxUploadBytes;
    if (request.length === undefined || request.length === 0) {
      request.discard();
      return failure(411, "The file is empty, or its size was not given.");
    }
    if (request.length > max) {
      request.discard();
      return failure(413, `The file is larger than this link takes (${formatBytes(max)}).`);
    }
    let raw = "";
    try {
      raw = decodeURIComponent(request.headers["x-filename"] ?? "");
    } catch {
      raw = "";
    }
    const name = sanitizeFileName(raw);
    if (!this.#deps.store.claim(hash, this.#now())) {
      request.discard();
      return failure(409, "This link was used already, or is being used right now.");
    }
    const at = this.#now();
    const folder = uploadFolder(this.#deps.uploadsDir, token, at);
    const final = path.join(folder, name);
    const part = `${final}.part`;
    try {
      await mkdir(this.#deps.uploadsDir, { recursive: true, mode: 0o700 });
      await mkdir(folder, { mode: 0o700 });
      await pipeline(request.body(max), createWriteStream(part, { flags: "wx", mode: 0o600 }));
      const { size } = await stat(part);
      await rename(part, final);
      this.#deps.store.finish(hash, this.#now());
      this.#deps.events.info("links.uploaded", "a file came through an upload link", {
        link: hash.slice(0, 8),
        user_id: link.userId,
        size,
      });
      const sender = this.#deps.sender(link.userId);
      this.#deps.notify(link.identity, {
        type: "upload-received",
        label: link.label,
        user: { id: link.userId, ...sender },
        ...(link.spec.handedBack === true && { handedBack: true }),
        ...(link.chatId !== undefined && { chatId: link.chatId }),
        name,
        size,
        path: final,
        at: this.#now(),
      });
      return {
        status: 200,
        contentType: "application/json; charset=utf-8",
        headers: { "cache-control": "no-store" },
        body: JSON.stringify({ ok: true, name, size }),
      };
    } catch (error) {
      await rm(folder, { recursive: true, force: true }).catch(() => undefined);
      this.#deps.store.release(hash);
      const tooLarge = error instanceof BodyTooLarge;
      this.#deps.events.warn("links.upload_failed", "an upload through a link failed", {
        link: hash.slice(0, 8),
        error: (error as Error).message,
      });
      return tooLarge
        ? failure(413, `The file is larger than this link takes (${formatBytes(max)}).`)
        : failure(400, "The upload was cut off. Try again.");
    }
  }
}

/** A span as people say it: 45 minutes, 2 hours, 3 days. */
export function describeSpan(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 120) {
    return `${minutes} minute${minutes === 1 ? "" : "s"}`;
  }
  const hours = Math.round(minutes / 60);
  if (hours < 48) {
    return `${hours} hours`;
  }
  return `${Math.round(hours / 24)} days`;
}
