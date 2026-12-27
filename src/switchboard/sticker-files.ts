/**
 * Checks of sticker files Telegram takes as they are (#163): what a WebM
 * video holds (its size, codec, length, any sound), read from its Matroska
 * header, and whether a TGS animation keeps Telegram's rules. Pure, no
 * external tools: the bytes are untrusted, so every read is bounded.
 *
 * Telegram's rules (https://core.telegram.org/stickers): a video sticker or
 * emoji is a WebM VP9 video without sound, up to 3 s and 256 KB, 512 px on
 * one side for stickers and exactly 100×100 for custom emoji; a TGS
 * animation is a gzipped Lottie file of up to 64 KB, on a 512×512 canvas, at
 * 60 fps, up to 3 s, for stickers and emoji alike.
 */

import { gunzipSync } from "node:zlib";

/** What a WebM's header says about it; fields it doesn't give are absent. */
export interface WebmInfo {
  width?: number;
  height?: number;
  /** The video track's codec, such as V_VP9. */
  codec?: string;
  /** Its length in seconds, when the header gives it. */
  seconds?: number;
  /** Whether it has a sound track. */
  audio: boolean;
}

const SEGMENT = 0x18538067;
const INFO = 0x1549a966;
const TRACKS = 0x1654ae6b;
const TRACK_ENTRY = 0xae;
const VIDEO = 0xe0;
const CLUSTER = 0x1f43b675;
const TIMECODE_SCALE = 0x2ad7b1;
const DURATION = 0x4489;
const CODEC_ID = 0x86;
const TRACK_TYPE = 0x83;
const PIXEL_WIDTH = 0xb0;
const PIXEL_HEIGHT = 0xba;
const EBML = 0x1a45dfa3;

/** Elements read into: the segment, its info, its tracks and their video settings. */
const MASTERS = new Set([SEGMENT, INFO, TRACKS, TRACK_ENTRY, VIDEO]);

/** Reads a WebM's header; undefined when it isn't a Matroska file. */
export function probeWebm(bytes: Uint8Array): WebmInfo | undefined {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (b.length < 4 || b.readUInt32BE(0) !== EBML) {
    return undefined;
  }
  const info: WebmInfo = { audio: false };
  let scale = 1_000_000;
  let duration: number | undefined;
  let track:
    | {
        type?: number | undefined;
        codec?: string;
        width?: number | undefined;
        height?: number | undefined;
      }
    | undefined;
  const endTrack = (): void => {
    if (track?.type === 2) {
      info.audio = true;
    }
    if (track?.type === 1 && info.codec === undefined) {
      if (track.codec !== undefined) {
        info.codec = track.codec;
      }
      if (track.width !== undefined) {
        info.width = track.width;
      }
      if (track.height !== undefined) {
        info.height = track.height;
      }
    }
    track = undefined;
  };
  // A stack of the open masters' ends: an element past its parent's end closes the parent.
  const ends: { id: number; end: number }[] = [];
  let at = 0;
  let steps = 0;
  while (at < b.length && steps++ < 10_000) {
    while (ends.length > 0 && at >= (ends.at(-1) as { end: number }).end) {
      if ((ends.pop() as { id: number }).id === TRACK_ENTRY) {
        endTrack();
      }
    }
    const id = readId(b, at);
    if (id === undefined) {
      break;
    }
    const size = readSize(b, at + id.length);
    if (size === undefined) {
      break;
    }
    const start = at + id.length + size.length;
    const parentEnd = ends.at(-1)?.end ?? b.length;
    const end = size.value === undefined ? parentEnd : Math.min(start + size.value, parentEnd);
    if (id.value === CLUSTER) {
      break; // The frames: the header is over.
    }
    if (MASTERS.has(id.value)) {
      if (id.value === TRACK_ENTRY) {
        endTrack();
        track = {};
      }
      ends.push({ id: id.value, end });
      at = start;
      continue;
    }
    const data = b.subarray(start, end);
    switch (id.value) {
      case TIMECODE_SCALE:
        scale = readUint(data) ?? scale;
        break;
      case DURATION:
        duration =
          data.length === 4 ? data.readFloatBE(0) : data.length === 8 ? data.readDoubleBE(0) : 0;
        break;
      case CODEC_ID:
        if (track !== undefined) {
          track.codec = data.toString("latin1").replace(/\0+$/, "");
        }
        break;
      case TRACK_TYPE:
        if (track !== undefined) {
          track.type = readUint(data);
        }
        break;
      case PIXEL_WIDTH:
        if (track !== undefined) {
          track.width = readUint(data);
        }
        break;
      case PIXEL_HEIGHT:
        if (track !== undefined) {
          track.height = readUint(data);
        }
        break;
    }
    at = end;
  }
  if (ends.some((open) => open.id === TRACK_ENTRY)) {
    endTrack();
  }
  if (duration !== undefined && Number.isFinite(duration) && duration > 0) {
    info.seconds = (duration * scale) / 1e9;
  }
  return info;
}

