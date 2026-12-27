import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import jpeg from "jpeg-js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { tgs, webm } from "../../test/fixtures/sticker-files.js";
import { fullSetName, parseStickersAction } from "../shared/stickers.js";
import {
  cutOut,
  decode,
  decodeProblem,
  encodePng,
  fitSize,
  outline,
  type Rgba,
  resize,
  sniff,
  trim,
} from "./image.js";
import type { MediaInfo } from "./media.js";
import { makeStickerPng, makeThumbnailPng, StickerService } from "./stickers.js";
import { MessageStore } from "./store.js";
import { withInputFiles } from "./telegram.js";
import { ffmpegEncoder, sniffVideo } from "./video-sticker.js";

/** A picture: a red disc on a white background, `size` square. */
function disc(size: number, background: [number, number, number] = [255, 255, 255]): Rgba {
  const data = new Uint8Array(size * size * 4);
  const r = size / 3;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const o = (y * size + x) * 4;
      const inside = (x - size / 2) ** 2 + (y - size / 2) ** 2 < r * r;
      const [cr, cg, cb] = inside ? [220, 20, 30] : background;
      data[o] = cr;
      data[o + 1] = cg;
      data[o + 2] = cb;
      data[o + 3] = 255;
    }
  }
  return { width: size, height: size, data };
}

const alphaAt = (image: Rgba, x: number, y: number) => image.data[(y * image.width + x) * 4 + 3];

describe("image", () => {
  it("round-trips RGBA through its PNG encoder and decoder", () => {
    const image = disc(37);
    image.data[3] = 7; // some transparency
    const png = encodePng(image);
    expect(sniff(png)).toEqual({ format: "png", width: 37, height: 37 });
    expect(decode(png)).toEqual(image);
  });

  it("reads the size of JPEG, GIF and WEBP pictures from their headers", () => {
    const rgba = disc(40);
    const jpg = jpeg.encode({ width: 40, height: 40, data: Buffer.from(rgba.data) }, 90).data;
    expect(sniff(jpg)).toEqual({ format: "jpeg", width: 40, height: 40 });
    expect(decode(jpg).width).toBe(40);
    const gif = Buffer.from("GIF89a\x20\x00\x10\x00\x00\x00\x00", "latin1");
    expect(sniff(gif)).toEqual({ format: "gif", width: 32, height: 16 });
    const webp = Buffer.alloc(30);
    webp.write("RIFF", 0, "latin1");
    webp.write("WEBPVP8X", 8, "latin1");
    webp.writeUIntLE(511, 24, 3);
    webp.writeUIntLE(299, 27, 3);
    expect(sniff(webp)).toEqual({ format: "webp", width: 512, height: 300 });
    expect(sniff(Buffer.from("not a picture at all, really"))).toBeUndefined();
  });

  it("refuses what it can't or shouldn't decode, before decoding", () => {
    expect(decodeProblem(undefined, 10)).toMatch(/not a PNG or JPEG/);
    expect(decodeProblem({ format: "webp", width: 1, height: 1 }, 10)).toMatch(/WEBP/);
    expect(decodeProblem({ format: "png", width: 9000, height: 10 }, 10)).toMatch(/8192/);
    expect(decodeProblem({ format: "png", width: 5000, height: 5000 }, 10)).toMatch(/megapixels/);
    expect(decodeProblem({ format: "png", width: 5, height: 5 }, 30 * 1024 * 1024)).toMatch(
      /20 MB/,
    );
    // A PNG header claiming a huge size is refused without inflating anything.
    const png = encodePng(disc(4));
    png.writeUInt32BE(100_000, 16);
    expect(() => decode(png)).toThrow(/8192/);
  });

  it("cuts out a plain background connected to the edges, and trims to the shape", () => {
    const { image, removed } = cutOut(disc(60));
    expect(removed).toBeGreaterThan(1000);
    expect(alphaAt(image, 0, 0)).toBe(0);
    expect(alphaAt(image, 30, 30)).toBe(255);
    const trimmed = trim(image);
    expect(trimmed.width).toBeLessThan(45);
    expect(trimmed.width).toBeGreaterThan(35);
  });

  it("draws a round outline around the shape, growing the canvas", () => {
    const shape = trim(cutOut(disc(60)).image);
    const out = outline(shape, 4);
    expect(out.width).toBe(shape.width + 10);
    // The middle of the top edge is now the outline's white.
    const top = (4 * out.width + Math.floor(out.width / 2)) * 4;
    expect([...out.data.subarray(top, top + 4)]).toEqual([255, 255, 255, 255]);
    expect(alphaAt(out, 0, 0)).toBe(0);
  });

  it("resizes to fit the longest side", () => {
    expect(fitSize(1024, 600, 512)).toEqual({ width: 512, height: 300 });
    expect(fitSize(100, 400, 512)).toEqual({ width: 128, height: 512 });
    const small = resize(disc(100), 50, 50);
    expect(small.width).toBe(50);
    expect(small.data[(25 * 50 + 25) * 4]).toBe(220);
    const big = resize(disc(10), 40, 40);
    expect(big.height).toBe(40);
  });
});

