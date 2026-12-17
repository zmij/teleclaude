/**
 * Media in Telegram messages: what a message carries (stored, described to
 * the session, downloadable on request) and what a session may send. Pure:
 * no I/O. File names Telegram reports are for display only; files written to
 * disk get generated names.
 */

import type { MediaSummary } from "../shared/protocol.js";

/** Telegram limits for bots: downloads through getFile, and uploads. */
export const MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024;
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
/** Telegram's limit for a media caption, in characters. */
export const MAX_CAPTION_LENGTH = 1024;
/** Files in one album (sendMediaGroup). */
export const MAX_ALBUM_FILES = 10;

export type MediaKind =
  | "photo"
  | "document"
  | "video"
  | "audio"
  | "voice"
  | "animation"
  | "sticker"
  | "video_note";

/** Kinds the session may download; video notes are only described. */
export const DOWNLOADABLE: readonly MediaKind[] = [
  "photo",
  "document",
  "video",
  "audio",
  "voice",
  "animation",
  "sticker",
];

/** The media of one message, as stored. */
export interface MediaInfo {
  kind: MediaKind;
  fileId: string;
  fileUniqueId: string;
  mime?: string;
  size?: number;
  /** As the sender's client reported it: display only, never a path. */
  fileName?: string;
  width?: number;
  height?: number;
  /** Seconds. */
  duration?: number;
  /** Sticker emoji, for the description. */
  emoji?: string;
  /** For voice and video notes transcribed before: the text, or why it failed. */
  transcript?: { ok: true; text: string } | { ok: false; error: string };
}

/** The parts of Telegram's file objects this module reads. */
interface TgFile {
  file_id: string;
  file_unique_id: string;
  file_size?: number | undefined;
  mime_type?: string | undefined;
  file_name?: string | undefined;
  width?: number | undefined;
  height?: number | undefined;
  duration?: number | undefined;
  length?: number | undefined;
  emoji?: string | undefined;
  /** Stickers: a TGS animation, or a WEBM video. */
  is_animated?: boolean | undefined;
  is_video?: boolean | undefined;
}

/** The media fields of a Telegram message. */
export interface TgMedia {
  photo?: TgFile[] | undefined;
  document?: TgFile | undefined;
  video?: TgFile | undefined;
  audio?: TgFile | undefined;
  voice?: TgFile | undefined;
  animation?: TgFile | undefined;
  sticker?: TgFile | undefined;
  video_note?: TgFile | undefined;
}

/** The media a message carries, if any (the largest size of a photo). */
export function mediaOf(message: TgMedia): MediaInfo | undefined {
  if (message.photo !== undefined && message.photo.length > 0) {
    const largest = message.photo.reduce((best, size) =>
      (size.width ?? 0) * (size.height ?? 0) > (best.width ?? 0) * (best.height ?? 0) ? size : best,
    );
    return fromFile("photo", largest, "image/jpeg");
  }
  // An animation also comes with a document field; it is the animation.
  const kinds: [MediaKind, TgFile | undefined][] = [
    ["animation", message.animation],
    ["video", message.video],
    ["audio", message.audio],
    ["voice", message.voice],
    ["video_note", message.video_note],
    ["sticker", message.sticker],
    ["document", message.document],
  ];
  for (const [kind, file] of kinds) {
    if (file !== undefined) {
      return fromFile(kind, file, kind === "sticker" ? stickerMime(file) : undefined);
    }
  }
  return undefined;
}

/** Telegram gives stickers no MIME type: static ones are WEBP, animated TGS, video WEBM. */
function stickerMime(file: TgFile): string {
  return file.is_animated === true
    ? "application/x-tgsticker"
    : file.is_video === true
      ? "video/webm"
      : "image/webp";
}

function fromFile(kind: MediaKind, file: TgFile, mime?: string): MediaInfo {
  const width = file.width ?? (kind === "video_note" ? file.length : undefined);
  const height = file.height ?? (kind === "video_note" ? file.length : undefined);
  const type = file.mime_type ?? mime;
  return {
    kind,
    fileId: file.file_id,
    fileUniqueId: file.file_unique_id,
    ...(type !== undefined && { mime: type }),
    ...(file.file_size !== undefined && { size: file.file_size }),
    ...(file.file_name !== undefined && { fileName: file.file_name.slice(0, 256) }),
    ...(width !== undefined && { width }),
    ...(height !== undefined && { height }),
    ...(file.duration !== undefined && { duration: file.duration }),
    ...(file.emoji !== undefined && { emoji: file.emoji }),
  };
}

const KIND_NAMES: Record<MediaKind, string> = {
  photo: "photo",
  document: "file",
  video: "video",
  audio: "audio",
  voice: "voice message",
  animation: "GIF",
  sticker: "sticker",
  video_note: "video note",
};