/** An element id: 1 to 4 bytes, its length marker kept. */
function readId(b: Buffer, at: number): { value: number; length: number } | undefined {
  const first = b[at];
  if (first === undefined || first === 0) {
    return undefined;
  }
  const length = Math.clz32(first) - 23;
  if (length > 4 || at + length > b.length) {
    return undefined;
  }
  return { value: b.readUIntBE(at, length), length };
}

/** An element's size: 1 to 8 bytes, its length marker taken off; undefined value when unknown. */
function readSize(
  b: Buffer,
  at: number,
): { value: number | undefined; length: number } | undefined {
  const first = b[at];
  if (first === undefined || first === 0) {
    return undefined;
  }
  const length = Math.clz32(first) - 23;
  if (at + length > b.length) {
    return undefined;
  }
  let value = first & (0xff >> length);
  let unknown = value === 0xff >> length;
  for (let i = 1; i < length; i++) {
    const byte = b[at + i] as number;
    unknown &&= byte === 0xff;
    value = value * 256 + byte;
  }
  return { value: unknown || !Number.isSafeInteger(value) ? undefined : value, length };
}

function readUint(data: Buffer): number | undefined {
  if (data.length < 1 || data.length > 6) {
    return undefined;
  }
  return data.readUIntBE(0, data.length);
}

/** Why a WebM won't do as a custom emoji as it is; undefined when it will. */
export function webmEmojiProblem(
  bytes: Uint8Array,
  side: number,
  maxBytes: number,
  maxSeconds: number,
): string | undefined {
  const info = probeWebm(bytes);
  if (info === undefined) {
    return "it isn't a WebM video";
  }
  if (info.width !== side || info.height !== side) {
    return `it is ${info.width ?? "?"}×${info.height ?? "?"}, not ${side}×${side}`;
  }
  if (info.codec !== "V_VP9") {
    return `its codec is ${info.codec ?? "unknown"}, not VP9`;
  }
  if (info.audio) {
    return "it has sound";
  }
  if (info.seconds !== undefined && info.seconds > maxSeconds) {
    return `it lasts ${info.seconds.toFixed(1)} s, more than ${maxSeconds}`;
  }
  if (bytes.length > maxBytes) {
    return `it is ${Math.ceil(bytes.length / 1024)} KB, more than ${maxBytes / 1024}`;
  }
  return undefined;
}

export const MAX_TGS_BYTES = 64 * 1024;
const TGS_SIDE = 512;
const TGS_FPS = 60;
const MAX_TGS_SECONDS = 3;
/** The unpacked Lottie file's most: far above what 64 KB of gzip holds in practice. */
const MAX_LOTTIE_BYTES = 8 * 1024 * 1024;

/** Whether the bytes are gzip (a TGS file is gzipped Lottie JSON). */
export function isGzip(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

/** Checks a TGS animation against Telegram's rules; throws with the reason. */
export function checkTgs(bytes: Uint8Array): void {
  if (!isGzip(bytes)) {
    throw new Error("a TGS animation is a gzipped Lottie file");
  }
  if (bytes.length > MAX_TGS_BYTES) {
    throw new Error(
      `the TGS animation is ${Math.ceil(bytes.length / 1024)} KB; Telegram takes at most 64 KB`,
    );
  }
  let lottie: Record<string, unknown>;
  try {
    const json = gunzipSync(bytes, { maxOutputLength: MAX_LOTTIE_BYTES }).toString("utf8");
    lottie = JSON.parse(json) as Record<string, unknown>;
  } catch (error) {
    throw new Error(`the TGS animation can't be read: ${(error as Error).message}`);
  }
  const { w, h, fr, ip, op } = lottie;
  if (typeof w !== "number" || typeof h !== "number" || w !== TGS_SIDE || h !== TGS_SIDE) {
    throw new Error(`a TGS animation's canvas is ${TGS_SIDE}×${TGS_SIDE}, not ${w}×${h}`);
  }
  if (fr !== TGS_FPS) {
    throw new Error(`a TGS animation runs at ${TGS_FPS} fps, not ${String(fr)}`);
  }
  if (typeof ip !== "number" || typeof op !== "number" || op <= ip) {
    throw new Error("the TGS animation has no frames (ip, op)");
  }
  if ((op - ip) / TGS_FPS > MAX_TGS_SECONDS) {
    throw new Error(
      `the TGS animation lasts ${((op - ip) / TGS_FPS).toFixed(1)} s; Telegram takes at most ${MAX_TGS_SECONDS}`,
    );
  }
}
