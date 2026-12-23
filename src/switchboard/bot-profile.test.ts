import { mkdtemp, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminAction, AdminOutcome } from "../shared/admin.js";
import { parseBotProfileAsk } from "../shared/protocol.js";
import { BotProfileService, photoFormat, readPhoto } from "./bot-profile.js";

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xdb, 1, 2]);

describe("photoFormat", () => {
  it("tells a JPEG and an MPEG4 by their first bytes, and nothing else", () => {
    expect(photoFormat(JPEG)).toBe("jpeg");
    expect(photoFormat(Buffer.from([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70]))).toBe("mp4");
    expect(photoFormat(Buffer.from("\x89PNG\r\n\x1a\n"))).toBeUndefined();
    expect(photoFormat(Buffer.from("GIF89a"))).toBeUndefined();
    expect(photoFormat(Buffer.alloc(0))).toBeUndefined();
  });
});

describe("readPhoto", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-profile-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("refuses a JPEG over Telegram's 10 MB for photos, and any file over 50 MB", async () => {
    const big = path.join(dir, "big.jpg");
    await writeFile(big, JPEG);
    await truncate(big, 10 * 1024 * 1024 + 1);
    await expect(readPhoto(big)).rejects.toThrow(/10 MB at most/);
    await truncate(big, 50 * 1024 * 1024 + 1);
    await expect(readPhoto(big)).rejects.toThrow(/larger than 50 MB/);
    await expect(readPhoto(dir)).rejects.toThrow(/must be a file/);
  });
});

describe("parseBotProfileAsk", () => {
  it("takes a get, with a language", () => {
    expect(parseBotProfileAsk({ action: "get", languageCode: "de" })).toEqual({
      action: "get",
      languageCode: "de",
    });
  });

  it("refuses what Telegram or the request would not take", () => {
    const refusals: [Record<string, unknown>, RegExp][] = [
      [{ action: "rename" }, /action must be one of get, set/],
      [{ action: "get", name: "x" }, /get takes no name/],
      [{ action: "set" }, /set needs name, description/],
      [{ action: "set", name: "x".repeat(65) }, /0-64/],
      [{ action: "set", description: "x".repeat(513) }, /0-512/],
      [{ action: "set", shortDescription: "x".repeat(121) }, /0-120/],
      [{ action: "set", name: "x", languageCode: "deu" }, /two-letter/],
      [{ action: "set", photo: { path: "face.jpg" } }, /absolute path/],
      [{ action: "set", photo: { path: "/a.jpg", upload: "0123456789abcdef" } }, /either/],
      [{ action: "set", photo: { upload: "nope" } }, /upload id/],
      [{ action: "set", photo: { path: "/a.jpg" }, removePhoto: true }, /not both/],
      [{ action: "set", name: "x", mainFrame: 1 }, /goes with a photo/],
      [{ action: "set", removePhoto: true, languageCode: "de" }, /photo has no language/],
    ];
    for (const [record, message] of refusals) {
      expect(() => parseBotProfileAsk(record), JSON.stringify(record)).toThrow(message);
    }
  });

  it("takes a change, empty texts removing them", () => {
    expect(
      parseBotProfileAsk({
        action: "set",
        name: "",
        photo: { path: "/a.mp4" },
        mainFrame: 0.5,
        confirm: true,
      }),
    ).toEqual({
      action: "set",
      name: "",
      photo: { path: "/a.mp4" },
      mainFrame: 0.5,
      confirm: true,
    });
    expect(parseBotProfileAsk({ action: "set", removePhoto: true, confirm: false })).toEqual({
      action: "set",
      removePhoto: true,
    });
  });
});

describe("BotProfileService", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-profile-"));
  });
  afterEach(async () => {
    vi.useRealTimers();
    await rm(dir, { recursive: true, force: true });
  });

  it("drops a held photo after a while, and says so when the owner applies too late", async () => {
    vi.useFakeTimers();
    const file = path.join(dir, "face.jpg");
    await writeFile(file, JPEG);
    const calls: string[] = [];
    let pending: AdminAction | undefined;
    const service = new BotProfileService({
      telegram: {
        callApi: async (method) => {
          calls.push(method);
          return true;
        },
        callApiWithFiles: async (method) => {
          calls.push(method);
          return true;
        },
      },
      botId: 1,
      request: async (action): Promise<AdminOutcome> => {
        pending = action;
        return { status: "pending", actionId: 1, summary: "asked" };
      },
      log: () => {},
      holdMs: 1000,
    });
    const outcome = await service.handle({
      action: "set",
      name: "Helper",
      photo: { path: file },
      confirm: true,
    });
    expect(outcome).toEqual({ status: "pending", actionId: 1, summary: "asked" });
    expect(service.held).toBe(1);
    vi.advanceTimersByTime(1001);
    expect(service.held).toBe(0);
    await expect(
      service.apply(pending as Extract<AdminAction, { kind: "bot-profile" }>),
    ).rejects.toThrow(/no longer held/);
    // Nothing changed, not even the name.
    expect(calls).toEqual([]);
  });

  it("releases the photo when the request is refused", async () => {
    const file = path.join(dir, "face.jpg");
    await writeFile(file, JPEG);
    const service = new BotProfileService({
      telegram: { callApi: async () => true, callApiWithFiles: async () => true },
      botId: 1,
      request: async () => {
        throw new Error("could not ask the owner");
      },
      log: () => {},
    });
    await expect(service.handle({ action: "set", photo: { path: file } })).rejects.toThrow(
      /could not ask/,
    );
    expect(service.held).toBe(0);
  });
});
