import { randomBytes } from "node:crypto";
import { createWriteStream } from "node:fs";
import { chmod, lstat, mkdir, open, readdir, realpath, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type { EndpointAnswer } from "../extension-sdk/index.js";
import { LOGIN_ANSWER, LOGIN_ASKS, type LoginAsk } from "../shared/envoy.js";
import {
  DEFAULT_KEEP_UPLOADS_MS,
  DEFAULT_LINK_EXPIRY_MS,
  DEFAULT_SECRET_EXPIRY_MS,
  DEFAULT_UPLOAD_MAX_BYTES,
  LINK_RECORD_GRACE_MS,
  LINKS_PER_HOUR,
  type OneShotLinkEvent,
  type OneShotLinkOutcome,
  type OneShotLinkSpec,
  type OneShotLinksConfig,
  OWNER_LINKS_PER_HOUR,
  SECRET_MAX_BYTES,
  SECRET_NAME,
  sanitizeFileName,
  secretNameFrom,
} from "../shared/one-shot-links.js";
import type { Logger } from "../shared/telemetry/logger.js";
import type { LinkDelivery } from "./apps-service.js";
import { envoyPage, messagePage, secretPage, uploadPage } from "./drop-pages.js";
import { BodyTooLarge, type StreamRequest, type StreamRouteDefinition } from "./http-routes.js";
import type { InitDataCheck } from "./init-data.js";
import { formatBytes } from "./media.js";
import {
  hashLinkToken,
  LINK_TOKEN,
  type LinkPlace,
  newLinkToken,
  type OneShotLink,
  type OneShotLinkStore,
  shortHash,
} from "./one-shot-links.js";
import { classifySendFailure } from "./refusal.js";

/**
 * One-shot links (docs/one-shot-links.md): a session asks for one
 * (`upload_link`, `secret_link`), the switchboard sends the person a button
 * to a page under the bot's base path (`/_tc/drop/<token>`), and what they
 * send comes straight to this machine, never through Telegram:
 *
 * - an upload is streamed to the bot's uploads folder, past Telegram's 20 MB
 *   limit, and the session that asked is told the file's path;
 * - a secret (typed in a masked field, or a small key file) is written once
 *   to a 0600 file in the bot's 0700 secrets folder, or at a target the
 *   session named inside an allowed folder. The value goes nowhere else: not
 *   to the store, a log, an event or a reply. The session is told the path.
 *
 * Access is the Mini Apps': the link is bound to one person, like an entry
 * link's ticket, and that person must still be allowed to open an app made
 * for them alone (the bot's access; `mayUse`) when the page is opened and
 * when the body comes. The token is the path's last segment only, stored as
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
  /** The bot's secrets folder (made 0700 on first use). */
  secretsDir: string;
  ownerId: number;
  /** Whether a person may use a link made for them: as for an app whose access lists them. */
  mayUse: (userId: number) => Promise<boolean>;
  /**
   * Sends the button: the person's private chat, or ephemerally in a group
   * (apps' entry links). Says where, and which message carries the button.
   */
  sendLink: (link: LinkDelivery) => Promise<LinkSent>;
  /**
   * Takes the button off the message that carried a link once the link is
   * useless (used or expired), and replaces its text. Failures are logged;
   * they never fail a use.
   */
  markEnded?: (place: LinkPlace, text: string) => Promise<void>;
  /** A person's name and access, for the event (display data only). */
  sender: (userId: number) => { name?: string; username?: string; access?: string };
  /** Tells the session under an identity (held while it is away). */
  notify: (identity: string | undefined, event: OneShotLinkEvent) => void;
  events: Logger;
  now?: () => number;
  /**
   * Checks a Mini App's launch data (signed by Telegram with the bot's token): the envoy's login
   * pages take an answer only from the person the link is for, opened in Telegram. None: those
   * pages refuse every answer.
   */
  checkInitData?: (raw: string, now: number) => InitDataCheck;
  /**
   * Passes an answer to an envoy login's question on to the envoy (a secret: nowhere else); false
   * when that login has ended.
   */
  envoyAnswer?: (login: string, answer: string) => boolean;
}

