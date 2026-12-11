/**
 * Video stickers (#163): a GIF or a short video becomes a WebM VP9 sticker as
 * Telegram defines it (512 px on one side, up to 3 s and 30 fps, no audio,
 * at most 256 KB). VP9 encoding needs ffmpeg, an optional external tool: the
 * plugin ships no encoder. Without it, the reason says so.
 */

import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";

export const MAX_VIDEO_STICKER_BYTES = 256 * 1024;
export const MAX_VIDEO_STICKER_SECONDS = 3;

export type VideoFormat = "gif" | "mp4" | "webm";

/** A GIF, MP4/MOV or WebM by its first bytes, or undefined. */
export function sniffVideo(bytes: Uint8Array): VideoFormat | undefined {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (b.length >= 6 && /^GIF8[79]a$/.test(b.toString("latin1", 0, 6))) {
    return "gif";
  }
  if (b.length >= 12 && b.toString("latin1", 4, 8) === "ftyp") {
    return "mp4";
  }
  if (b.length >= 4 && b.readUInt32BE(0) === 0x1a45dfa3) {
    return "webm";
  }
  return undefined;
}

/**
 * Encodes `input` to a WebM VP9 video sticker at `output`, at `bitrate`
 * kbit/s. Throws with the reason (ffmpeg missing, or failing).
 */
export type VideoEncoder = (input: string, output: string, bitrate: number) => Promise<void>;

/** The ffmpeg to run: TELECLAUDE_FFMPEG, else ffmpeg on the PATH. */
export function ffmpegEncoder(binary = process.env.TELECLAUDE_FFMPEG || "ffmpeg"): VideoEncoder {
  return (input, output, bitrate) =>
    new Promise((resolve, reject) => {
      // No shell: the paths are arguments. Scale the longest side to 512 (the other even).
      const args = [
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-t",
        String(MAX_VIDEO_STICKER_SECONDS),
        "-i",
        input,
        "-t",
        String(MAX_VIDEO_STICKER_SECONDS),
        "-an",
        "-vf",
        "fps=30,scale='if(gte(iw,ih),512,-2)':'if(gte(iw,ih),-2,512)':flags=lanczos",
        "-c:v",
        "libvpx-vp9",
        "-pix_fmt",
        "yuva420p",
        "-b:v",
        `${bitrate}k`,
        "-maxrate",
        `${bitrate}k`,
        "-bufsize",
        `${bitrate * 2}k`,
        "-deadline",
        "good",
        output,
      ];
      execFile(
        binary,
        args,
        { timeout: 120_000, maxBuffer: 1024 * 1024 },
        (error, _out, stderr) => {
          if (error === null) {
            resolve();
            return;
          }
          if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            reject(
              new Error(
                "video stickers need ffmpeg (with libvpx-vp9), which isn't installed: install it, or set TELECLAUDE_FFMPEG to its path",
              ),
            );
            return;
          }
          const detail = String(stderr).trim().split("\n").slice(-2).join("; ").slice(0, 300);
          reject(
            new Error(`ffmpeg could not make the video sticker${detail ? `: ${detail}` : ""}`),
          );
        },
      );
    });
}

/** Encodes at falling bitrates until the sticker fits in 256 KB; returns its size. */
export async function encodeVideoSticker(
  encoder: VideoEncoder,
  input: string,
  output: string,
): Promise<number> {
  for (const bitrate of [600, 400, 250, 150, 90]) {
    await encoder(input, output, bitrate);
    const size = (await stat(output)).size;
    if (size <= MAX_VIDEO_STICKER_BYTES) {
      return size;
    }
  }
  throw new Error(
    "the video sticker doesn't fit in 256 KB even at a low bitrate: use a shorter or simpler clip",
  );
}
