import { randomUUID } from "node:crypto";
import { lstat, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { TgEntity } from "../shared/format.js";
import type { DownloadRequest, DownloadResult, SendMediaRequest } from "../shared/protocol.js";
import { type BusinessMediaMessage, parseEnvoyNoteFileId } from "./business-store.js";
import {
  albumProblem,
  DOWNLOADABLE,
  downloadName,
  formatBytes,
  kindForPath,
  MAX_CAPTION_LENGTH,
  MAX_DOWNLOAD_BYTES,
  MAX_UPLOAD_BYTES,
  type MediaKind,
  type SendKind,
} from "./media.js";
import type { MessageStore } from "./store.js";
import type { EphemeralSend, InlineKeyboard, OutgoingMedia, TelegramPort } from "./telegram.js";

/**
 * Downloads and sends for the attached session. The session owns the files
 * on both sides: a download goes into a directory the session names, under a
 * generated name, and a send reads the session's files once, while Telegram
 * takes them. The switchboard keeps no paths.
 */

/** What a refusal for size suggests instead (docs/one-shot-links.md). */
export const TOO_LARGE_HINT =
  "Ask the person to send it through an upload link instead: upload_link sends them a one-shot page that takes large files (it needs the bot's apps: public-url)";

export async function downloadMedia(
  store: MessageStore,
  telegram: Pick<TelegramPort, "downloadFile">,
  request: DownloadRequest & { chatId: number },
): Promise<DownloadResult> {
  if (request.messageId === 0) {
    // Ephemeral messages all have message id 0: there is no telling them apart here.
    throw new Error("the media of an ephemeral message cannot be downloaded");
  }
  const media = store.mediaFor(request.chatId, request.messageId);
  if (media === undefined) {
    throw new Error(`message ${request.messageId} in chat ${request.chatId} has no stored media`);
  }
  if (!DOWNLOADABLE.includes(media.kind)) {
    throw new Error(`a ${media.kind.replace("_", " ")} can only be described, not downloaded`);
  }
  if (media.size !== undefined && media.size > MAX_DOWNLOAD_BYTES) {
    throw new Error(
      `the file is ${formatBytes(media.size)}; Telegram lets bots download at most 20 MB. ${TOO_LARGE_HINT}`,
    );
  }
  const dir = await downloadDir(request.dir);
  const destination = await downloadTarget(
    dir,
    downloadName(request.chatId, request.messageId, media),
  );
  const size = await botApiDownload(telegram, media.fileId, destination);
  return {
    path: destination,
    size,
    kind: media.kind,
    ...(media.mime !== undefined && { mime: media.mime }),
  };
}

/** The directory a download goes into: absolute, and a directory. */
async function downloadDir(dir: string | undefined): Promise<string> {
  if (dir === undefined || !path.isAbsolute(dir)) {
    throw new Error("dir must be an absolute path");
  }
  const info = await stat(dir).catch(() => undefined);
  if (info === undefined || !info.isDirectory()) {
    throw new Error(`${dir} is not a directory`);
  }
  return dir;
}

/** A download's file in `dir`, refused when a symbolic link is there. */
async function downloadTarget(dir: string, name: string): Promise<string> {
  const destination = path.join(dir, name);
  // A link at the destination would redirect the write elsewhere.
  if ((await lstat(destination).catch(() => undefined))?.isSymbolicLink()) {
    throw new Error(`${destination} is a symbolic link`);
  }
  return destination;
}

/** Downloads a file by its Bot API file id; Telegram's size refusal comes with the hint. */
async function botApiDownload(
  telegram: Pick<TelegramPort, "downloadFile">,
  fileId: string,
  destination: string,
): Promise<number> {
  try {
    return await telegram.downloadFile(fileId, destination);
  } catch (error) {
    const message = (error as Error).message;
    // Telegram's own refusal ("file is too big"), or the size found out only now.
    if (/20 MB|too big/i.test(message)) {
      throw new Error(`${message}. ${TOO_LARGE_HINT}`);
    }
    throw error;
  }
}

/** How the secretary role's download reaches a file: the Bot API, or an account's envoy. */
export interface RecordedMediaDeps {
  telegram: Pick<TelegramPort, "downloadFile">;
  /**
   * Downloads a backfilled message's file through the account's envoy into `file` (which it
   * creates); its size, MIME type and name as the envoy reports them.
   */
  envoy(
    account: string,
    chatId: number,
    messageId: number,
    file: string,
  ): Promise<{ size: number; mime?: string; fileName?: string }>;
}

/**
 * Downloads the file of a message of the owner's recorded chats (secretary mode,
 * docs/secretary.md#files) into the request's directory, under a generated name, as
 * {@link downloadMedia} does: a live one by its Bot API file id (20 MB at most), a backfilled one
 * through the envoy that fetched it. The checks of who may (the role, an excluded chat) are the
 * caller's.
 */
export async function downloadRecordedMedia(
  media: BusinessMediaMessage,
  request: DownloadRequest & { chatId: number },
  deps: RecordedMediaDeps,
): Promise<DownloadResult> {
  const where = `message ${request.messageId} in secretary chat ${request.chatId}`;
  if (!(DOWNLOADABLE as readonly string[]).includes(media.kind)) {
    throw new Error(
      media.kind === "video_note"
        ? `${where} is a video note: it can be transcribed (the secretary tool's transcribe), not downloaded`
        : `${where} carries no file (a ${media.kind} message)`,
    );
  }
  const kind = media.kind as MediaKind;
  const envoyFile = media.fileId === undefined || parseEnvoyNoteFileId(media.fileId) !== undefined;
  if (!envoyFile && media.fileId !== undefined) {
    if (media.size !== undefined && media.size > MAX_DOWNLOAD_BYTES) {
      throw new Error(
        `the file is ${formatBytes(media.size)}; Telegram lets bots download at most 20 MB`,
      );
    }
    const dir = await downloadDir(request.dir);
    const destination = await downloadTarget(
      dir,
      downloadName(request.chatId, request.messageId, {
        kind,
        ...(media.mime !== undefined && { mime: media.mime }),
      }),
    );
    const size = await botApiDownload(deps.telegram, media.fileId, destination);
    return {
      path: destination,
      size,
      kind,
      ...(media.mime !== undefined && { mime: media.mime }),
    };
  }
  if (media.account === undefined) {
    throw new Error(
      `the record keeps no file for ${where} (recorded before secretary mode kept files)`,
    );
  }
  const dir = await downloadDir(request.dir);
  // The envoy creates the file (never replaces one); its name waits for the type it reports.
  const part = path.join(dir, `.telegram-download-${randomUUID()}.part`);
  try {
    const got = await deps.envoy(media.account, request.chatId, request.messageId, part);
    const mime = got.mime ?? media.mime;
    const destination = await downloadTarget(
      dir,
      downloadName(request.chatId, request.messageId, {
        kind,
        ...(mime !== undefined && { mime }),
        ...(got.fileName !== undefined && { fileName: got.fileName }),
      }),
    );
    await rename(part, destination);
    return { path: destination, size: got.size, kind, ...(mime !== undefined && { mime }) };
  } finally {
    await rm(part, { force: true });
  }
}

/**
 * A session's files to send, checked: absolute paths of regular files, not empty, within
 * Telegram's 50 MB; each with its kind (given, else by its extension). Uploads (sessions of other
 * OS users) are resolved to the switchboard's own files before this.
 */
export async function checkedFiles(
  given: readonly { path?: string | undefined; kind?: SendKind | undefined }[],
): Promise<OutgoingMedia[]> {
  const files: OutgoingMedia[] = [];
  for (const file of given) {
    const filePath = file.path;
    if (filePath === undefined) {
      throw new Error("an upload was not resolved to a file");
    }
    if (!path.isAbsolute(filePath)) {
      throw new Error(`${filePath}: paths must be absolute`);
    }
    const info = await stat(filePath).catch(() => undefined);
    if (info === undefined || !info.isFile()) {
      throw new Error(`${filePath} is not a readable file`);
    }
    if (info.size === 0) {
      throw new Error(`${filePath} is empty`);
    }
    if (info.size > MAX_UPLOAD_BYTES) {
      throw new Error(
        `${filePath} is ${formatBytes(info.size)}; Telegram accepts at most 50 MB from bots`,
      );
    }
    files.push({ path: filePath, kind: file.kind ?? kindForPath(filePath) });
  }
  return files;
}

/** Checks the files and sends them; returns the sent message ids. */
export async function sendMedia(
  telegram: Pick<TelegramPort, "sendMedia">,
  request: SendMediaRequest & {
    chatId: number;
    replyTo?: number;
    /** Told why, when the files were to reply but went without the reply link. */
    onReplyFallback?: (reason: string) => void;
  },
  ephemeral?: EphemeralSend,
  replyMarkup?: InlineKeyboard,
  captionEntities?: TgEntity[],
): Promise<number[]> {
  const files = await checkedFiles(request.files);
  if (request.caption !== undefined && request.caption.length > MAX_CAPTION_LENGTH) {
    throw new Error(`captions are limited to ${MAX_CAPTION_LENGTH} characters`);
  }
  if (files.some((file) => file.kind === "sticker") && request.caption !== undefined) {
    throw new Error("a sticker takes no caption: send the text as its own message");
  }
  if (files.length > 1 && replyMarkup !== undefined) {
    throw new Error("Telegram puts no buttons under an album: send one file, or a text with them");
  }
  if (files.length > 1) {
    const problem = albumProblem(files.map((file) => file.kind));
    if (problem !== undefined) {
      throw new Error(problem);
    }
  }
  return telegram.sendMedia(request.chatId, files, {
    caption: request.caption,
    threadId: request.threadId,
    silent: request.silent,
    spoiler: request.spoiler,
    ...(ephemeral !== undefined && { ephemeral }),
    ...(replyMarkup !== undefined && { replyMarkup }),
    ...(captionEntities !== undefined && { captionEntities }),
    ...(request.replyTo !== undefined && {
      replyTo: request.replyTo,
      onReplyFallback: request.onReplyFallback,
    }),
  });
}