/** An envoy login's question, as its page asks it. */
export interface EnvoyPageSpec {
  /** The login it is of. */
  login: string;
  ask: LoginAsk;
  /** The 2FA password's hint, or how the code was sent: shown, never a secret. */
  hint?: string;
  /** The answer before was wrong. */
  retry?: boolean;
}

/** The longest answer an envoy page takes, in bytes (the envoy's own: `LOGIN_ANSWER`). */
const ENVOY_ANSWER_MAX_BYTES = 256;

/**
 * Takes a secret link's secret in the switchboard (an extension's): called
 * with the file's path once it is written; never with the value.
 */
export type SecretReceived = (path: string) => void | Promise<void>;

/** Where a link's button went: said to the session, and the message, if it is known. */
export interface LinkSent {
  where: string;
  place?: LinkPlace;
}

/** An answer to the page's script, as JSON. Never carries a secret. */
function answerJson(status: number, value: Record<string, unknown>): EndpointAnswer {
  return {
    status,
    contentType: "application/json; charset=utf-8",
    headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" },
    body: JSON.stringify(value),
  };
}

function failure(status: number, message: string): EndpointAnswer {
  return answerJson(status, { error: message });
}

/** Why a secret could not be written, said to the person and the log (never with the value). */
class SecretTargetError extends Error {}

/**
 * How many times an expired link's message is tried when the edit fails for
 * a passing reason (a network error, Telegram's rate limit or a server
 * error), once a sweep; a refusal ends it at once.
 */
export const EXPIRED_EDIT_ATTEMPTS = 3;

/** The most expired links' messages one sweep edits (the rest wait for the next). */
const EXPIRED_SWEEP_BATCH = 50;

