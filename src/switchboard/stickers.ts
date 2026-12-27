/**
 * Stickers (#163): makes sticker files from pictures and manages the bot's
 * sticker sets through the Bot API.
 *
 * The one entry point is `StickerService.run(action, actor)`: sessions reach
 * it through the `stickers` request, and code commands (#165) and app routes
 * call it the same way. Every action is validated first
 * (`parseStickersAction` in src/shared/stickers.ts); failures throw an Error
 * whose message is the reason, for the caller to pass on. Outcomes never hold
 * Telegram file ids.
 *
 * Which chats a send may go to is the caller's check (sessions: the server's
 * canSendTo; code commands: the invocation's chat).
 */

import { createHash, randomBytes } from "node:crypto";
import { lstat, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { MAX_STASHED_STICKERS } from "../shared/code-commands.js";
import type { StickerStash } from "../shared/inline.js";
import {
  fullSetName,
  type StickerCleanup,
  type StickerFile,
  type StickerInput,
  type StickerSetView,
  type StickerSource,
  type StickersAction,
  type StickersOutcome,
  setUrl,
} from "../shared/stickers.js";
import {
  cutOut,
  decode,
  decodeProblem,
  encodePng,
  fitSize,
  MAX_INPUT_BYTES,
  outline,
  posterize,
  type Rgba,
  resize,
  sniff,
  trim,
} from "./image.js";
import { type MediaInfo, mediaOf, type TgMedia } from "./media.js";
import { checkTgs, isGzip, webmEmojiProblem } from "./sticker-files.js";
import type { StashFormat, StickerSetStore, StickerStashStore } from "./sticker-store.js";
import type { SentMessage } from "./store.js";
import { checkReplyLink, type TelegramPort } from "./telegram.js";
import {
  EMOJI_VIDEO_SIDE,
  encodeVideoSticker,
  ffmpegEncoder,
  MAX_VIDEO_STICKER_BYTES,
  MAX_VIDEO_STICKER_SECONDS,
  sniffVideo,
  type VideoEncoder,
  type VideoFormat,
} from "./video-sticker.js";

/** Telegram's limits for static stickers and set thumbnails. */
export const STICKER_SIDE = 512;
export const MAX_STICKER_BYTES = 512 * 1024;
export const THUMBNAIL_SIDE = 100;
export const MAX_THUMBNAIL_BYTES = 128 * 1024;
/** A custom emoji's side: static ones are exactly this square, as video ones. */
export const EMOJI_SIDE = EMOJI_VIDEO_SIDE;
const DEFAULT_EMOJI = ["🙂"];

/** Who runs an action: deleting a set is the owner's. */
export interface StickerActor {
  userId: number;
  owner: boolean;
  /** Who sends, for the audit trail: `session <label>`, `command /name`, a job. */
  by?: string;
}

export interface StickerServiceOptions {
  telegram: Pick<TelegramPort, "callApiWithFiles" | "downloadFile">;
  store: StickerSetStore;
  /** The bot's username (set names end in _by_<it>). */
  botUsername: () => string;
  ownerId: number;
  /** A stored message's media, for sources given by message id. */
  mediaFor: (chatId: number, messageId: number) => MediaInfo | undefined;
  /** The chat a source or send means when it names none (the latest chat). */
  defaultChat: () => number;
  /** Records a sticker the bot sent from a pack in the store, as its other messages. */
  recordSent?: (sent: SentMessage) => void;
  /** Encodes video stickers; default ffmpeg on the PATH (tests pass a fake). */
  videoEncoder?: VideoEncoder;
  /** Code commands' stashed stickers, and how they get file ids (default upload). */
  stash?: { store: StickerStashStore; via: () => StickerStash };
  now?: () => number;
}

/** A sticker or photo a command stashed: its opaque id, never the file id. */
export interface StashOutcome {
  id: string;
  format: StashFormat;
  /** What was done to the picture to make it a sticker. */
  notes: string[];
}

/** Photos a command may stash, and Telegram's limit for them. */
const STASH_PHOTO_TYPES = [".jpg", ".jpeg", ".png", ".webp"];
const MAX_STASH_PHOTO_BYTES = 10 * 1024 * 1024;

/** A sticker as Telegram's getStickerSet returns it (the parts read here). */
interface TgSticker {
  file_id: string;
  file_unique_id: string;
  emoji?: string;
  custom_emoji_id?: string;
}

interface TgStickerSet {
  name: string;
  title: string;
  sticker_type?: string;
  stickers: TgSticker[];
}

/** A sticker ready to hand Telegram: a local file to upload, or a file id it already has. */
type Prepared = ({ localFile: string } | { fileId: string }) & {
  format: "static" | "video" | "animated";
};

/** What a picture is made into: a sticker, a custom emoji, or a set's thumbnail. */
type Use = "sticker" | "emoji" | "thumbnail";

export class StickerService {
  readonly #o: StickerServiceOptions;

  constructor(options: StickerServiceOptions) {
    this.#o = options;
  }

  async run(action: StickersAction, actor: StickerActor): Promise<StickersOutcome> {
    if (action.kind === "create") {
      const sticker = await this.makeFile(action.source, action.dir, action.cleanup);
      return {
        summary: `made a ${sticker.format === "video" ? "video" : `${sticker.width}×${sticker.height}`} sticker, ${Math.round(sticker.bytes / 1024)} KB: ${sticker.path}`,
        sticker,
      };
    }
    if (action.op === "list") {
      const sets = this.#o.store.all().map(
        (set): StickerSetView => ({
          name: set.name,
          title: set.title,
          url: setUrl(set.name),
          ownerId: set.ownerId,
          createdAt: set.createdAt,
        }),
      );
      return {
        summary:
          sets.length === 0
            ? "the bot has created no sticker sets"
            : `${sets.length} sticker set(s)`,
        sets,
      };
    }
    const name = fullSetName(action.name, this.#o.botUsername());
    switch (action.op) {
      case "create":
        return this.#withTemp(async (temp) => {
          const ownerId = action.userId ?? this.#o.ownerId;
          const emoji = action.type === "custom_emoji";
          const notes: string[] = [];
          const stickers = [];
          for (const input of action.stickers) {
            stickers.push(
              await this.#inputSticker(input, temp, notes, emoji ? "emoji" : "sticker"),
            );
          }
          await this.#call("createNewStickerSet", {
            user_id: ownerId,
            name,
            title: action.title,
            stickers,
            ...(emoji && { sticker_type: "custom_emoji" }),
          });
          this.#o.store.add({ name, title: action.title, ownerId, createdAt: this.#now() });
          const set = await this.#view(name);
          return {
            summary: `created ${set.url} with ${stickers.length} sticker(s)`,
            set,
            ...(notes.length > 0 && { notes }),
          };
        });
      case "add":
        return this.#withTemp(async (temp) => {
          const notes: string[] = [];
          await this.#call("addStickerToSet", {
            user_id: this.#ownerOf(name),
            name,
            sticker: await this.#inputSticker(action.sticker, temp, notes, await this.#useOf(name)),
          });
          const set = await this.#view(name);
          return {
            summary: `added sticker ${(set.count ?? 1) - 1} to ${set.url}`,
            set,
            ...(notes.length > 0 && { notes }),
          };
        });
      case "remove": {
        const sticker = await this.#at(name, action.position);
        await this.#call("deleteStickerFromSet", { sticker: sticker.file_id });
        return {
          summary: `removed sticker ${action.position} from ${setUrl(name)}`,
          set: await this.#view(name),
        };
      }
      case "move": {
        const sticker = await this.#at(name, action.position);
        await this.#call("setStickerPositionInSet", {
          sticker: sticker.file_id,
          position: action.to,
        });
        return {
          summary: `moved sticker ${action.position} to ${action.to}`,
          set: await this.#view(name),
        };
      }
      case "replace":
        return this.#withTemp(async (temp) => {
          const notes: string[] = [];
          const old = await this.#at(name, action.position);
          await this.#call("replaceStickerInSet", {
            user_id: this.#ownerOf(name),
            name,
            old_sticker: old.file_id,
            sticker: await this.#inputSticker(action.sticker, temp, notes, await this.#useOf(name)),
          });
          return {
            summary: `replaced sticker ${action.position}`,
            set: await this.#view(name),
            ...(notes.length > 0 && { notes }),
          };
        });
      case "emoji": {
        const sticker = await this.#at(name, action.position);
        await this.#call("setStickerEmojiList", {
          sticker: sticker.file_id,
          emoji_list: action.emoji,
        });
        return { summary: `sticker ${action.position} now stands for ${action.emoji.join("")}` };
      }
      case "keywords": {
        const sticker = await this.#at(name, action.position);
        await this.#call("setStickerKeywords", {
          sticker: sticker.file_id,
          keywords: action.keywords,
        });
        return {
          summary: `set ${action.keywords.length} keyword(s) on sticker ${action.position}`,
        };
      }
      case "title":
        await this.#call("setStickerSetTitle", { name, title: action.title });
        this.#o.store.setTitle(name, action.title);
        return { summary: `renamed ${setUrl(name)} to ${JSON.stringify(action.title)}` };
      case "thumbnail":
        return this.#withTemp(async (temp) => {
          const notes: string[] = [];
          const thumbnail =
            action.source === undefined
              ? undefined
              : await this.#prepare(action.source, temp, notes, "thumbnail");
          await this.#call("setStickerSetThumbnail", {
            name,
            user_id: this.#ownerOf(name),
            format: thumbnail?.format ?? "static",
            ...(thumbnail !== undefined && {
              thumbnail:
                "fileId" in thumbnail ? thumbnail.fileId : { localFile: thumbnail.localFile },
            }),
          });
          return {
            summary:
              thumbnail === undefined
                ? "cleared the set's thumbnail (Telegram shows the first sticker)"
                : "set the thumbnail",
            ...(notes.length > 0 && { notes }),
          };
        });
      case "delete":
        if (!actor.owner) {
          throw new Error("only the bot's owner may delete a sticker set");
        }
        await this.#call("deleteStickerSet", { name });
        this.#o.store.remove(name);
        return { summary: `deleted ${name}` };
      case "info":
        return this.#info(name);
      case "send": {
        const sticker = await this.#at(name, action.position);
        const chatId = action.chatId ?? this.#o.defaultChat();
        const sent = (await this.#call("sendSticker", {
          chat_id: chatId,
          sticker: sticker.file_id,
          ...(action.threadId !== undefined && { message_thread_id: action.threadId }),
          ...(action.replyTo !== undefined && {
            reply_parameters: { message_id: action.replyTo, allow_sending_without_reply: true },
          }),
        })) as ({ message_id?: number } & TgMedia) | undefined;
        const messageId = sent?.message_id;
        let replyFallback: string | undefined;
        if (sent !== undefined) {
          checkReplyLink(sent, action.replyTo, (reason) => {
            replyFallback = reason;
          });
        }
        if (messageId !== undefined) {
          const media = sent === undefined ? undefined : mediaOf(sent);
          this.#o.recordSent?.({
            chatId,
            threadId: action.threadId,
            messageIds: [messageId],
            text: "[file]",
            by: actor.by ?? "switchboard",
            ...(action.replyTo !== undefined &&
              replyFallback === undefined && { replyTo: action.replyTo }),
            ...(media !== undefined && { media }),
          });
        }
        return {
          summary:
            `sent sticker ${action.position} of ${name} to chat ${chatId}` +
            (messageId !== undefined ? ` (message #${messageId})` : "") +
            (action.replyTo !== undefined && replyFallback === undefined
              ? `, a reply to message #${action.replyTo}`
              : ""),
          ...(messageId !== undefined && { messageId }),
          ...(replyFallback !== undefined && { replyFallback }),
        };
      }
    }
  }

  /**
   * Stashes a picture as a sticker for a code command's inline answers: it is
   * made a sticker as for a pack, handed to Telegram (uploadStickerFile, or
   * posted to the stash chat and deleted), and kept by its file id under an
   * opaque id, which is returned. A command keeps at most MAX_STASHED_STICKERS.
   */
  async stash(
    command: string,
    source: StickerSource,
    as: "sticker" | "photo" = "sticker",
  ): Promise<StashOutcome> {
    const stash = this.#stash();
    if (stash.store.count(command) >= MAX_STASHED_STICKERS) {
      throw new Error(
        `a command keeps at most ${MAX_STASHED_STICKERS} stashed stickers and photos; drop some first`,
      );
    }
    if (!("path" in source)) {
      throw new Error("a stashed sticker's source is a file: {path}");
    }
    if (as === "photo") {
      const fileId = await this.#photoFileIdOf(source.path, stash.via());
      const id = randomBytes(9).toString("base64url");
      stash.store.add({
        id,
        command,
        fileId,
        format: "photo",
        createdAt: (this.#o.now ?? Date.now)(),
      });
      return { id, format: "photo", notes: [] };
    }
    return this.#withTemp(async (temp) => {
      const notes: string[] = [];
      const prepared = await this.#prepare(source, temp, notes, "sticker");
      if (!("localFile" in prepared)) {
        throw new Error("a stashed sticker's source is a file: {path}");
      }
      if (prepared.format === "animated") {
        throw new Error("a stashed sticker is a static or video one, not a TGS animation");
      }
      const format = prepared.format;
      const fileId = await this.#fileIdOf(prepared.localFile, stash.via());
      const id = randomBytes(9).toString("base64url");
      stash.store.add({
        id,
        command,
        fileId,
        format,
        createdAt: (this.#o.now ?? Date.now)(),
      });
      return { id, format, notes };
    });
  }

  /** Drops a command's stashed sticker; false when it had none by that id. */
  unstash(command: string, id: string): boolean {
    return this.#stash().store.drop(command, id);
  }

  /** A command's stashed stickers' and photos' ids, oldest first. */
  stashed(command: string): { id: string; format: StashFormat }[] {
    return this.#stash()
      .store.list(command)
      .map((sticker) => ({ id: sticker.id, format: sticker.format }));
  }

  /** The file id of a command's stashed sticker or photo, for an inline answer; undefined when unknown. */
  stashedFile(command: string, id: string): { fileId: string; format: StashFormat } | undefined {
    const stashed = this.#o.stash?.store.get(command, id);
    return stashed === undefined ? undefined : { fileId: stashed.fileId, format: stashed.format };
  }

  #stash(): NonNullable<StickerServiceOptions["stash"]> {
    if (this.#o.stash === undefined) {
      throw new Error("this switchboard keeps no stashed stickers");
    }
    return this.#o.stash;
  }

  /**
   * A sticker file's Telegram file id, by posting it to the stash chat (the
   * owner's by default) and deleting it at once. Not uploadStickerFile: its
   * file ids are for sticker sets only, and inline answers refuse them.
   */
  async #fileIdOf(localFile: string, via: StickerStash): Promise<string> {
    const sent = (await this.#postToStash(via, "sendSticker", { sticker: { localFile } })) as
      | { sticker?: { file_id?: unknown } }
      | undefined;
    if (typeof sent?.sticker?.file_id !== "string") {
      throw new Error("Telegram returned no sticker for the stash chat's message");
    }
    return sent.sticker.file_id;
  }

  /** A photo's Telegram file id, posted to the stash chat as for stickers. */
  async #photoFileIdOf(file: string, via: StickerStash): Promise<string> {
    if (!path.isAbsolute(file)) {
      throw new Error("a stashed photo's source must be an absolute path");
    }
    if (!STASH_PHOTO_TYPES.includes(path.extname(file).toLowerCase())) {
      throw new Error(`a stashed photo must be a ${STASH_PHOTO_TYPES.join(", ")} file`);
    }
    const info = await lstat(file).catch(() => undefined);
    if (info === undefined || !info.isFile()) {
      throw new Error("a stashed photo's source must be a file");
    }
    if (info.size > MAX_STASH_PHOTO_BYTES) {
      throw new Error("a stashed photo must be at most 10 MB");
    }
    const sent = (await this.#postToStash(via, "sendPhoto", { photo: { localFile: file } })) as
      | { photo?: { file_id?: unknown }[] }
      | undefined;
    // Telegram gives the sizes smallest first; the largest is the one to post.
    const largest = sent?.photo?.at(-1)?.file_id;
    if (typeof largest !== "string") {
      throw new Error("Telegram returned no photo for the stash chat's message");
    }
    return largest;
  }

  /** Posts to the stash chat silently, deleting the message at once; returns what Telegram sent. */
  async #postToStash(
    via: StickerStash,
    method: "sendSticker" | "sendPhoto",
    payload: Record<string, unknown>,
  ): Promise<unknown> {
    const chatId = via === "owner" ? this.#o.ownerId : via.chatId;
    const sent = (await this.#call(method, {
      chat_id: chatId,
      ...payload,
      disable_notification: true,
    })) as { message_id?: unknown } | undefined;
    if (typeof sent?.message_id === "number") {
      // Only the file id was wanted; the message goes at once (a failure leaves it, harmless).
      await this.#call("deleteMessage", { chat_id: chatId, message_id: sent.message_id }).catch(
        () => undefined,
      );
    }
    return sent;
  }

  /**
   * Makes a sticker file into `dir`, under a name from its content: a 512 px
   * PNG from a picture (PNG or JPEG, with optional clean-up), or a WebM VP9
   * video sticker from a GIF or short video (needs ffmpeg). Throws with the reason.
   */
  async makeFile(
    source: StickerSource,
    dir: string,
    cleanup?: StickerCleanup,
  ): Promise<StickerFile> {
    if (!path.isAbsolute(dir)) {
      throw new Error("dir must be an absolute path");
    }
    const info = await stat(dir).catch(() => undefined);
    if (info === undefined || !info.isDirectory()) {
      throw new Error(`${dir} is not a directory`);
    }
    return this.#withTemp(async (temp) => {
      const bytes = await this.#read(source, temp);
      const video = sniffVideo(bytes);
      let data: Buffer;
      let width: number | undefined;
      let height: number | undefined;
      let extension: "png" | "webm";
      if (video !== undefined) {
        const webm = await this.#video(bytes, video, temp);
        data = await readFile(webm);
        extension = "webm";
      } else {
        const png = makeStickerPng(bytes, cleanup);
        data = png.data;
        width = png.width;
        height = png.height;
        extension = "png";
      }
      const name = `sticker-${createHash("sha256").update(data).digest("hex").slice(0, 12)}.${extension}`;
      const destination = path.join(dir, name);
      if ((await lstat(destination).catch(() => undefined))?.isSymbolicLink()) {
        throw new Error(`${destination} is a symbolic link`);
      }
      await writeFile(destination, data, { mode: 0o644 });
      return {
        path: destination,
        format: extension === "webm" ? "video" : "static",
        bytes: data.length,
        ...(width !== undefined && height !== undefined && { width, height }),
      };
    });
  }

  /**
   * A GIF or video, written to a temporary file, encoded as a video sticker
   * (with `square`, a custom emoji of that side); returns its path.
   */
  async #video(
    bytes: Uint8Array,
    format: VideoFormat,
    temp: string,
    square?: number,
  ): Promise<string> {
    const input = path.join(temp, `input-${Math.random().toString(36).slice(2)}.${format}`);
    const output = path.join(temp, `video-${Math.random().toString(36).slice(2)}.webm`);
    await writeFile(input, bytes);
    await encodeVideoSticker(this.#o.videoEncoder ?? ffmpegEncoder(), input, output, square);
    return output;
  }

  /** What a set's new stickers are made into: custom emoji for an emoji set, else stickers. */
  async #useOf(name: string): Promise<"sticker" | "emoji"> {
    return (await this.#set(name)).sticker_type === "custom_emoji" ? "emoji" : "sticker";
  }

  async #info(name: string): Promise<StickersOutcome> {
    const set = await this.#view(name);
    return { summary: `${set.title}: ${set.count} sticker(s), ${set.url}`, set };
  }

  /** The InputSticker for a set call. */
  async #inputSticker(
    input: StickerInput,
    temp: string,
    notes: string[],
    use: "sticker" | "emoji",
  ): Promise<Record<string, unknown>> {
    const prepared = await this.#prepare(input.source, temp, notes, use);
    return {
      sticker: "fileId" in prepared ? prepared.fileId : { localFile: prepared.localFile },
      format: prepared.format,
      emoji_list: input.emoji ?? DEFAULT_EMOJI,
      ...(input.keywords !== undefined && { keywords: input.keywords }),
    };
  }

  /**
   * A picture as Telegram takes it for a sticker (512 on its longest side),
   * a custom emoji or a thumbnail (100×100): a received sticker by its file
   * id (an emoji's is read and made to fit, but for TGS); a TGS animation,
   * checked; a file that already fits as it is; a PNG or JPEG converted to
   * fit, or a GIF or video encoded as a video sticker (noted).
   */
  async #prepare(
    source: StickerSource,
    temp: string,
    notes: string[],
    use: Use,
  ): Promise<Prepared> {
    if ("messageId" in source) {
      const media = this.#media(source);
      if (media.kind === "sticker" && use !== "thumbnail") {
        if (media.mime === "application/x-tgsticker") {
          // TGS animations are on a 512 canvas for stickers and emoji alike.
          return { fileId: media.fileId, format: "animated" };
        }
        if (use === "sticker") {
          return {
            fileId: media.fileId,
            format: media.mime === "video/webm" ? "video" : "static",
          };
        }
      }
    }
    const bytes = await this.#read(source, temp);
    const file = path.join(temp, `${use}-${notes.length}-${Math.random().toString(36).slice(2)}`);
    if (isGzip(bytes)) {
      if (use === "thumbnail") {
        throw new Error("a set's thumbnail here is a picture (PNG or JPEG), not a TGS animation");
      }
      checkTgs(bytes);
      await writeFile(`${file}.tgs`, bytes);
      return { localFile: `${file}.tgs`, format: "animated" };
    }
    const video = sniffVideo(bytes);
    if (use === "emoji" && video !== undefined) {
      const problem =
        video === "webm"
          ? webmEmojiProblem(bytes, EMOJI_SIDE, MAX_VIDEO_STICKER_BYTES, MAX_VIDEO_STICKER_SECONDS)
          : `it is a ${video.toUpperCase()}`;
      if (problem === undefined) {
        await writeFile(`${file}.webm`, bytes);
        return { localFile: `${file}.webm`, format: "video" };
      }
      try {
        const encoded = await this.#video(bytes, video, temp, EMOJI_SIDE);
        notes.push(
          `encoded a ${video.toUpperCase()} as a ${EMOJI_SIDE}×${EMOJI_SIDE} WebM custom emoji (${problem})`,
        );
        return { localFile: encoded, format: "video" };
      } catch (error) {
        throw new Error(
          `the ${video.toUpperCase()} won't do as a custom emoji as it is (${problem}), and re-encoding failed: ${(error as Error).message}`,
        );
      }
    }
    if (
      video === "webm" &&
      bytes.length <= (use === "sticker" ? MAX_VIDEO_STICKER_BYTES : MAX_THUMBNAIL_BYTES)
    ) {
      await writeFile(`${file}.webm`, bytes);
      return { localFile: `${file}.webm`, format: "video" };
    }
    if (video !== undefined) {
      if (use === "thumbnail") {
        throw new Error("a set's thumbnail here is a picture (PNG or JPEG), not a video");
      }
      notes.push(`encoded a ${video.toUpperCase()} as a WebM video sticker`);
      return { localFile: await this.#video(bytes, video, temp), format: "video" };
    }
    const header = sniff(bytes);
    const fits =
      header !== undefined &&
      (header.format === "png" || header.format === "webp") &&
      (use === "sticker"
        ? Math.max(header.width, header.height) === STICKER_SIDE &&
          bytes.length <= MAX_STICKER_BYTES
        : use === "emoji"
          ? header.width === EMOJI_SIDE &&
            header.height === EMOJI_SIDE &&
            bytes.length <= MAX_STICKER_BYTES
          : header.width === THUMBNAIL_SIDE &&
            header.height === THUMBNAIL_SIDE &&
            bytes.length <= MAX_THUMBNAIL_BYTES);
    if (fits) {
      const name = `${file}.${header.format}`;
      await writeFile(name, bytes);
      return { localFile: name, format: "static" };
    }
    const converted = use === "sticker" ? makeStickerPng(bytes) : makeThumbnailPng(bytes);
    notes.push(
      `converted a ${header?.width ?? "?"}×${header?.height ?? "?"} ${header?.format ?? "picture"} to a ${converted.width}×${converted.height} PNG`,
    );
    await writeFile(`${file}.png`, converted.data);
    return { localFile: `${file}.png`, format: "static" };
  }

  /** The bytes of a source: a local file, or a stored message's media downloaded. */
  async #read(source: StickerSource, temp: string): Promise<Uint8Array> {
    if ("path" in source) {
      if (!path.isAbsolute(source.path)) {
        throw new Error(`${source.path}: paths must be absolute`);
      }
      const info = await stat(source.path).catch(() => undefined);
      if (info === undefined || !info.isFile()) {
        throw new Error(`${source.path} is not a readable file`);
      }
      if (info.size > MAX_INPUT_BYTES) {
        throw new Error(`${source.path} is larger than 20 MB`);
      }
      return readFile(source.path);
    }
    const media = this.#media(source);
    if (media.kind !== "photo" && media.kind !== "document" && media.kind !== "sticker") {
      throw new Error(`message ${source.messageId} holds a ${media.kind}, not a picture`);
    }
    if (media.size !== undefined && media.size > MAX_INPUT_BYTES) {
      throw new Error("the picture is larger than 20 MB");
    }
    const file = path.join(temp, `download-${source.messageId}`);
    await this.#o.telegram.downloadFile(media.fileId, file);
    return readFile(file);
  }

  #media(source: { messageId: number; chatId?: number }): MediaInfo {
    const chatId = source.chatId ?? this.#o.defaultChat();
    const media = this.#o.mediaFor(chatId, source.messageId);
    if (media === undefined) {
      throw new Error(`message ${source.messageId} in chat ${chatId} has no stored media`);
    }
    return media;
  }

  async #view(name: string): Promise<StickerSetView> {
    const set = await this.#set(name);
    const stored = this.#o.store.get(name);
    return {
      name: set.name,
      title: set.title,
      url: setUrl(set.name),
      count: set.stickers.length,
      ...(typeof set.sticker_type === "string" && { type: set.sticker_type }),
      stickers: set.stickers.map((sticker, position) => ({
        position,
        fileUniqueId: sticker.file_unique_id,
        ...(sticker.emoji !== undefined && { emoji: sticker.emoji }),
        ...(typeof sticker.custom_emoji_id === "string" && {
          customEmojiId: sticker.custom_emoji_id,
        }),
      })),
      ...(stored !== undefined && { ownerId: stored.ownerId, createdAt: stored.createdAt }),
    };
  }

  async #set(name: string): Promise<TgStickerSet> {
    const set = (await this.#call("getStickerSet", { name })) as TgStickerSet | undefined;
    if (set === undefined || !Array.isArray(set.stickers)) {
      throw new Error(`Telegram returned no sticker set ${name}`);
    }
    return set;
  }

  /** The sticker at a position (negative counts from the end). */
  async #at(name: string, position: number): Promise<TgSticker> {
    const { stickers } = await this.#set(name);
    const index = position < 0 ? stickers.length + position : position;
    const sticker = stickers[index];
    if (sticker === undefined) {
      throw new Error(`the set has ${stickers.length} sticker(s); there is none at ${position}`);
    }
    return sticker;
  }

  /** The user a set belongs to: as stored for sets the bot made, else the owner. */
  #ownerOf(name: string): number {
    return this.#o.store.get(name)?.ownerId ?? this.#o.ownerId;
  }

  async #call(method: string, params: Record<string, unknown>): Promise<unknown> {
    try {
      return await this.#o.telegram.callApiWithFiles(method, params);
    } catch (error) {
      throw new Error(`Telegram refused ${method}: ${(error as Error).message}`);
    }
  }

  async #withTemp<T>(work: (dir: string) => Promise<T>): Promise<T> {
    const dir = await mkdtemp(path.join(tmpdir(), "teleclaude-sticker-"));
    try {
      return await work(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  #now(): number {
    return (this.#o.now ?? Date.now)();
  }
}

/** A PNG and its size. */
export interface Png {
  data: Buffer;
  width: number;
  height: number;
}

/**
 * Makes a sticker PNG: decode (PNG or JPEG, checked first), clean up, fit to
 * 512 on the longest side, encode; colours are rounded step by step until it
 * is under Telegram's 512 KB. Deterministic: the same input gives the same file.
 */
export function makeStickerPng(bytes: Uint8Array, cleanup: StickerCleanup = {}): Png {
  let image = decode(bytes);
  if (cleanup.cutout !== undefined && cleanup.cutout !== false) {
    const tolerance = typeof cleanup.cutout === "object" ? cleanup.cutout.tolerance : undefined;
    image = cutOut(image, tolerance).image;
  }
  if (cleanup.trim ?? cleanup.cutout !== undefined) {
    image = trim(image);
  }
  const border = cleanup.outline ?? 0;
  if (border > 0) {
    // Fit first so the outline's width is in the result's pixels, leaving room for it.
    const inner = fitSize(image.width, image.height, STICKER_SIDE - 2 * (border + 1));
    image = outline(resize(image, inner.width, inner.height), border);
  }
  const size = fitSize(image.width, image.height, STICKER_SIDE);
  return encodeUnder(resize(image, size.width, size.height), MAX_STICKER_BYTES);
}

/** A 100×100 PNG, a thumbnail or a custom emoji: fitted, centred on a transparent square. */
export function makeThumbnailPng(bytes: Uint8Array): Png {
  const header = sniff(bytes);
  const problem = decodeProblem(header, bytes.length);
  if (problem !== undefined) {
    throw new Error(problem);
  }
  const image = decode(bytes);
  const size = fitSize(image.width, image.height, THUMBNAIL_SIDE);
  const small = resize(image, size.width, size.height);
  const square: Rgba = {
    width: THUMBNAIL_SIDE,
    height: THUMBNAIL_SIDE,
    data: new Uint8Array(THUMBNAIL_SIDE * THUMBNAIL_SIDE * 4),
  };
  const left = Math.floor((THUMBNAIL_SIDE - small.width) / 2);
  const top = Math.floor((THUMBNAIL_SIDE - small.height) / 2);
  for (let y = 0; y < small.height; y++) {
    square.data.set(
      small.data.subarray(y * small.width * 4, (y + 1) * small.width * 4),
      ((top + y) * THUMBNAIL_SIDE + left) * 4,
    );
  }
  return encodeUnder(square, MAX_THUMBNAIL_BYTES);
}

function encodeUnder(image: Rgba, limit: number): Png {
  for (const bits of [8, 7, 6, 5, 4]) {
    const data = encodePng(bits === 8 ? image : posterize(image, bits));
    if (data.length <= limit) {
      return { data, width: image.width, height: image.height };
    }
  }
  throw new Error(`the picture doesn't fit in ${limit / 1024} KB even with fewer colours`);
}
