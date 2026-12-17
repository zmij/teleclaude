import { describe, expect, it } from "vitest";
import {
  albumProblem,
  describeMedia,
  downloadName,
  extensionFor,
  kindForPath,
  mediaOf,
  toDescription,
} from "./media.js";

const file = (extra: Record<string, unknown> = {}) => ({
  file_id: "F",
  file_unique_id: "U",
  ...extra,
});

describe("mediaOf", () => {
  it("takes the largest photo size", () => {
    const media = mediaOf({
      photo: [
        file({ width: 90, height: 60 }),
        file({ width: 1280, height: 720, file_size: 215000 }),
      ],
    });
    expect(media).toMatchObject({ kind: "photo", width: 1280, height: 720, mime: "image/jpeg" });
  });

  it("prefers the animation over its document twin, and finds other kinds", () => {
    expect(mediaOf({ animation: file(), document: file() })?.kind).toBe("animation");
    expect(mediaOf({ voice: file({ duration: 7, mime_type: "audio/ogg" }) })).toMatchObject({
      kind: "voice",
      duration: 7,
    });
    expect(mediaOf({ video_note: file({ length: 240 }) })).toMatchObject({
      width: 240,
      height: 240,
    });
    expect(mediaOf({})).toBeUndefined();
  });
});

describe("describing media", () => {
  it("writes one line with what is known", () => {
    expect(describeMedia({ kind: "photo", width: 1280, height: 720, size: 215040 })).toBe(
      "[photo 1280×720, 210 KB]",
    );
    expect(describeMedia({ kind: "document", fileName: "spec.pdf", size: 3 * 1024 * 1024 })).toBe(
      '[file "spec.pdf", 3.0 MB]',
    );
    expect(describeMedia({ kind: "voice", duration: 75 })).toBe("[voice message 1:15]");
    expect(describeMedia({ kind: "sticker", emoji: "👍" })).toBe("[sticker 👍]");
  });

  it("hides file ids and says what can be downloaded", () => {
    const summary = toDescription({ kind: "video_note", fileId: "F", fileUniqueId: "U" });
    expect(summary).toEqual({
      kind: "video_note",
      description: "[video note]",
      downloadable: false,
    });
    expect(toDescription({ kind: "sticker", fileId: "F", fileUniqueId: "U" }).downloadable).toBe(
      true,
    );
    expect(toDescription({ kind: "voice", fileId: "F", fileUniqueId: "U" }).downloadable).toBe(
      true,
    );
  });
});

describe("download names", () => {
  it("never use the sender's file name, only a plain extension", () => {
    expect(downloadName(-100123, 42, { kind: "document", fileName: "../../etc/passwd.txt" })).toBe(
      "telegram-m100123-42-document.txt",
    );
    expect(extensionFor({ kind: "document", fileName: "evil.sh;rm -rf" })).toBe("bin");
    expect(extensionFor({ kind: "document", mime: "application/pdf" })).toBe("pdf");
    expect(extensionFor({ kind: "photo" })).toBe("jpg");
    expect(extensionFor({ kind: "voice" })).toBe("ogg");
  });
});

describe("sending", () => {
  it("guesses the kind from the extension", () => {
    expect(kindForPath("/a/b.PNG")).toBe("photo");
    expect(kindForPath("/a/clip.gif")).toBe("animation");
    expect(kindForPath("/a/note.ogg")).toBe("voice");
    expect(kindForPath("/a/report.pdf")).toBe("document");
    expect(kindForPath("/a/noext")).toBe("document");
  });

  it("allows the albums Telegram allows", () => {
    expect(albumProblem(["photo", "video", "photo"])).toBeUndefined();
    expect(albumProblem(["document", "document"])).toBeUndefined();
    expect(albumProblem(["audio", "audio"])).toBeUndefined();
    expect(albumProblem(["photo", "document"])).toMatch(/mix photos and videos/);
    expect(albumProblem(["voice", "voice"])).toMatch(/one at a time/);
    expect(albumProblem(["photo"])).toMatch(/2 to 10/);
  });
});
