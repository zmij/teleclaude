import { lstat, stat } from "node:fs/promises";
import path from "node:path";
import type { TgEntity } from "../shared/format.js";
import type { DownloadRequest, DownloadResult, SendMediaRequest } from "../shared/protocol.js";
import {
  albumProblem,
  DOWNLOADABLE,
  downloadName,
  formatBytes,
  kindForPath,
  MAX_CAPTION_LENGTH,
  MAX_DOWNLOAD_BYTES,
  MAX_UPLOAD_BYTES,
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
  const dir = request.dir;
  if (dir === undefined || !path.isAbsolute(dir)) {
    throw new Error("dir must be an absolute path");
  }
  const info = await stat(dir).catch(() => undefined);
  if (info === undefined || !info.isDirectory()) {
    throw new Error(`${dir} is not a directory`);
  }
  const destination = path.join(dir, downloadName(request.chatId, request.messageId, media));
  // A link at the destination would redirect the write elsewhere.
  if ((await lstat(destination).catch(() => undefined))?.isSymbolicLink()) {
    throw new Error(`${destination} is a symbolic link`);
  }
  let size: number;
  try {
    size = await telegram.downloadFile(media.fileId, destination);
  } catch (error) {
    const message = (error as Error).message;
    // Telegram's own refusal ("file is too big"), or the size found out only now.
    if (/20 MB|too big/i.test(message)) {
      throw new Error(`${message}. ${TOO_LARGE_HINT}`);
    }
    throw error;
  }
  return {
    path: destination,
    size,
    kind: media.kind,
    ...(media.mime !== undefined && { mime: media.mime }),
  };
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
  const files: OutgoingMedia[] = [];
  for (const file of request.files) {
    // Uploads (sessions of other OS users) are resolved to the switchboard's own files before this.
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
    files.push({ path: filePath, kind: (file.kind ?? kindForPath(filePath)) as SendKind });
  }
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
