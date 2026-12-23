import { randomUUID } from "node:crypto";
import { open } from "node:fs/promises";
import type { AdminAction, AdminOutcome, BotProfileChange } from "../shared/admin.js";
import type { BotProfileAsk, BotProfileOutcome, BotProfileState } from "../shared/protocol.js";
import type { TelegramPort } from "./telegram.js";

/**
 * The bot's own profile (docs/admin.md#the-bots-own-profile): its name, description, short
 * description (each per language) and profile photo. A change goes through the admin service, so
 * it is recorded with the session that asked and, when asked for (or for sessions of other OS
 * users), waits for the owner's ✅ Apply. A new photo is read when it is asked for and held here,
 * in memory, until the change is made or dropped: the session may change or delete its file
 * meanwhile, and an upload's copy is gone once its connection closes. Texts never reach the log,
 * only their lengths.
 */

/**
 * The Bot API's limits on uploads (core.telegram.org/bots/api#sending-files): 10 MB for photos,
 * 50 MB for other files, such as the MPEG4 of an animated profile photo.
 */
export const MAX_STATIC_PHOTO_BYTES = 10 * 1024 * 1024;
export const MAX_ANIMATED_PHOTO_BYTES = 50 * 1024 * 1024;

/** A photo is dropped this long after it was held, if nothing claimed or dropped it first. */
const HOLD_MS = 15 * 60 * 1000;

export type PhotoFormat = "jpeg" | "mp4";

/**
 * What a file's first bytes say it is, of what setMyProfilePhoto takes: a JPEG (a static
 * photo, InputProfilePhotoStatic) or an MPEG4 (an animated one, InputProfilePhotoAnimated).
 */
export function photoFormat(head: Uint8Array): PhotoFormat | undefined {
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) {
    return "jpeg";
  }
  if (
    head.length >= 8 &&
    head[4] === 0x66 && // f
    head[5] === 0x74 && // t
    head[6] === 0x79 && // y
    head[7] === 0x70 // p
  ) {
    return "mp4";
  }
  return undefined;
}

/** Reads a photo, refusing what setMyProfilePhoto would not take. */
export async function readPhoto(file: string): Promise<{ bytes: Buffer; format: PhotoFormat }> {
  const handle = await open(file, "r").catch((error: unknown) => {
    throw new Error(`cannot open the photo: ${(error as Error).message}`);
  });
  try {
    const info = await handle.stat();
    if (!info.isFile()) {
      throw new Error("the photo must be a file");
    }
    if (info.size > MAX_ANIMATED_PHOTO_BYTES) {
      throw new Error("the photo is larger than 50 MB, which Telegram accepts at most from bots");
    }
    const bytes = await handle.readFile();
    const format = photoFormat(bytes);
    if (format === undefined) {
      throw new Error(
        "the photo must be a JPEG (a static photo) or an MPEG4 video (an animated one); " +
          "convert it first (Telegram takes no PNG or other formats for a bot's profile photo)",
      );
    }
    if (format === "jpeg" && bytes.length > MAX_STATIC_PHOTO_BYTES) {
      throw new Error("a JPEG profile photo may be 10 MB at most (Telegram's limit for photos)");
    }
    return { bytes, format };
  } finally {
    await handle.close();
  }
}

export interface BotProfileDeps {
  telegram: Pick<TelegramPort, "callApi" | "callApiWithFiles">;
  botId: number;
  /** The bot's username, when known. */
  username?: () => string | undefined;
  /** The admin service's request: made at once, or after the owner's confirmation. */
  request: (action: AdminAction, confirm: boolean) => Promise<AdminOutcome>;
  /** A change made, by field (name, description, short-description, photo, remove-photo). */
  changed?: (field: string) => void;
  log: (line: string) => void;
  holdMs?: number;
}

type ProfileAction = Extract<AdminAction, { kind: "bot-profile" }>;

export class BotProfileService {
  readonly #deps: BotProfileDeps;
  readonly #held = new Map<string, { bytes: Buffer; timer: NodeJS.Timeout }>();

  constructor(deps: BotProfileDeps) {
    this.#deps = deps;
  }

  /** How many photos are held for changes not yet made. */
  get held(): number {
    return this.#held.size;
  }

  /** A bot-profile request; the photo, if any, by a path the switchboard may open. */
  async handle(ask: BotProfileAsk): Promise<BotProfileOutcome> {
    if (ask.action === "get") {
      return {
        status: "done",
        summary: "the bot's profile",
        profile: await this.get(ask.languageCode),
      };
    }
    const change: BotProfileChange = {
      ...(ask.languageCode !== undefined && { languageCode: ask.languageCode }),
      ...(ask.name !== undefined && { name: ask.name }),
      ...(ask.description !== undefined && { description: ask.description }),
      ...(ask.shortDescription !== undefined && { shortDescription: ask.shortDescription }),
      ...(ask.removePhoto === true && { removePhoto: true }),
    };
    if (ask.photo !== undefined) {
      if (ask.photo.path === undefined) {
        throw new Error("the photo's upload was not resolved to a file");
      }
      const photo = await readPhoto(ask.photo.path);
      if (ask.mainFrame !== undefined && photo.format !== "mp4") {
        throw new Error("mainFrame is for an animated photo (an MPEG4 video), not a JPEG");
      }
      change.photo = {
        staged: this.#hold(photo.bytes),
        format: photo.format,
        bytes: photo.bytes.length,
        ...(ask.mainFrame !== undefined && { mainFrame: ask.mainFrame }),
      };
    }
    const action: ProfileAction = { kind: "bot-profile", ...change };
    let outcome: AdminOutcome;
    try {
      outcome = await this.#deps.request(action, ask.confirm === true);
    } catch (error) {
      this.drop(action);
      throw error;
    }
    if (outcome.status === "pending") {
      return {
        status: "pending",
        summary: outcome.summary,
        ...(outcome.actionId !== undefined && { actionId: outcome.actionId }),
      };
    }
    return { status: "done", summary: outcome.summary };
  }