/** A one-line description, e.g. `[photo 1280×720, 210 KB]`. */
export function describeMedia(media: Omit<MediaInfo, "fileId" | "fileUniqueId">): string {
  const parts: string[] = [];
  if (media.fileName !== undefined) {
    parts.push(JSON.stringify(media.fileName));
  }
  if (media.width !== undefined && media.height !== undefined) {
    parts.push(`${media.width}×${media.height}`);
  }
  if (media.duration !== undefined) {
    parts.push(formatSeconds(media.duration));
  }
  if (media.size !== undefined) {
    parts.push(formatBytes(media.size));
  }
  if (media.emoji !== undefined) {
    parts.push(media.emoji);
  }
  const head = KIND_NAMES[media.kind];
  return `[${parts.length === 0 ? head : `${head} ${parts.join(", ")}`}]`;
}

/** Kinds that can be transcribed (video notes only when the config allows it). */
export const TRANSCRIBABLE: readonly MediaKind[] = ["voice", "video_note"];

/**
 * What sessions see of a message's media: no Telegram file ids. A voice or
 * video note transcribed before is described with its text:
 * `[voice message 0:12, transcribed] …`, or `[voice message 0:12, transcription failed]`.
 */
export function toDescription(media: MediaInfo): MediaSummary {
  const { fileId: _id, fileUniqueId: _unique, transcript, ...rest } = media;
  const summary: MediaSummary = {
    ...rest,
    description: describeMedia(rest),
    downloadable: DOWNLOADABLE.includes(media.kind),
  };
  if (transcript === undefined) {
    return summary;
  }
  const head = [
    KIND_NAMES[media.kind],
    ...(media.duration !== undefined ? [formatSeconds(media.duration)] : []),
  ].join(" ");
  return transcript.ok
    ? {
        ...summary,
        description: `[${head}, transcribed] ${transcript.text || "(no speech recognised)"}`,
        transcription: "ok",
        transcript: transcript.text,
      }
    : { ...summary, description: `[${head}, transcription failed]`, transcription: "failed" };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatSeconds(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

const MIME_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
  "audio/mpeg": "mp3",
  "audio/ogg": "ogg",
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
  "audio/wav": "wav",
  "application/pdf": "pdf",
  "application/zip": "zip",
  "text/plain": "txt",
  "application/x-tgsticker": "tgs",
};

const KIND_EXTENSIONS: Partial<Record<MediaKind, string>> = {
  photo: "jpg",
  voice: "ogg",
  video: "mp4",
  animation: "mp4",
  video_note: "mp4",
  sticker: "webp",
};

/**
 * The extension for a downloaded file: from the reported file name if it is
 * a plain short one, else from the MIME type or the kind; "bin" otherwise.
 */
export function extensionFor(media: Pick<MediaInfo, "kind" | "mime" | "fileName">): string {
  const fromName = /\.([a-z0-9]{1,8})$/i.exec(media.fileName ?? "")?.[1];
  if (fromName !== undefined) {
    return fromName.toLowerCase();
  }
  return (
    (media.mime !== undefined ? MIME_EXTENSIONS[media.mime.toLowerCase()] : undefined) ??
    KIND_EXTENSIONS[media.kind] ??
    "bin"
  );
}

/** The generated name a download gets: nothing in it comes from the sender. */
export function downloadName(
  chatId: number,
  messageId: number,
  media: Pick<MediaInfo, "kind" | "mime" | "fileName">,
): string {
  const chat = String(chatId).replace("-", "m");
  return `telegram-${chat}-${messageId}-${media.kind}.${extensionFor(media)}`;
}

/** Kinds a session may send. */
export type SendKind = "photo" | "document" | "video" | "audio" | "voice" | "animation" | "sticker";
export const SEND_KINDS: readonly SendKind[] = [
  "photo",
  "document",
  "video",
  "audio",
  "voice",
  "animation",
  "sticker",
];

const EXTENSION_KINDS: Record<string, SendKind> = {
  jpg: "photo",
  jpeg: "photo",
  png: "photo",
  webp: "photo",
  mp4: "video",
  mov: "video",
  webm: "video",
  gif: "animation",
  mp3: "audio",
  m4a: "audio",
  flac: "audio",
  wav: "audio",
  ogg: "voice",
  oga: "voice",
};

/** The kind to send a file as, from its extension; anything unknown is a document. */
export function kindForPath(path: string): SendKind {
  const extension = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? "";
  return EXTENSION_KINDS[extension] ?? "document";
}

/**
 * Why a set of kinds cannot go as one album, or undefined if it can: Telegram
 * albums mix photos and videos, or hold only documents, or only audio.
 */
export function albumProblem(kinds: readonly SendKind[]): string | undefined {
  if (kinds.length < 2 || kinds.length > MAX_ALBUM_FILES) {
    return `an album holds 2 to ${MAX_ALBUM_FILES} files`;
  }
  const set = new Set(kinds);
  const visual = [...set].every((kind) => kind === "photo" || kind === "video");
  const one = set.size === 1 && (set.has("document") || set.has("audio"));
  if (visual || one) {
    return undefined;
  }
  return "an album can mix photos and videos, or hold only documents or only audio; voice messages, GIFs and stickers go one at a time (send them separately, or as documents)";
}
