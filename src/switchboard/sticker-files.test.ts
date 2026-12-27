import { randomBytes } from "node:crypto";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { tgs, webm } from "../../test/fixtures/sticker-files.js";
import { checkTgs, isGzip, probeWebm, webmEmojiProblem } from "./sticker-files.js";

describe("WebM headers", () => {
  it("reads the video's size, codec, length and any sound", () => {
    expect(probeWebm(webm({ width: 100, height: 100, seconds: 2.5 }))).toEqual({
      width: 100,
      height: 100,
      codec: "V_VP9",
      seconds: 2.5,
      audio: false,
    });
    expect(probeWebm(webm({ width: 512, height: 300, codec: "V_VP8", audio: true }))).toEqual({
      width: 512,
      height: 300,
      codec: "V_VP8",
      seconds: 2,
      audio: true,
    });
    expect(probeWebm(Buffer.from("not a video"))).toBeUndefined();
    // Cut short: what was read so far, no crash.
    expect(probeWebm(webm({ width: 100, height: 100 }).subarray(0, 40))).toMatchObject({
      audio: false,
    });
  });

  it("says why a WebM won't do as a custom emoji", () => {
    const check = (bytes: Buffer) => webmEmojiProblem(bytes, 100, 256 * 1024, 3);
    expect(check(webm({ width: 100, height: 100 }))).toBeUndefined();
    expect(check(webm({ width: 512, height: 512 }))).toBe("it is 512×512, not 100×100");
    expect(check(webm({ width: 100, height: 100, codec: "V_VP8" }))).toBe(
      "its codec is V_VP8, not VP9",
    );
    expect(check(webm({ width: 100, height: 100, audio: true }))).toBe("it has sound");
    expect(check(webm({ width: 100, height: 100, seconds: 4 }))).toBe(
      "it lasts 4.0 s, more than 3",
    );
    expect(check(webm({ width: 100, height: 100, pad: 300 * 1024 }))).toMatch(/KB, more than 256$/);
  });
});

describe("TGS animations", () => {
  it("takes one that keeps Telegram's rules", () => {
    expect(isGzip(tgs())).toBe(true);
    expect(() => checkTgs(tgs())).not.toThrow();
  });

  it("refuses the rest, with the reason", () => {
    expect(() => checkTgs(Buffer.from("{}"))).toThrow(/gzipped Lottie/);
    expect(() => checkTgs(tgs({ w: 100, h: 100 }))).toThrow(/512×512, not 100×100/);
    expect(() => checkTgs(tgs({ fr: 30 }))).toThrow(/60 fps, not 30/);
    expect(() => checkTgs(tgs({ op: 240 }))).toThrow(/lasts 4.0 s/);
    expect(() => checkTgs(tgs({ op: 0 }))).toThrow(/no frames/);
    expect(() => checkTgs(gzipSync("not json"))).toThrow(/can't be read/);
    const big = gzipSync(randomBytes(70 * 1024));
    expect(() => checkTgs(big)).toThrow(/at most 64 KB/);
  });
});
