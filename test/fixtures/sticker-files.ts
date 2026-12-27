/** Sticker files for tests: WebM headers and TGS animations, made byte by byte. */

import { gzipSync } from "node:zlib";

/** A Matroska element: its id, an 8-byte size, its payload. */
function element(id: number, payload: Buffer): Buffer {
  const idLength = id < 0x100 ? 1 : id < 0x10000 ? 2 : id < 0x1000000 ? 3 : 4;
  const head = Buffer.alloc(idLength);
  head.writeUIntBE(id, 0, idLength);
  const size = Buffer.alloc(8);
  size[0] = 0x01;
  size.writeUIntBE(payload.length, 2, 6);
  return Buffer.concat([head, size, payload]);
}

const uint = (id: number, value: number): Buffer => {
  const data = Buffer.alloc(4);
  data.writeUInt32BE(value);
  return element(id, data);
};

/**
 * A WebM's header (EBML, then a segment of unknown size with its info and
 * tracks) and a cluster of `pad` bytes: what probeWebm reads.
 */
export function webm(options: {
  width: number;
  height: number;
  codec?: string;
  seconds?: number;
  audio?: boolean;
  pad?: number;
}): Buffer {
  const duration = Buffer.alloc(8);
  duration.writeDoubleBE((options.seconds ?? 2) * 1000);
  const video = element(
    0xae,
    Buffer.concat([
      uint(0x83, 1),
      element(0x86, Buffer.from(options.codec ?? "V_VP9", "latin1")),
      element(0xe0, Buffer.concat([uint(0xb0, options.width), uint(0xba, options.height)])),
    ]),
  );
  const audio = element(
    0xae,
    Buffer.concat([uint(0x83, 2), element(0x86, Buffer.from("A_OPUS", "latin1"))]),
  );
  const segment = Buffer.concat([
    element(0x1549a966, Buffer.concat([uint(0x2ad7b1, 1_000_000), element(0x4489, duration)])),
    element(0x1654ae6b, Buffer.concat([video, ...(options.audio ? [audio] : [])])),
    element(0x1f43b675, Buffer.alloc(options.pad ?? 16)),
  ]);
  // The segment's size unknown (all ones), as a live-written file has it.
  return Buffer.concat([
    element(0x1a45dfa3, element(0x4282, Buffer.from("webm", "latin1"))),
    Buffer.from([0x18, 0x53, 0x80, 0x67, 0xff]),
    segment,
  ]);
}

/** A TGS animation: gzipped Lottie JSON, 3 s at 60 fps on a 512 canvas unless overridden. */
export function tgs(lottie: Record<string, unknown> = {}): Buffer {
  return gzipSync(
    JSON.stringify({ v: "5.5.2", w: 512, h: 512, fr: 60, ip: 0, op: 180, ...lottie }),
  );
}
