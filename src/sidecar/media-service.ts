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
 * takes them. The sidecar keeps no paths.
 */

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
      `the file is ${formatBytes(media.size)}; Telegram lets bots download at most 20 MB`,
    );
  }
  if (!path.isAbsolute(request.dir)) {
    throw new Error("dir must be an absolute path");
  }
  const info = await stat(request.dir).catch(() => undefined);
  if (info === undefined || !info.isDirectory()) {
    throw new Error(`${request.dir} is not a directory`);
  }
  const destination = path.join(
    request.dir,
    downloadName(request.chatId, request.messageId, media),
  );
  // A link at the destination would redirect the write elsewhere.
  if ((await lstat(destination).catch(() => undefined))?.isSymbolicLink()) {
    throw new Error(`${destination} is a symbolic link`);
  }
  const size = await telegram.downloadFile(media.fileId, destination);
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
  request: SendMediaRequest & { chatId: number; replyTo?: number },
  ephemeral?: EphemeralSend,
  replyMarkup?: InlineKeyboard,
  captionEntities?: TgEntity[],
): Promise<number[]> {
  const files: OutgoingMedia[] = [];
  for (const file of request.files) {
    if (!path.isAbsolute(file.path)) {
      throw new Error(`${file.path}: paths must be absolute`);
    }
    const info = await stat(file.path).catch(() => undefined);
    if (info === undefined || !info.isFile()) {
      throw new Error(`${file.path} is not a readable file`);
    }
    if (info.size === 0) {
      throw new Error(`${file.path} is empty`);
    }
    if (info.size > MAX_UPLOAD_BYTES) {
      throw new Error(
        `${file.path} is ${formatBytes(info.size)}; Telegram accepts at most 50 MB from bots`,
      );
    }
    files.push({ path: file.path, kind: (file.kind ?? kindForPath(file.path)) as SendKind });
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
    ...(request.replyTo !== undefined && { replyTo: request.replyTo }),
  });
}