describe("sticker files", () => {
  it("makes a 512 px PNG from a JPEG, deterministically", () => {
    const rgba = disc(300);
    const wide: Rgba = { width: 600, height: 300, data: new Uint8Array(600 * 300 * 4).fill(255) };
    for (let y = 0; y < 300; y++) {
      wide.data.set(rgba.data.subarray(y * 1200, (y + 1) * 1200), y * 2400);
    }
    const jpg = jpeg.encode({ width: 600, height: 300, data: Buffer.from(wide.data) }, 90).data;
    const one = makeStickerPng(jpg);
    expect([one.width, one.height]).toEqual([512, 256]);
    expect(one.data.length).toBeLessThanOrEqual(512 * 1024);
    expect(makeStickerPng(jpg).data.equals(one.data)).toBe(true);
    const cut = makeStickerPng(jpg, { cutout: true, outline: 6 });
    expect(Math.max(cut.width, cut.height)).toBe(512);
    expect(alphaAt(decode(cut.data), 0, 0)).toBe(0);
  });

  it("makes 100×100 thumbnails, centred", () => {
    const thumb = makeThumbnailPng(
      encodePng({ width: 200, height: 100, data: new Uint8Array(200 * 100 * 4).fill(200) }),
    );
    const image = decode(thumb.data);
    expect([image.width, image.height]).toEqual([100, 100]);
    expect(alphaAt(image, 50, 10)).toBe(0);
    expect(alphaAt(image, 50, 50)).toBe(200);
  });

  it("knows GIF, MP4 and WebM files", () => {
    expect(sniffVideo(Buffer.from("GIF89a....", "latin1"))).toBe("gif");
    expect(sniffVideo(Buffer.from("\x00\x00\x00\x18ftypmp42....", "latin1"))).toBe("mp4");
    expect(sniffVideo(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 1]))).toBe("webm");
    expect(sniffVideo(encodePng(disc(2)))).toBeUndefined();
  });

  it("decodes a WebM with libvpx, which keeps its alpha; other videos with ffmpeg's own", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ffmpeg-args-"));
    try {
      const fake = path.join(dir, "ffmpeg");
      const log = path.join(dir, "args");
      await writeFile(fake, `#!/bin/sh\necho "$@" >> "${log}"\n`, { mode: 0o755 });
      await ffmpegEncoder(fake)("/in.webm", "/out.webm", 300, 100);
      await ffmpegEncoder(fake)("/in.gif", "/out.webm", 300);
      const [fromWebm, fromGif] = (await readFile(log, "utf8")).trim().split("\n");
      expect(fromWebm).toMatch(/-c:v libvpx-vp9 -i \/in\.webm /);
      expect(fromGif).not.toMatch(/libvpx-vp9 -i/);
      expect(fromGif).toMatch(/-pix_fmt yuva420p/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("says plainly when ffmpeg isn't there", async () => {
    await expect(ffmpegEncoder("/nonexistent/ffmpeg")("/in.gif", "/out.webm", 300)).rejects.toThrow(
      /need ffmpeg/,
    );
  });
});

describe("parseStickersAction", () => {
  it("accepts the actions and refuses bad ones with the reason", () => {
    expect(
      parseStickersAction({
        kind: "create",
        source: { messageId: 5 },
        dir: "/tmp",
        cleanup: { cutout: { tolerance: 30 }, outline: 4 },
      }),
    ).toEqual({
      kind: "create",
      source: { messageId: 5 },
      dir: "/tmp",
      cleanup: { cutout: { tolerance: 30 }, outline: 4 },
    });
    expect(
      parseStickersAction({
        kind: "pack",
        op: "create",
        name: "cats",
        title: "Cats",
        stickers: [{ source: { path: "/a.png" }, emoji: "🐈" }],
      }),
    ).toMatchObject({ stickers: [{ source: { path: "/a.png" }, emoji: ["🐈"] }] });
    expect(parseStickersAction({ kind: "pack", op: "list" })).toEqual({ kind: "pack", op: "list" });
    expect(() =>
      parseStickersAction({ kind: "create", source: { path: "a.png" }, dir: "/t" }),
    ).toThrow(/absolute/);
    expect(() => parseStickersAction({ kind: "pack", op: "zap", name: "x" })).toThrow(/op must/);
    expect(() => parseStickersAction({ kind: "pack", op: "remove", name: "x" })).toThrow(
      /position/,
    );
    expect(() =>
      parseStickersAction({ kind: "pack", op: "emoji", name: "x", position: 0, emoji: [] }),
    ).toThrow(/emoji/);
    expect(() =>
      parseStickersAction({
        kind: "create",
        source: { path: "/a" },
        dir: "/t",
        cleanup: { outline: 99 },
      }),
    ).toThrow(/outline/);
  });

  it("names sets <name>_by_<bot>, as Telegram requires", () => {
    expect(fullSetName("cats", "tcldbot")).toBe("cats_by_tcldbot");
    expect(fullSetName("cats_by_tcldbot", "tcldbot")).toBe("cats_by_tcldbot");
    expect(() => fullSetName("2cats", "tcldbot")).toThrow(/starts with a letter/);
    expect(() => fullSetName("ca__ts", "tcldbot")).toThrow(/single underscores/);
    expect(() => fullSetName("x".repeat(60), "tcldbot")).toThrow(/64/);
  });
});

describe("withInputFiles", () => {
  it("turns { localFile } markers into uploads at any depth", () => {
    const out = withInputFiles({
      name: "x",
      stickers: [{ sticker: { localFile: "/a.png" }, emoji_list: ["🙂"] }, { sticker: "fileid" }],
    }) as { stickers: { sticker: unknown }[] };
    expect(out.stickers[0]?.sticker?.constructor.name).toBe("InputFile");
    expect(out.stickers[1]?.sticker).toBe("fileid");
  });
});

describe("StickerService", () => {
  const OWNER = 41;
  /** A message that was deleted: a reply to it goes without the link. */
  const GONE = 404;
  let dir: string;
  let store: MessageStore;
  let calls: { method: string; params: Record<string, unknown> }[];
  let set: {
    name: string;
    title: string;
    sticker_type?: string;
    stickers: {
      file_id: string;
      file_unique_id: string;
      emoji?: string;
      custom_emoji_id?: string;
    }[];
  };
  let media: Map<string, MediaInfo>;
  let encoded: { input: string; bitrate: number; square?: number }[];
  let service: StickerService;
  let stashVia: "owner" | { chatId: number };

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "stickers-test-"));
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    calls = [];
    encoded = [];
    set = { name: "cats_by_tbot", title: "Cats", stickers: [] };
    media = new Map();
    stashVia = "owner";
    service = new StickerService({
      telegram: {
        callApiWithFiles: async (method, params) => {
          calls.push({ method, params });
          // The uploaded files must still be there while Telegram reads them.
          for (const entry of JSON.stringify(params).matchAll(/"localFile":"([^"]+)"/g)) {
            await readFile(entry[1] as string);
          }
          if (method === "createNewStickerSet" || method === "addStickerToSet") {
            const list =
              method === "createNewStickerSet" ? (params.stickers as unknown[]) : [params.sticker];
            if (params.sticker_type === "custom_emoji") {
              set.sticker_type = "custom_emoji";
            }
            for (const _ of list) {
              const n = set.stickers.length;
              set.stickers.push({
                file_id: `f${n}`,
                file_unique_id: `u${n}`,
                emoji: "🐈",
                ...(set.sticker_type === "custom_emoji" && { custom_emoji_id: `90000${n}` }),
              });
            }
          }
          if (method === "getStickerSet") {
            return set;
          }
          if (method === "sendSticker") {
            // Telegram names the replied message only when it linked it (GONE is deleted).
            const reply = (params.reply_parameters as { message_id: number } | undefined)
              ?.message_id;
            return {
              message_id: 77,
              sticker: { file_id: "posted-file" },
              ...(reply !== undefined &&
                reply !== GONE && { reply_to_message: { message_id: reply } }),
            };
          }
          if (method === "sendPhoto") {
            return { message_id: 78, photo: [{ file_id: "small" }, { file_id: "large" }] };
          }
          return true;
        },
        downloadFile: async (fileId, destination) => {
          await writeFile(destination, encodePng(disc(64)));
          return fileId.length;
        },
      },
      store: store.stickers,
      botUsername: () => "tbot",
      ownerId: OWNER,
      mediaFor: (chatId, messageId) => media.get(`${chatId}:${messageId}`),
      defaultChat: () => OWNER,
      stash: { store: store.stickerStash, via: () => stashVia },
      videoEncoder: async (input, output, bitrate, square) => {
        encoded.push({ input, bitrate, ...(square !== undefined && { square }) });
        await writeFile(
          output,
          Buffer.concat([
            Buffer.from([0x1a, 0x45, 0xdf, 0xa3]),
            Buffer.alloc(bitrate > 300 ? 300_000 : 1000),
          ]),
        );
      },
      now: () => 1000,
    });
  });

  afterEach(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  const owner = { userId: OWNER, owner: true };

  it("creates a set from a picture, converting it, and remembers the set", async () => {
    const picture = path.join(dir, "cat.png");
    await writeFile(picture, encodePng(disc(200)));
    const outcome = await service.run(
      parseStickersAction({
        kind: "pack",
        op: "create",
        name: "cats",
        title: "Cats",
        stickers: [{ source: { path: picture }, emoji: ["🐈"] }],
      }),
      owner,
    );
    const create = calls.find((call) => call.method === "createNewStickerSet");
    expect(create?.params).toMatchObject({
      user_id: OWNER,
      name: "cats_by_tbot",
      title: "Cats",
      stickers: [
        {
          format: "static",
          emoji_list: ["🐈"],
          sticker: { localFile: expect.stringMatching(/\.png$/) },
        },
      ],
    });
    expect(outcome.set).toMatchObject({
      name: "cats_by_tbot",
      url: "https://t.me/addstickers/cats_by_tbot",
      count: 1,
    });
    expect(outcome.notes?.[0]).toMatch(/converted a 200×200 png to a 512×512 PNG/);
    expect(JSON.stringify(outcome)).not.toContain('"f0"');
    expect((await service.run({ kind: "pack", op: "list" }, owner)).sets).toEqual([
      {
        name: "cats_by_tbot",
        title: "Cats",
        url: "https://t.me/addstickers/cats_by_tbot",
        ownerId: OWNER,
        createdAt: 1000,
      },
    ]);
  });

  it("adds a received sticker by its file id, and a GIF as a video sticker", async () => {
    store.stickers.add({ name: "cats_by_tbot", title: "Cats", ownerId: 7, createdAt: 1 });
    media.set(`${OWNER}:5`, {
      kind: "sticker",
      fileId: "their-sticker",
      fileUniqueId: "x",
      mime: "image/webp",
    });
    await service.run(
      { kind: "pack", op: "add", name: "cats", sticker: { source: { messageId: 5 } } },
      owner,
    );
    expect(calls.at(-2)?.params).toMatchObject({
      user_id: 7,
      sticker: { sticker: "their-sticker", format: "static", emoji_list: ["🙂"] },
    });
    const gif = path.join(dir, "cat.gif");
    await writeFile(gif, Buffer.from("GIF89a\x10\x00\x10\x00 rest", "latin1"));
    const outcome = await service.run(
      { kind: "pack", op: "add", name: "cats", sticker: { source: { path: gif }, emoji: ["😹"] } },
      owner,
    );
    // The first bitrate made a file over 256 KB; the next fitted.
    expect(encoded.map((entry) => entry.bitrate)).toEqual([600, 400, 250]);
    expect(calls.at(-2)?.params).toMatchObject({
      sticker: { format: "video", emoji_list: ["😹"] },
    });
    expect(outcome.notes).toEqual(["encoded a GIF as a WebM video sticker"]);
    media.set(`${OWNER}:6`, {
      kind: "sticker",
      fileId: "tgs",
      fileUniqueId: "y",
      mime: "application/x-tgsticker",
    });
    // A received TGS animation goes by its file id too.
    await service.run(
      { kind: "pack", op: "add", name: "cats", sticker: { source: { messageId: 6 } } },
      owner,
    );
    expect(calls.at(-2)?.params).toMatchObject({
      sticker: { sticker: "tgs", format: "animated" },
    });
  });

  it("finds stickers by position, sends them, and keeps deleting for the owner", async () => {
    set.stickers = [
      { file_id: "a", file_unique_id: "ua", emoji: "🐈" },
      { file_id: "b", file_unique_id: "ub", emoji: "😹" },
    ];
    await service.run({ kind: "pack", op: "remove", name: "cats", position: -1 }, owner);
    expect(calls.at(-2)).toEqual({ method: "deleteStickerFromSet", params: { sticker: "b" } });
    await service.run({ kind: "pack", op: "move", name: "cats", position: 0, to: 1 }, owner);
    expect(calls.at(-2)?.params).toEqual({ sticker: "a", position: 1 });
    await expect(
      service.run({ kind: "pack", op: "emoji", name: "cats", position: 5, emoji: ["🙂"] }, owner),
    ).rejects.toThrow(/none at 5/);
    const sent = await service.run(
      { kind: "pack", op: "send", name: "cats", position: 1, chatId: -100, threadId: 3 },
      owner,
    );
    expect(calls.at(-1)).toEqual({
      method: "sendSticker",
      params: { chat_id: -100, sticker: "b", message_thread_id: 3 },
    });
    expect(sent).toEqual({
      summary: "sent sticker 1 of cats_by_tbot to chat -100 (message #77)",
      messageId: 77,
    });
    const gone = await service.run(
      { kind: "pack", op: "send", name: "cats", position: 1, chatId: -100, replyTo: GONE },
      owner,
    );
    expect(gone.messageId).toBe(77);
    expect(gone.summary).not.toContain("a reply to");
    expect(gone.replyFallback).toContain(`message ${GONE} is gone`);
    const replied = await service.run(
      {
        kind: "pack",
        op: "send",
        name: "cats",
        position: 0,
        chatId: -100,
        threadId: 4,
        replyTo: 55,
      },
      owner,
    );
    expect(replied).toEqual({
      summary: "sent sticker 0 of cats_by_tbot to chat -100 (message #77), a reply to message #55",
      messageId: 77,
    });
    expect(calls.at(-1)).toEqual({
      method: "sendSticker",
      params: {
        chat_id: -100,
        sticker: "a",
        message_thread_id: 4,
        reply_parameters: { message_id: 55, allow_sending_without_reply: true },
      },
    });
    const info = await service.run({ kind: "pack", op: "info", name: "cats" }, owner);
    expect(info.set?.stickers).toEqual([
      { position: 0, fileUniqueId: "ua", emoji: "🐈" },
      { position: 1, fileUniqueId: "ub", emoji: "😹" },
    ]);
    await expect(
      service.run({ kind: "pack", op: "delete", name: "cats" }, { userId: 9, owner: false }),
    ).rejects.toThrow(/owner/);
    store.stickers.add({ name: "cats_by_tbot", title: "Cats", ownerId: OWNER, createdAt: 1 });
    await service.run({ kind: "pack", op: "delete", name: "cats" }, owner);
    expect(store.stickers.all()).toEqual([]);
  });

  it("stashes stickers and photos for a command's inline answers through a chat", async () => {
    const picture = path.join(dir, "cat.png");
    await writeFile(picture, encodePng(disc(200)));
    // By default through the owner's chat, silently, the message deleted at once.
    const first = await service.stash("cat", { path: picture });
    expect(first).toMatchObject({ format: "static", notes: [expect.stringMatching(/converted/)] });
    expect(JSON.stringify(first)).not.toMatch(/posted-file/);
    expect(calls.map((call) => [call.method, call.params.chat_id])).toEqual([
      ["sendSticker", OWNER],
      ["deleteMessage", OWNER],
    ]);
    expect(calls[0]?.params).toMatchObject({ disable_notification: true });
    expect(calls[1]?.params).toMatchObject({ message_id: 77 });
    stashVia = { chatId: -100 };
    const second = await service.stash("cat", { path: picture });
    expect(calls.slice(2).map((call) => [call.method, call.params.chat_id])).toEqual([
      ["sendSticker", -100],
      ["deleteMessage", -100],
    ]);
    const photo = await service.stash("cat", { path: picture }, "photo");
    expect(photo).toEqual({ id: expect.any(String), format: "photo", notes: [] });
    expect(calls.slice(4).map((call) => [call.method, call.params.chat_id])).toEqual([
      ["sendPhoto", -100],
      ["deleteMessage", -100],
    ]);
    expect(service.stashedFile("cat", first.id)).toEqual({
      fileId: "posted-file",
      format: "static",
    });
    // The largest size of the photo.
    expect(service.stashedFile("cat", photo.id)).toEqual({ fileId: "large", format: "photo" });
    // Each command sees its own.
    expect(service.stashedFile("dog", first.id)).toBeUndefined();
    expect(
      service
        .stashed("cat")
        .map((one) => one.id)
        .sort(),
    ).toEqual([first.id, second.id, photo.id].sort());
    expect(service.unstash("dog", first.id)).toBe(false);
    expect(service.unstash("cat", first.id)).toBe(true);
    expect(service.stashed("cat").map((one) => one.id)).toEqual([second.id, photo.id]);
    await expect(service.stash("cat", { messageId: 3 })).rejects.toThrow(/source is a file/);
    const text = path.join(dir, "cat.txt");
    await writeFile(text, "meow");
    await expect(service.stash("cat", { path: text }, "photo")).rejects.toThrow(/\.jpg/);
    await expect(
      service.stash("cat", { path: path.join(dir, "none.png") }, "photo"),
    ).rejects.toThrow(/must be a file/);
  });

  it("upgrades a schema 40 store, forgetting stickers stashed by upload", async () => {
    const file = path.join(dir, "old.sqlite");
    const before = MessageStore.open(file);
    before.stickerStash.add({
      id: "a",
      command: "cat",
      fileId: "F",
      format: "static",
      createdAt: 1,
    });
    before.close();
    const db = new DatabaseSync(file);
    db.exec("PRAGMA user_version = 40;");
    db.close();
    const old = MessageStore.open(file);
    expect(old.stickerStash.list("cat")).toEqual([]);
    old.stickerStash.add({ id: "b", command: "cat", fileId: "P", format: "photo", createdAt: 2 });
    old.close();
    // Opening the current version keeps what is stashed.
    const again = MessageStore.open(file);
    expect(again.stickerStash.get("cat", "b")).toMatchObject({ fileId: "P", format: "photo" });
    again.close();
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
  });

  it("upgrades a schema 39 store with the sticker stash", async () => {
    const file = path.join(dir, "old.sqlite");
    MessageStore.open(file).close();
    const db = new DatabaseSync(file);
    db.exec("DROP TABLE sticker_stash; PRAGMA user_version = 39;");
    db.close();
    const old = MessageStore.open(file);
    old.stickerStash.add({ id: "a", command: "cat", fileId: "F", format: "video", createdAt: 1 });
    expect(old.stickerStash.list("cat")).toEqual([
      { id: "a", command: "cat", fileId: "F", format: "video", createdAt: 1 },
    ]);
    old.close();
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
  });

  it("makes sticker files from a message's photo into the session's directory", async () => {
    media.set(`${OWNER}:9`, {
      kind: "photo",
      fileId: "photo",
      fileUniqueId: "p",
      mime: "image/jpeg",
    });
    const outcome = await service.run(
      { kind: "create", source: { messageId: 9 }, dir, cleanup: { cutout: true } },
      owner,
    );
    expect(outcome.sticker).toMatchObject({ format: "static", width: 512, height: 512 });
    expect(outcome.sticker?.path.startsWith(dir)).toBe(true);
    const made = decode(await readFile(outcome.sticker?.path as string));
    expect(alphaAt(made, 0, 0)).toBe(0);
    await expect(
      service.run({ kind: "create", source: { messageId: 10 }, dir }, owner),
    ).rejects.toThrow(/no stored media/);
  });

  describe("custom emoji sets", () => {
    const emojiOf = (call: { params: Record<string, unknown> } | undefined) =>
      (call?.params.stickers as Record<string, unknown>[] | undefined)?.[0] ??
      (call?.params.sticker as Record<string, unknown>);

    it("creates one from a picture fitted to 100×100, and lists the emoji's ids", async () => {
      const picture = path.join(dir, "rock.png");
      await writeFile(picture, encodePng(disc(300)));
      const outcome = await service.run(
        parseStickersAction({
          kind: "pack",
          op: "create",
          name: "rps",
          title: "Rock paper scissors",
          type: "custom_emoji",
          stickers: [{ source: { path: picture }, emoji: ["🪨"] }],
        }),
        owner,
      );
      const create = calls.find((call) => call.method === "createNewStickerSet");
      expect(create?.params).toMatchObject({
        user_id: OWNER,
        name: "rps_by_tbot",
        title: "Rock paper scissors",
        sticker_type: "custom_emoji",
        stickers: [{ format: "static", emoji_list: ["🪨"] }],
      });
      expect(outcome.notes).toEqual(["converted a 300×300 png to a 100×100 PNG"]);
      expect(outcome.set).toMatchObject({
        type: "custom_emoji",
        stickers: [{ position: 0, customEmojiId: "900000" }],
      });
    });

    it("adds to it as its type says: a picture made 100×100, a fitting one as it is", async () => {
      set.sticker_type = "custom_emoji";
      const big = path.join(dir, "big.png");
      await writeFile(big, encodePng(disc(512)));
      const outcome = await service.run(
        parseStickersAction({
          kind: "pack",
          op: "add",
          name: "rps",
          sticker: { source: { path: big } },
        }),
        owner,
      );
      expect(outcome.notes).toEqual(["converted a 512×512 png to a 100×100 PNG"]);
      const add = calls.find((call) => call.method === "addStickerToSet");
      const file = (emojiOf(add).sticker as { localFile: string }).localFile;
      expect(add?.params).toMatchObject({ name: "rps_by_tbot", user_id: OWNER });
      expect(outcome.set?.stickers?.at(-1)?.customEmojiId).toBe("900000");
      expect(file).toMatch(/\.png$/);

      calls = [];
      const exact = path.join(dir, "exact.png");
      await writeFile(exact, encodePng(disc(100)));
      const second = await service.run(
        parseStickersAction({
          kind: "pack",
          op: "add",
          name: "rps",
          sticker: { source: { path: exact } },
        }),
        owner,
      );
      expect(second.notes).toBeUndefined();
      expect(second.set?.stickers?.map((sticker) => sticker.customEmojiId)).toEqual([
        "900000",
        "900001",
      ]);
    });

    it("takes a 100×100 VP9 WebM as it is, and re-encodes one that won't do", async () => {
      set.sticker_type = "custom_emoji";
      const good = path.join(dir, "good.webm");
      await writeFile(good, webm({ width: 100, height: 100 }));
      const fine = await service.run(
        parseStickersAction({
          kind: "pack",
          op: "add",
          name: "rps",
          sticker: { source: { path: good } },
        }),
        owner,
      );
      expect(fine.notes).toBeUndefined();
      expect(encoded).toEqual([]);
      expect(emojiOf(calls.find((call) => call.method === "addStickerToSet"))).toMatchObject({
        format: "video",
      });

      const wrong = path.join(dir, "wrong.webm");
      await writeFile(wrong, webm({ width: 512, height: 512, audio: true }));
      const redone = await service.run(
        parseStickersAction({
          kind: "pack",
          op: "add",
          name: "rps",
          sticker: { source: { path: wrong } },
        }),
        owner,
      );
      expect(redone.notes).toEqual([
        "encoded a WEBM as a 100×100 WebM custom emoji (it is 512×512, not 100×100)",
      ]);
      expect(new Set(encoded.map((entry) => entry.square))).toEqual(new Set([100]));
    });

    it("takes TGS animations that keep Telegram's rules, and refuses the rest", async () => {
      set.sticker_type = "custom_emoji";
      const good = path.join(dir, "good.tgs");
      await writeFile(good, tgs());
      await service.run(
        parseStickersAction({
          kind: "pack",
          op: "add",
          name: "rps",
          sticker: { source: { path: good } },
        }),
        owner,
      );
      const add = emojiOf(calls.find((call) => call.method === "addStickerToSet"));
      expect(add.format).toBe("animated");
      expect((add.sticker as { localFile: string }).localFile).toMatch(/\.tgs$/);

      const long = path.join(dir, "long.tgs");
      await writeFile(long, tgs({ op: 300 }));
      await expect(
        service.run(
          parseStickersAction({
            kind: "pack",
            op: "add",
            name: "rps",
            sticker: { source: { path: long } },
          }),
          owner,
        ),
      ).rejects.toThrow(/lasts 5.0 s; Telegram takes at most 3/);
    });

    it("refuses a set type Telegram doesn't make here", () => {
      expect(() =>
        parseStickersAction({
          kind: "pack",
          op: "create",
          name: "x",
          title: "X",
          type: "mask",
          stickers: [{ source: { path: "/a.png" } }],
        }),
      ).toThrow(/type must be regular or custom_emoji/);
    });
  });

  it("passes on Telegram's refusals with the method", async () => {
    const refusing = new StickerService({
      telegram: {
        callApiWithFiles: async () => {
          throw new Error("Bad Request: STICKERSET_INVALID");
        },
        downloadFile: async () => 0,
      },
      store: store.stickers,
      botUsername: () => "tbot",
      ownerId: OWNER,
      mediaFor: () => undefined,
      defaultChat: () => OWNER,
    });
    await expect(refusing.run({ kind: "pack", op: "info", name: "cats" }, owner)).rejects.toThrow(
      "Telegram refused getStickerSet: Bad Request: STICKERSET_INVALID",
    );
  });
});

describe("the sticker sets table", () => {
  it("upgrades a schema 34 store with it", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "stickers-upgrade-"));
    const file = path.join(dir, "bot.sqlite");
    MessageStore.open(file).close();
    const db = new DatabaseSync(file);
    db.exec("DROP TABLE sticker_sets; PRAGMA user_version = 34;");
    db.close();
    const store = MessageStore.open(file);
    store.stickers.add({ name: "a_by_b", title: "A", ownerId: 1, createdAt: 2 });
    expect(store.stickers.get("a_by_b")).toEqual({
      name: "a_by_b",
      title: "A",
      ownerId: 1,
      createdAt: 2,
    });
    store.close();
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
    await rm(dir, { recursive: true, force: true });
  });
});