  /** The profile as Telegram reports it, for a language (the default texts without one). */
  async get(languageCode?: string): Promise<BotProfileState> {
    const params = languageCode === undefined ? {} : { language_code: languageCode };
    const call = this.#deps.telegram.callApi.bind(this.#deps.telegram);
    const [name, description, short] = await Promise.all([
      call("getMyName", params),
      call("getMyDescription", params),
      call("getMyShortDescription", params),
    ]);
    const field = (value: unknown, key: string): string => {
      const text = (value as Record<string, unknown> | null)?.[key];
      return typeof text === "string" ? text : "";
    };
    let photos = 0;
    try {
      const result = await call("getUserProfilePhotos", { user_id: this.#deps.botId, limit: 1 });
      const count = (result as { total_count?: unknown } | null)?.total_count;
      photos = typeof count === "number" ? count : 0;
    } catch (error) {
      this.#deps.log(`reading the bot's profile photos failed: ${(error as Error).message}`);
    }
    const username = this.#deps.username?.();
    return {
      ...(username !== undefined && { username }),
      ...(languageCode !== undefined && { languageCode }),
      name: field(name, "name"),
      description: field(description, "description"),
      shortDescription: field(short, "short_description"),
      photos,
    };
  }

  /** Makes a change (at once, or once the owner confirmed it); returns a summary. */
  async apply(action: ProfileAction): Promise<string> {
    const telegram = this.#deps.telegram;
    const language =
      action.languageCode === undefined ? {} : { language_code: action.languageCode };
    const bytes =
      action.photo === undefined ? undefined : this.#held.get(action.photo.staged)?.bytes;
    if (action.photo !== undefined && bytes === undefined) {
      throw new Error(
        "the new photo is no longer held (the switchboard restarted, or it waited too long); ask again",
      );
    }
    const done: string[] = [];
    const step = async (field: string, label: string, run: () => Promise<unknown>) => {
      try {
        await run();
      } catch (error) {
        const before = done.length > 0 ? `changed the ${done.join(", ")}, then ` : "";
        throw new Error(`${before}changing the ${label} failed: ${(error as Error).message}`);
      }
      done.push(label);
      this.#deps.changed?.(field);
    };
    const lengths: string[] = [];
    try {
      if (action.name !== undefined) {
        lengths.push(`name ${action.name.length}`);
        await step("name", "name", () =>
          telegram.callApi("setMyName", { name: action.name, ...language }),
        );
      }
      if (action.description !== undefined) {
        lengths.push(`description ${action.description.length}`);
        await step("description", "description", () =>
          telegram.callApi("setMyDescription", { description: action.description, ...language }),
        );
      }
      if (action.shortDescription !== undefined) {
        lengths.push(`short description ${action.shortDescription.length}`);
        await step("short-description", "short description", () =>
          telegram.callApi("setMyShortDescription", {
            short_description: action.shortDescription,
            ...language,
          }),
        );
      }
      const photo = action.photo;
      if (photo !== undefined && bytes !== undefined) {
        lengths.push(`photo ${photo.format} ${bytes.length} bytes`);
        const input =
          photo.format === "jpeg"
            ? { type: "static", photo: { localBytes: bytes } }
            : {
                type: "animated",
                animation: { localBytes: bytes },
                ...(photo.mainFrame !== undefined && { main_frame_timestamp: photo.mainFrame }),
              };
        await step("photo", "profile photo", () =>
          telegram.callApiWithFiles("setMyProfilePhoto", { photo: input }),
        );
      }
      if (action.removePhoto === true) {
        lengths.push("photo removed");
        await step("remove-photo", "profile photo (removed)", () =>
          telegram.callApi("removeMyProfilePhoto", {}),
        );
      }
    } finally {
      this.drop(action);
    }
    this.#deps.log(
      `bot profile changed${action.languageCode !== undefined ? ` (${action.languageCode})` : ""}: ` +
        lengths.join(", "),
    );
    return `changed the bot's ${done.join(", ")}`;
  }

  /** Releases what an action holds (its photo); for any action, a no-op for others. */
  drop(action: AdminAction): void {
    if (action.kind !== "bot-profile" || action.photo === undefined) {
      return;
    }
    const held = this.#held.get(action.photo.staged);
    if (held !== undefined) {
      clearTimeout(held.timer);
      this.#held.delete(action.photo.staged);
    }
  }

  stopAll(): void {
    for (const held of this.#held.values()) {
      clearTimeout(held.timer);
    }
    this.#held.clear();
  }

  #hold(bytes: Buffer): string {
    const key = randomUUID();
    const timer = setTimeout(() => this.#held.delete(key), this.#deps.holdMs ?? HOLD_MS);
    timer.unref();
    this.#held.set(key, { bytes, timer });
    return key;
  }
}