export class Drops {
  readonly #deps: DropsDeps;
  readonly #now: () => number;
  /** Links whose message is being edited now (a sweep and a press at once edit once). */
  readonly #ending = new Set<string>();
  /** Failed attempts at an expired link's message, for passing reasons (in memory). */
  readonly #attempts = new Map<string, number>();
  /** Secret links whose secret a handler in the switchboard takes, by hash (in memory). */
  readonly #received = new Map<string, { handle: SecretReceived; expiresAt: number }>();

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
      maxBodyBytes: Math.max(this.maxUploadBytes, SECRET_MAX_BYTES),
      requireLength: true,
      handle: (request) => this.#handle(request),
    };
  }

  /**
   * Mints a link for a session's request and sends it (or hands its URL
   * back). The result never holds the token unless the URL was asked for.
   */
  async mint(
    spec: OneShotLinkSpec,
    identity: string | undefined,
    received?: SecretReceived,
  ): Promise<OneShotLinkOutcome> {
    if (received !== undefined && spec.kind !== "secret") {
      throw new Error("only a secret link takes a handler for its secret");
    }
    const userId = spec.userId ?? this.#deps.ownerId;
    if (spec.chatId !== undefined && spec.chatId > 0 && spec.chatId !== userId) {
      throw new Error(
        "a link goes to the person's own private chat, or ephemerally in a group (chat_id of the group)",
      );
    }
    if (!(await this.#deps.mayUse(userId))) {
      throw new Error(`${userId} has no access to the bot, so can't be sent a link`);
    }
    const secret = spec.kind === "secret";
    const cap = this.maxUploadBytes;
    if (!secret && spec.maxBytes !== undefined && spec.maxBytes > cap) {
      throw new Error(
        `max_size is at most ${formatBytes(cap)} on this bot (apps.links.upload-max-size)`,
      );
    }
    const maxBytes = secret ? SECRET_MAX_BYTES : (spec.maxBytes ?? cap);
    const now = this.#now();
    const limit = userId === this.#deps.ownerId ? OWNER_LINKS_PER_HOUR : LINKS_PER_HOUR;
    if (this.#deps.store.countSince(userId, now - 3_600_000) >= limit) {
      throw new Error(`too many links for ${userId} in the last hour (${limit}); try again later`);
    }
    const token = newLinkToken();
    const hash = hashLinkToken(token);
    // A secret's file: checked now, so a bad target fails before anyone is asked.
    const target = secret
      ? await this.#secretTarget(spec.target, spec.label, hash.slice(0, 8))
      : undefined;
    const expiresAt =
      now + (spec.expiresMs ?? (secret ? DEFAULT_SECRET_EXPIRY_MS : DEFAULT_LINK_EXPIRY_MS));
    this.#deps.store.add(hash, {
      kind: spec.kind,
      userId,
      ...(spec.chatId !== undefined && spec.chatId < 0 && { chatId: spec.chatId }),
      ...(identity !== undefined && { identity }),
      label: spec.label,
      spec: {
        maxBytes,
        ...(target !== undefined && { target }),
        ...(spec.returnUrl === true && { handedBack: true }),
        // Its secret goes to a handler in the switchboard (an extension's), not to sessions.
        ...(received !== undefined && { handled: true }),
      },
      createdAt: now,
      expiresAt,
    });
    if (received !== undefined) {
      for (const [other, entry] of this.#received) {
        if (entry.expiresAt < now) {
          this.#received.delete(other);
        }
      }
      this.#received.set(hash, { handle: received, expiresAt });
    }
    const url = `${this.#deps.publicUrl}${DROP_PATH}/${token}`;
    const lasts = describeSpan(expiresAt - now);
    const what = secret
      ? `a secret link for ${spec.label} (it will be written to ${target}; works once, for ${lasts})`
      : `an upload link for ${spec.label} (files up to ${formatBytes(maxBytes)}, works once, for ${lasts})`;
    const event = secret ? "secret-received" : "upload-received";
    const whom = userId === this.#deps.ownerId ? "the owner" : String(userId);
    if (spec.returnUrl === true) {
      this.#deps.events.info("links.minted", "a one-shot link was handed back", {
        kind: spec.kind,
        link: hash.slice(0, 8),
        user_id: userId,
      });
      return {
        summary: `Made ${what}. Its URL is below: anyone who has it can use it once, so pass it only to ${whom}, privately.`,
        expiresAt,
        url,
      };
    }
    let sent: LinkSent;
    try {
      sent = await this.#deps.sendLink({
        userId,
        ...(spec.chatId !== undefined && spec.chatId < 0 && { chatId: spec.chatId }),
        ...(spec.threadId !== undefined && { threadId: spec.threadId }),
        text:
          spec.text ??
          (secret
            ? `${spec.label}: tap the button to enter it on a private page. It goes to the bot's machine only, never through Telegram, and nobody can read it back. The link works once, for ${lasts}. Please don't send secrets in the chat.`
            : `${spec.label}: tap the button to upload the file (up to ${formatBytes(maxBytes)}). The link works once, for ${lasts}.`),
        button: secret ? "Enter it privately" : "Upload a file",
        url,
      });
    } catch (error) {
      this.#deps.store.remove(hash);
      this.#received.delete(hash);
      throw new Error(`the link could not be sent: ${(error as Error).message}`);
    }
    const { where } = sent;
    if (sent.place !== undefined) {
      this.#deps.store.placed(hash, sent.place);
    }
    this.#deps.events.info("links.sent", "a one-shot link was sent", {
      kind: spec.kind,
      link: hash.slice(0, 8),
      user_id: userId,
    });
    return {
      summary: `Sent ${whom} ${what} ${where}. You'll get a ${event} message with the path when it's used.`,
      expiresAt,
    };
  }

  /**
   * Mints the page of an envoy login's question (docs/envoy.md#logging-in-from-the-bot) for the
   * bot's owner: a Mini App page (`web_app`, opened from the owner's private chat), never the
   * bot's main Mini App. It lasts as a secret link does, and works once; the answer goes to the
   * envoy ({@link DropsDeps.envoyAnswer}), never to a file, the store, a log or a session. The URL
   * goes into the dialogue's button only; `hash` ends it ({@link endEnvoy}).
   */
  mintEnvoy(spec: EnvoyPageSpec): { url: string; hash: string; expiresAt: number } {
    const userId = this.#deps.ownerId;
    const now = this.#now();
    if (this.#deps.store.countSince(userId, now - 3_600_000) >= OWNER_LINKS_PER_HOUR) {
      throw new Error(
        `too many links for the owner in the last hour (${OWNER_LINKS_PER_HOUR}); try again later`,
      );
    }
    const token = newLinkToken();
    const hash = hashLinkToken(token);
    const expiresAt = now + DEFAULT_SECRET_EXPIRY_MS;
    this.#deps.store.add(hash, {
      kind: "envoy",
      userId,
      label: ENVOY_LABELS[spec.ask],
      spec: {
        login: spec.login,
        ask: spec.ask,
        ...(spec.hint !== undefined && { hint: spec.hint }),
        ...(spec.retry === true && { retry: true }),
      },
      createdAt: now,
      expiresAt,
    });
    this.#deps.events.info("links.envoy_minted", "an envoy login's page was made", {
      link: hash.slice(0, 8),
      ask: spec.ask,
    });
    return { url: `${this.#deps.publicUrl}${DROP_PATH}/${token}`, hash, expiresAt };
  }

  /** Ends an envoy login's page (its login moved on or ended): it answers 409 from now on. */
  endEnvoy(hash: string): void {
    const link = this.#deps.store.get(hash);
    if (link?.kind === "envoy" && link.state !== "used") {
      this.#deps.store.finish(hash, this.#now());
    }
  }

  /**
   * Takes the buttons off links that expired unused (their messages say they
   * expired), forgets links that ended a while ago, and uploads older than
   * `keep-uploads`.
   */
  async prune(): Promise<void> {
    await this.sweepExpired();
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

  /** The folders a secret may be written into, resolved (the secrets folder made if missing). */
  async #secretRoots(): Promise<string[]> {
    await mkdir(this.#deps.secretsDir, { recursive: true, mode: 0o700 });
    await chmod(this.#deps.secretsDir, 0o700);
    const roots = [await realpath(this.#deps.secretsDir)];
    for (const folder of this.#deps.config?.secretFolders ?? []) {
      const real = await realpath(folder).catch(() => undefined);
      if (real !== undefined) {
        roots.push(real);
      }
    }
    return roots;
  }

  /**
   * Where a secret goes, as an absolute path whose folder is (by its real
   * path) one of the allowed ones: a plain name in the secrets folder, an
   * absolute path in a `secret-folders` folder, or a name from the label.
   */
  async #secretTarget(target: string | undefined, label: string, short: string): Promise<string> {
    const roots = await this.#secretRoots();
    if (target === undefined) {
      return path.join(roots[0] as string, `${secretNameFrom(label)}-${short}`);
    }
    if (!target.startsWith("/")) {
      if (!SECRET_NAME.test(target)) {
        throw new SecretTargetError(`${target} is not a file name (letters, digits, ., _, -)`);
      }
      return path.join(roots[0] as string, target);
    }
    return await this.#checkTarget(target, roots);
  }

  /** An absolute target's real folder must be an allowed one (or inside one); not a link itself. */
  async #checkTarget(target: string, roots: readonly string[]): Promise<string> {
    const name = path.basename(target);
    if (name === "" || name === "." || name === "..") {
      throw new SecretTargetError(`${target} names no file`);
    }
    const folder = await realpath(path.dirname(target)).catch(() => undefined);
    if (folder === undefined) {
      throw new SecretTargetError(`${path.dirname(target)} doesn't exist`);
    }
    if (!roots.some((root) => folder === root || folder.startsWith(`${root}${path.sep}`))) {
      throw new SecretTargetError(
        `${target} is outside the folders a secret may be written to: the bot's secrets folder and apps.links.secret-folders`,
      );
    }
    const final = path.join(folder, name);
    const existing = await lstat(final).catch(() => undefined);
    if (existing !== undefined && !existing.isFile()) {
      throw new SecretTargetError(`${final} is there and isn't a plain file`);
    }
    return final;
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
      if (refusal?.[0] === 410 && link !== undefined) {
        // Pressed after it expired: its button goes now, before the sweep would.
        void this.#end(hash, link, "expired");
      }
      request.discard();
      const [status, message] = refusal ?? [404, "There is no such link."];
      return page ? messagePage(status, message) : failure(status, message);
    }
    if (page) {
      request.discard();
      const expiresText = `${new Date(link.expiresAt).toISOString().slice(0, 16).replace("T", " ")} UTC`;
      const max = Number(link.spec.maxBytes) || this.maxUploadBytes;
      const answer =
        link.kind === "envoy"
          ? envoyPage({
              label: link.label,
              ask: envoyAskOf(link),
              ...(typeof link.spec.hint === "string" && { hint: link.spec.hint }),
              retry: link.spec.retry === true,
              expiresText,
              expiresAt: link.expiresAt,
            })
          : link.kind === "secret"
            ? secretPage({
                label: link.label,
                maxBytes: SECRET_MAX_BYTES,
                expiresText,
                expiresAt: link.expiresAt,
              })
            : uploadPage({
                label: link.label,
                maxBytes: max,
                maxText: formatBytes(max),
                expiresText,
                expiresAt: link.expiresAt,
              });
      return request.method === "HEAD" ? { ...answer, body: "" } : answer;
    }
    const origin = request.headers.origin;
    if (
      request.headers["x-teleclaude"] !== "1" ||
      origin === undefined ||
      origin !== new URL(this.#deps.publicUrl).origin
    ) {
      request.discard();
      return failure(403, "This must come from the link's own page.");
    }
    return link.kind === "envoy"
      ? await this.#envoy(request, hash, link)
      : link.kind === "secret"
        ? await this.#secret(request, hash, link)
        : await this.#upload(request, token, hash, link);
  }

  /**
   * An answer to an envoy login's question: only from the owner, in the Mini App Telegram opened
   * (its launch data checked), one short line, passed to the envoy and nowhere else. Its buffer is
   * zeroed once passed on; a log line names the link and the question, never the answer.
   */
  async #envoy(request: StreamRequest, hash: string, link: OneShotLink): Promise<EndpointAnswer> {
    const check = this.#deps.checkInitData;
    const raw = request.headers["x-init-data"];
    const launch = check === undefined || raw === undefined ? undefined : check(raw, this.#now());
    if (launch?.ok !== true || launch.data.userId !== link.userId) {
      request.discard();
      this.#deps.events.warn("links.envoy_refused", "an envoy login's page refused an answer", {
        link: hash.slice(0, 8),
        why: launch === undefined ? "no launch data" : launch.ok ? "another person" : launch.reason,
      });
      return failure(403, "Open this page from its button in your chat with the bot.");
    }
    if (request.length === undefined || request.length === 0) {
      request.discard();
      return failure(411, "Nothing was entered.");
    }
    if (request.length > ENVOY_ANSWER_MAX_BYTES) {
      request.discard();
      return failure(413, "That is too long.");
    }
    const login = typeof link.spec.login === "string" ? link.spec.login : undefined;
    const pass = this.#deps.envoyAnswer;
    if (login === undefined || pass === undefined) {
      request.discard();
      return failure(410, "This login has ended. Start a new one with /envoy.");
    }
    if (!this.#deps.store.claim(hash, this.#now())) {
      request.discard();
      return failure(409, "This page was used already, or is being used right now.");
    }
    const chunks: Buffer[] = [];
    let value: Buffer | undefined;
    try {
      for await (const chunk of request.body(ENVOY_ANSWER_MAX_BYTES)) {
        chunks.push(chunk as Buffer);
      }
      value = Buffer.concat(chunks);
      const text = value.toString("utf8").trim();
      if (!LOGIN_ANSWER.test(text)) {
        this.#deps.store.release(hash);
        return failure(
          400,
          "That can't be passed on: it takes one line of plain characters (letters, digits, spaces and punctuation, without accents).",
        );
      }
      if (!pass(login, text)) {
        this.#deps.store.finish(hash, this.#now());
        return failure(410, "This login has ended. Start a new one with /envoy.");
      }
      this.#deps.store.finish(hash, this.#now());
      this.#deps.events.info("links.envoy_answered", "an envoy login's question was answered", {
        link: hash.slice(0, 8),
        ask: envoyAskOf(link),
      });
      return answerJson(200, { ok: true });
    } catch (error) {
      this.#deps.store.release(hash);
      return error instanceof BodyTooLarge
        ? failure(413, "That is too long.")
        : failure(400, "It was cut off. Try again.");
    } finally {
      value?.fill(0);
      for (const chunk of chunks) {
        chunk.fill(0);
      }
    }
  }

  /** Edits the messages of links that expired unused: their buttons go. */
  async sweepExpired(): Promise<void> {
    for (const { hash, link } of this.#deps.store.expiredPlaced(this.#now(), EXPIRED_SWEEP_BATCH)) {
      await this.#end(hash, link, "expired");
    }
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

  /**
   * The link was used: its button comes off the message that carried it, and
   * the text says so (the label and what came, never the token or a value).
   * Not awaited by the use; a failure is a warning.
   */
  #markUsed(hash: string, link: OneShotLink, text: string): void {
    void this.#end(hash, link, "used", text);
  }

  /**
   * A link became useless (used, or expired unused): the message that
   * carried it loses its button and says so. Tried once; an expired link's
   * message is tried again by later sweeps only after a passing failure, up
   * to {@link EXPIRED_EDIT_ATTEMPTS}. After that, or once done or refused, the
   * message is forgotten, so it is never edited twice. Never throws.
   */
  async #end(
    hash: string,
    link: OneShotLink,
    why: "used" | "expired",
    text = `${link.label} — expired.`,
  ): Promise<void> {
    const markEnded = this.#deps.markEnded;
    if (link.sent === undefined || markEnded === undefined || this.#ending.has(hash)) {
      return;
    }
    this.#ending.add(hash);
    try {
      await markEnded(link.sent, text);
      this.#deps.store.unplace(hash);
      this.#attempts.delete(hash);
      this.#deps.events.debug("links.button_removed", "a useless link's button was removed", {
        link: hash.slice(0, 8),
        why,
      });
    } catch (error) {
      const attempts = (this.#attempts.get(hash) ?? 0) + 1;
      const passing = classifySendFailure(error).kind === "retry";
      const again = why === "expired" && passing && attempts < EXPIRED_EDIT_ATTEMPTS;
      if (again) {
        this.#attempts.set(hash, attempts);
      } else {
        this.#deps.store.unplace(hash);
        this.#attempts.delete(hash);
      }
      this.#deps.events.warn(
        "links.unmark_failed",
        "a useless link's button could not be removed",
        {
          link: hash.slice(0, 8),
          why,
          error: (error as Error).message,
          ...(again && { attempt: attempts }),
        },
      );
    } finally {
      this.#ending.delete(hash);
    }
  }

  #told(link: OneShotLink): {
    label: string;
    user: { id: number; name?: string; username?: string; access?: string };
    handedBack?: boolean;
    chatId?: number;
  } {
    return {
      label: link.label,
      user: { id: link.userId, ...this.#deps.sender(link.userId) },
      ...(link.spec.handedBack === true && { handedBack: true }),
      ...(link.chatId !== undefined && { chatId: link.chatId }),
    };
  }

  async #upload(
    request: StreamRequest,
    token: string,
    hash: string,
    link: OneShotLink,
  ): Promise<EndpointAnswer> {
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
      this.#deps.notify(link.identity, {
        type: "upload-received",
        ...this.#told(link),
        name,
        size,
        path: final,
        at: this.#now(),
      });
      this.#markUsed(hash, link, `${link.label} — uploaded: ${name} (${formatBytes(size)}).`);
      return answerJson(200, { ok: true, name, size });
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

  /**
   * A secret: read whole (64 KiB at most), written once to its target
   * through a 0600 temporary file in the same folder, then renamed over it.
   * The value is never logged, stored, answered or sent; its buffer is
   * zeroed once written.
   */
  async #secret(request: StreamRequest, hash: string, link: OneShotLink): Promise<EndpointAnswer> {
    if (request.length === undefined || request.length === 0) {
      request.discard();
      return failure(411, "Nothing was entered.");
    }
    if (request.length > SECRET_MAX_BYTES) {
      request.discard();
      return failure(413, "That is too long for a secret (64 KB at most).");
    }
    if (!this.#deps.store.claim(hash, this.#now())) {
      request.discard();
      return failure(409, "This link was used already, or is being used right now.");
    }
    const chunks: Buffer[] = [];
    let value: Buffer | undefined;
    try {
      for await (const chunk of request.body(SECRET_MAX_BYTES)) {
        chunks.push(chunk as Buffer);
      }
      value = Buffer.concat(chunks);
      const stored = typeof link.spec.target === "string" ? link.spec.target : undefined;
      if (stored === undefined) {
        throw new SecretTargetError("the link names no target");
      }
      // Checked again: the folders may have changed since the link was made.
      const target = await this.#checkTarget(stored, await this.#secretRoots());
      const replaced = (await lstat(target).catch(() => undefined)) !== undefined;
      await writeOnce(target, value);
      this.#deps.store.finish(hash, this.#now());
      this.#deps.events.info("links.secret_written", "a secret came through a secret link", {
        link: hash.slice(0, 8),
        user_id: link.userId,
        replaced,
      });
      const handler = this.#received.get(hash);
      this.#received.delete(hash);
      if (handler !== undefined) {
        // The handler gets the path, never the value; its failure is its own to report.
        void Promise.resolve()
          .then(() => handler.handle(target))
          .catch((error: unknown) => {
            this.#deps.events.warn("links.secret_handler_failed", "a secret's handler failed", {
              link: hash.slice(0, 8),
              error: (error as Error).message,
            });
          });
      } else if (link.spec.handled === true) {
        // Made for a handler a restart has since dropped: the file is there, nobody else is told.
        this.#deps.events.warn(
          "links.secret_unhandled",
          "a secret came for a handler that is gone (the switchboard restarted)",
          { link: hash.slice(0, 8) },
        );
      }
      // A handled link tells only the session that asked for it, if one did; never every session.
      if (link.spec.handled !== true || link.identity !== undefined) {
        this.#deps.notify(link.identity, {
          type: "secret-received",
          ...this.#told(link),
          path: target,
          ...(replaced && { replaced: true }),
          at: this.#now(),
        });
      }
      this.#markUsed(hash, link, `${link.label} — received.`);
      return answerJson(200, { ok: true });
    } catch (error) {
      this.#deps.store.release(hash);
      const known = error instanceof SecretTargetError || error instanceof BodyTooLarge;
      this.#deps.events.warn("links.secret_failed", "a secret could not be written", {
        link: hash.slice(0, 8),
        // An fs error names the path, never the value.
        error: known
          ? (error as Error).message
          : ((error as NodeJS.ErrnoException).code ?? "failed"),
      });
      return error instanceof BodyTooLarge
        ? failure(413, "That is too long for a secret (64 KB at most).")
        : error instanceof SecretTargetError
          ? failure(500, "It could not be stored on the bot's machine. Tell the person who asked.")
          : failure(400, "It was cut off. Try again.");
    } finally {
      value?.fill(0);
      for (const chunk of chunks) {
        chunk.fill(0);
      }
    }
  }
}

/** Writes a file through a 0600 temporary one beside it, then renames it over the target. */
async function writeOnce(target: string, value: Buffer): Promise<void> {
  const temp = path.join(
    path.dirname(target),
    `.${path.basename(target)}.${randomBytes(6).toString("hex")}.tmp`,
  );
  const handle = await open(temp, "wx", 0o600);
  try {
    await handle.writeFile(value);
    await handle.sync();
  } catch (error) {
    await handle.close();
    await rm(temp, { force: true });
    throw error;
  }
  await handle.close();
  try {
    await rename(temp, target);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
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

/** An envoy page's title, by its question. */
export const ENVOY_LABELS: Readonly<Record<LoginAsk, string>> = {
  "api-hash": "Your app's api_hash",
  phone: "The account's phone number",
  code: "The login code",
  password: "Your two-step verification password",
};

/** The question an envoy page asks (its link's spec). */
function envoyAskOf(link: OneShotLink): LoginAsk {
  const ask = link.spec.ask;
  return (LOGIN_ASKS as readonly unknown[]).includes(ask) ? (ask as LoginAsk) : "code";
}
