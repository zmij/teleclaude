/**
 * Small, deterministic image work for stickers, in plain JS: sniffing a
 * file's format and size from its header, decoding PNG (here, with zlib) and
 * JPEG (jpeg-js), trimming, cutting out a plain background, adding an
 * outline, resizing, and encoding PNG. No native dependency.
 *
 * Input is untrusted (pictures people sent): the header is read and checked
 * against the limits before anything is decoded.
 */

import { deflateSync, inflateSync } from "node:zlib";
import jpeg from "jpeg-js";

/** An RGBA picture, 8 bits a channel, rows top to bottom. */
export interface Rgba {
  width: number;
  height: number;
  data: Uint8Array;
}

export type ImageFormat = "png" | "jpeg" | "webp" | "gif";

export interface ImageHeader {
  format: ImageFormat;
  width: number;
  height: number;
}

/** Limits on what is decoded: larger pictures are refused before decoding. */
export const MAX_INPUT_BYTES = 20 * 1024 * 1024;
export const MAX_SIDE = 8192;
export const MAX_PIXELS = 16_000_000;

/** The format and size from the first bytes, or undefined for anything else. */
export function sniff(bytes: Uint8Array): ImageHeader | undefined {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (b.length >= 24 && b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a) {
    return { format: "png", width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  }
  if (b.length >= 10 && b.toString("latin1", 0, 6).match(/^GIF8[79]a$/)) {
    return { format: "gif", width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
  }
  if (
    b.length >= 30 &&
    b.toString("latin1", 0, 4) === "RIFF" &&
    b.toString("latin1", 8, 12) === "WEBP"
  ) {
    const chunk = b.toString("latin1", 12, 16);
    if (chunk === "VP8 " && b.length >= 30) {
      return {
        format: "webp",
        width: b.readUInt16LE(26) & 0x3fff,
        height: b.readUInt16LE(28) & 0x3fff,
      };
    }
    if (chunk === "VP8L" && b.length >= 25) {
      const bits = b.readUInt32LE(21);
      return { format: "webp", width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    if (chunk === "VP8X" && b.length >= 30) {
      return { format: "webp", width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 };
    }
    return undefined;
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    // Walk the markers to the first start-of-frame.
    let at = 2;
    while (at + 9 < b.length) {
      if (b[at] !== 0xff) {
        return undefined;
      }
      const marker = b[at + 1] as number;
      if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
        at += 2;
        continue;
      }
      const length = b.readUInt16BE(at + 2);
      const sof =
        marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (sof) {
        return { format: "jpeg", height: b.readUInt16BE(at + 5), width: b.readUInt16BE(at + 7) };
      }
      at += 2 + length;
    }
  }
  return undefined;
}

/** Why a picture can't be decoded here, or undefined if it can. */
export function decodeProblem(header: ImageHeader | undefined, size: number): string | undefined {
  if (size > MAX_INPUT_BYTES) {
    return "the picture is larger than 20 MB";
  }
  if (header === undefined) {
    return "not a PNG or JPEG picture";
  }
  if (header.format === "webp" || header.format === "gif") {
    return `${header.format.toUpperCase()} pictures can't be converted here: use a PNG or JPEG`;
  }
  if (header.width < 1 || header.height < 1) {
    return "the picture has no pixels";
  }
  if (
    header.width > MAX_SIDE ||
    header.height > MAX_SIDE ||
    header.width * header.height > MAX_PIXELS
  ) {
    return `the picture is ${header.width}×${header.height}; at most ${MAX_SIDE} on a side and 16 megapixels`;
  }
  return undefined;
}

/** Decodes a PNG or JPEG after checking its header; throws with the reason otherwise. */
export function decode(bytes: Uint8Array): Rgba {
  const header = sniff(bytes);
  const problem = decodeProblem(header, bytes.byteLength);
  if (problem !== undefined || header === undefined) {
    throw new Error(problem ?? "not a picture");
  }
  if (header.format === "jpeg") {
    const image = jpeg.decode(bytes, {
      useTArray: true,
      formatAsRGBA: true,
      maxResolutionInMP: MAX_PIXELS / 1_000_000,
      maxMemoryUsageInMB: 256,
    });
    return { width: image.width, height: image.height, data: image.data };
  }
  return decodePng(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
}

// ── PNG ─────────────────────────────────────────────────────────────────────

function decodePng(b: Buffer): Rgba {
  let at = 8;
  let width = 0;
  let height = 0;
  let depth = 0;
  let colour = 0;
  let interlace = 0;
  let palette: Buffer | undefined;
  let transparency: Buffer | undefined;
  const data: Buffer[] = [];
  while (at + 8 <= b.length) {
    const length = b.readUInt32BE(at);
    const type = b.toString("latin1", at + 4, at + 8);
    const body = b.subarray(at + 8, at + 8 + length);
    if (body.length !== length) {
      throw new Error("the PNG is cut short");
    }
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      depth = body[8] as number;
      colour = body[9] as number;
      interlace = body[12] as number;
    } else if (type === "PLTE") {
      palette = body;
    } else if (type === "tRNS") {
      transparency = body;
    } else if (type === "IDAT") {
      data.push(body);
    } else if (type === "IEND") {
      break;
    }
    at += 12 + length;
  }
  if (interlace !== 0) {
    throw new Error("interlaced PNGs aren't supported: save it without interlacing");
  }
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colour];
  if (channels === undefined || ![1, 2, 4, 8, 16].includes(depth)) {
    throw new Error("unsupported PNG colour type");
  }
  if (depth < 8 && colour !== 0 && colour !== 3) {
    throw new Error("unsupported PNG bit depth");
  }
  const bitsPerPixel = channels * depth;
  const stride = Math.ceil((width * bitsPerPixel) / 8);
  const raw = inflateSync(Buffer.concat(data), { maxOutputLength: (stride + 1) * height + 1 });
  if (raw.length < (stride + 1) * height) {
    throw new Error("the PNG's data is cut short");
  }
  const bpp = Math.max(1, bitsPerPixel >> 3);
  const rows = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)] as number;
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = rows.subarray(y * stride, (y + 1) * stride);
    const prev = y > 0 ? rows.subarray((y - 1) * stride, y * stride) : undefined;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? (out[x - bpp] as number) : 0;
      const up = prev !== undefined ? (prev[x] as number) : 0;
      const c = prev !== undefined && x >= bpp ? (prev[x - bpp] as number) : 0;
      const v = line[x] as number;
      switch (filter) {
        case 0:
          out[x] = v;
          break;
        case 1:
          out[x] = v + a;
          break;
        case 2:
          out[x] = v + up;
          break;
        case 3:
          out[x] = v + ((a + up) >> 1);
          break;
        case 4:
          out[x] = v + paeth(a, up, c);
          break;
        default:
          throw new Error("the PNG has a bad row filter");
      }
    }
  }
  const rgba = new Uint8Array(width * height * 4);
  const sample = (row: Buffer, index: number): number => {
    if (depth === 8) {
      return row[index] as number;
    }
    if (depth === 16) {
      return row[index * 2] as number;
    }
    const perByte = 8 / depth;
    const byte = row[Math.floor(index / perByte)] as number;
    const shift = 8 - depth * ((index % perByte) + 1);
    return (byte >> shift) & ((1 << depth) - 1);
  };
  const scale = depth < 8 && colour === 0 ? 255 / ((1 << depth) - 1) : 1;
  for (let y = 0; y < height; y++) {
    const row = rows.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      if (colour === 3) {
        const i = sample(row, x);
        rgba[o] = palette?.[i * 3] ?? 0;
        rgba[o + 1] = palette?.[i * 3 + 1] ?? 0;
        rgba[o + 2] = palette?.[i * 3 + 2] ?? 0;
        rgba[o + 3] = transparency?.[i] ?? 255;
      } else if (colour === 0 || colour === 4) {
        const g = Math.round(sample(row, x * channels) * scale);
        rgba[o] = rgba[o + 1] = rgba[o + 2] = g;
        rgba[o + 3] = colour === 4 ? sample(row, x * channels + 1) : 255;
      } else {
        rgba[o] = sample(row, x * channels);
        rgba[o + 1] = sample(row, x * channels + 1);
        rgba[o + 2] = sample(row, x * channels + 2);
        rgba[o + 3] = colour === 6 ? sample(row, x * channels + 3) : 255;
      }
    }
  }
  return { width, height, data: rgba };
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Buffer): number {
  let c = 0xffffffff;
  for (const byte of bytes) {
    c = (CRC_TABLE[(c ^ byte) & 0xff] as number) ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, body: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0);
  head.write(type, 4, "latin1");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
  return Buffer.concat([head, body, crc]);
}

/** Encodes RGBA as a PNG, choosing each row's filter by the smallest sum of magnitudes. */
export function encodePng(image: Rgba): Buffer {
  const { width, height, data } = image;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  const candidate = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const line = data.subarray(y * stride, (y + 1) * stride);
    const prev = y > 0 ? data.subarray((y - 1) * stride, y * stride) : undefined;
    let best = Number.POSITIVE_INFINITY;
    let bestFilter = 0;
    const target = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let filter = 0; filter <= 4; filter++) {
      let sum = 0;
      for (let x = 0; x < stride; x++) {
        const a = x >= 4 ? (line[x - 4] as number) : 0;
        const up = prev !== undefined ? (prev[x] as number) : 0;
        const c = prev !== undefined && x >= 4 ? (prev[x - 4] as number) : 0;
        const v = line[x] as number;
        const predicted =
          filter === 0
            ? 0
            : filter === 1
              ? a
              : filter === 2
                ? up
                : filter === 3
                  ? (a + up) >> 1
                  : paeth(a, up, c);
        const out = (v - predicted) & 0xff;
        candidate[x] = out;
        sum += out < 128 ? out : 256 - out;
      }
      if (sum < best) {
        best = sum;
        bestFilter = filter;
        candidate.copy(target);
      }
    }
    raw[y * (stride + 1)] = bestFilter;
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ── Operations ──────────────────────────────────────────────────────────────

/** The bounding box of the pixels with alpha above `threshold`, or undefined if none. */
export function opaqueBox(
  image: Rgba,
  threshold = 0,
): { x: number; y: number; width: number; height: number } | undefined {
  let minX = image.width;
  let minY = image.height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      if ((image.data[(y * image.width + x) * 4 + 3] as number) > threshold) {
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
    }
  }
  return maxX < 0
    ? undefined
    : { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

export function crop(
  image: Rgba,
  box: { x: number; y: number; width: number; height: number },
): Rgba {
  const data = new Uint8Array(box.width * box.height * 4);
  for (let y = 0; y < box.height; y++) {
    const from = ((box.y + y) * image.width + box.x) * 4;
    data.set(image.data.subarray(from, from + box.width * 4), y * box.width * 4);
  }
  return { width: box.width, height: box.height, data };
}

/** Crops away fully transparent margins; an all-transparent picture is left alone. */
export function trim(image: Rgba): Rgba {
  const box = opaqueBox(image);
  return box === undefined ? image : crop(image, box);
}

/**
 * Makes the background transparent: the colour most common along the edges
 * (each channel's median), and every pixel within `tolerance` of it (largest
 * channel difference, 0-255) that connects to the edges. Already transparent
 * pixels count as background. The cut edge is shaved by one pixel and
 * softened, which takes off most of a halo. Returns how many pixels went.
 */
export function cutOut(image: Rgba, tolerance = 40): { image: Rgba; removed: number } {
  const { width, height, data } = image;
  const border: number[][] = [[], [], []];
  const visit = (x: number, y: number) => {
    const o = (y * width + x) * 4;
    if ((data[o + 3] as number) >= 128) {
      for (let c = 0; c < 3; c++) {
        border[c]?.push(data[o + c] as number);
      }
    }
  };
  for (let x = 0; x < width; x++) {
    visit(x, 0);
    visit(x, height - 1);
  }
  for (let y = 0; y < height; y++) {
    visit(0, y);
    visit(width - 1, y);
  }
  const background = border.map((values) => {
    if (values.length === 0) {
      return 0;
    }
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)] as number;
  });
  const matches = (i: number): boolean => {
    const o = i * 4;
    if ((data[o + 3] as number) < 32) {
      return true;
    }
    return (
      Math.abs((data[o] as number) - (background[0] as number)) <= tolerance &&
      Math.abs((data[o + 1] as number) - (background[1] as number)) <= tolerance &&
      Math.abs((data[o + 2] as number) - (background[2] as number)) <= tolerance
    );
  };
  // 1: background reached from the edges; flood fill with an explicit stack.
  const outside = new Uint8Array(width * height);
  const stack = new Int32Array(width * height);
  let top = 0;
  const seed = (i: number) => {
    if (outside[i] === 0 && matches(i)) {
      outside[i] = 1;
      stack[top++] = i;
    }
  };
  for (let x = 0; x < width; x++) {
    seed(x);
    seed((height - 1) * width + x);
  }
  for (let y = 0; y < height; y++) {
    seed(y * width);
    seed(y * width + width - 1);
  }
  while (top > 0) {
    const i = stack[--top] as number;
    const x = i % width;
    if (x > 0) seed(i - 1);
    if (x < width - 1) seed(i + 1);
    if (i >= width) seed(i - width);
    if (i < width * (height - 1)) seed(i + width);
  }
  // Keep: 255 inside, 0 outside; shave one pixel, then soften with a 3×3 box.
  let mask: Uint8Array = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i++) {
    mask[i] = outside[i] === 1 ? 0 : 255;
  }
  mask = minFilter(mask, width, height);
  mask = boxBlur(mask, width, height);
  const out = new Uint8Array(data);
  let removed = 0;
  for (let i = 0; i < mask.length; i++) {
    const alpha = Math.round(((data[i * 4 + 3] as number) * (mask[i] as number)) / 255);
    if (alpha === 0 && (data[i * 4 + 3] as number) > 0) {
      removed++;
    }
    out[i * 4 + 3] = alpha;
  }
  return { image: { width, height, data: out }, removed };
}

function minFilter(mask: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let v = 255;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          const m =
            xx < 0 || yy < 0 || xx >= width || yy >= height ? 0 : (mask[yy * width + xx] as number);
          if (m < v) v = m;
        }
      }
      out[y * width + x] = v;
    }
  }
  return out;
}

function boxBlur(mask: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx >= 0 && yy >= 0 && xx < width && yy < height) {
            sum += mask[yy * width + xx] as number;
            n++;
          }
        }
      }
      out[y * width + x] = Math.round(sum / n);
    }
  }
  return out;
}

/**
 * Draws an outline of `width` pixels in `colour` around the opaque shape
 * (alpha 128 and over), behind it, growing the canvas so the outline fits.
 * Distances are exact (Euclidean), so the outline is round at the corners.
 */
export function outline(
  image: Rgba,
  size: number,
  colour: [number, number, number] = [255, 255, 255],
): Rgba {
  if (size <= 0) {
    return image;
  }
  const pad = Math.ceil(size) + 1;
  const width = image.width + pad * 2;
  const height = image.height + pad * 2;
  const data = new Uint8Array(width * height * 4);
  const inside = new Uint8Array(width * height);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const from = (y * image.width + x) * 4;
      const to = ((y + pad) * width + x + pad) * 4;
      data.set(image.data.subarray(from, from + 4), to);
      if ((image.data[from + 3] as number) >= 128) {
        inside[(y + pad) * width + x + pad] = 1;
      }
    }
  }
  const distance = distanceTo(inside, width, height);
  const out = new Uint8Array(data.length);
  for (let i = 0; i < width * height; i++) {
    const d = distance[i] as number;
    // The outline's own alpha: 1 inside the size, fading over the last pixel.
    const ring = Math.max(0, Math.min(1, size + 0.5 - d));
    const o = i * 4;
    const fa = (data[o + 3] as number) / 255;
    const ba = ring;
    const a = fa + ba * (1 - fa);
    if (a <= 0) {
      continue;
    }
    for (let c = 0; c < 3; c++) {
      out[o + c] = Math.round(
        ((data[o + c] as number) * fa + (colour[c] as number) * ba * (1 - fa)) / a,
      );
    }
    out[o + 3] = Math.round(a * 255);
  }
  return { width, height, data: out };
}

/** The Euclidean distance from each pixel to the nearest set one (Felzenszwalb–Huttenlocher). */
function distanceTo(set: Uint8Array, width: number, height: number): Float64Array {
  const INF = 1e20;
  const grid = new Float64Array(width * height);
  for (let i = 0; i < grid.length; i++) {
    grid[i] = set[i] === 1 ? 0 : INF;
  }
  const line = (f: Float64Array, n: number): Float64Array => {
    const d = new Float64Array(n);
    const v = new Int32Array(n);
    const z = new Float64Array(n + 1);
    let k = 0;
    v[0] = 0;
    z[0] = -INF;
    z[1] = INF;
    for (let q = 1; q < n; q++) {
      let s =
        ((f[q] as number) + q * q - ((f[v[k] as number] as number) + (v[k] as number) ** 2)) /
        (2 * q - 2 * (v[k] as number));
      while (s <= (z[k] as number)) {
        k--;
        s =
          ((f[q] as number) + q * q - ((f[v[k] as number] as number) + (v[k] as number) ** 2)) /
          (2 * q - 2 * (v[k] as number));
      }
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < n; q++) {
      while ((z[k + 1] as number) < q) {
        k++;
      }
      d[q] = (q - (v[k] as number)) ** 2 + (f[v[k] as number] as number);
    }
    return d;
  };
  const column = new Float64Array(height);
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      column[y] = grid[y * width + x] as number;
    }
    const d = line(column, height);
    for (let y = 0; y < height; y++) {
      grid[y * width + x] = d[y] as number;
    }
  }
  const row = new Float64Array(width);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      row[x] = grid[y * width + x] as number;
    }
    const d = line(row, width);
    for (let x = 0; x < width; x++) {
      grid[y * width + x] = Math.sqrt(d[x] as number);
    }
  }
  return grid;
}

/**
 * Resizes to `width`×`height`: area averaging when shrinking, bilinear when
 * growing, on premultiplied alpha so transparent pixels don't bleed colour.
 */
export function resize(image: Rgba, width: number, height: number): Rgba {
  if (width === image.width && height === image.height) {
    return image;
  }
  const premultiplied = new Float64Array(image.width * image.height * 4);
  for (let i = 0; i < image.width * image.height; i++) {
    const a = (image.data[i * 4 + 3] as number) / 255;
    premultiplied[i * 4] = (image.data[i * 4] as number) * a;
    premultiplied[i * 4 + 1] = (image.data[i * 4 + 1] as number) * a;
    premultiplied[i * 4 + 2] = (image.data[i * 4 + 2] as number) * a;
    premultiplied[i * 4 + 3] = image.data[i * 4 + 3] as number;
  }
  const horizontal = resample(premultiplied, image.width, image.height, width, true);
  const both = resample(horizontal, width, image.height, height, false);
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const a = both[i * 4 + 3] as number;
    data[i * 4 + 3] = clamp(a);
    if (a > 0) {
      for (let c = 0; c < 3; c++) {
        data[i * 4 + c] = clamp(((both[i * 4 + c] as number) * 255) / a);
      }
    }
  }
  return { width, height, data };
}

function clamp(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

/** Resamples along one axis (x when `alongX`), from `from` samples to `to`. */
function resample(
  src: Float64Array,
  width: number,
  height: number,
  to: number,
  alongX: boolean,
): Float64Array {
  const from = alongX ? width : height;
  const outWidth = alongX ? to : width;
  const outHeight = alongX ? height : to;
  const out = new Float64Array(outWidth * outHeight * 4);
  const lines = alongX ? height : width;
  const index = (line: number, at: number): number =>
    alongX ? line * width + at : at * width + line;
  const outIndex = (line: number, at: number): number =>
    alongX ? line * outWidth + at : at * outWidth + line;
  const scale = from / to;
  for (let line = 0; line < lines; line++) {
    for (let t = 0; t < to; t++) {
      const target = outIndex(line, t) * 4;
      if (scale > 1) {
        // Area average over [t*scale, (t+1)*scale).
        const start = t * scale;
        const end = start + scale;
        let weight = 0;
        for (let s = Math.floor(start); s < Math.min(from, Math.ceil(end)); s++) {
          const w = Math.min(end, s + 1) - Math.max(start, s);
          const o = index(line, s) * 4;
          for (let c = 0; c < 4; c++) {
            out[target + c] = (out[target + c] as number) + (src[o + c] as number) * w;
          }
          weight += w;
        }
        for (let c = 0; c < 4; c++) {
          out[target + c] = (out[target + c] as number) / weight;
        }
      } else {
        const position = Math.max(0, Math.min(from - 1, (t + 0.5) * scale - 0.5));
        const lo = Math.floor(position);
        const hi = Math.min(from - 1, lo + 1);
        const f = position - lo;
        const a = index(line, lo) * 4;
        const b = index(line, hi) * 4;
        for (let c = 0; c < 4; c++) {
          out[target + c] = (src[a + c] as number) * (1 - f) + (src[b + c] as number) * f;
        }
      }
    }
  }
  return out;
}

/** The size that fits `width`×`height` into `side` on its longest side, keeping the ratio. */
export function fitSize(
  width: number,
  height: number,
  side: number,
): { width: number; height: number } {
  return width >= height
    ? { width: side, height: Math.max(1, Math.round((height * side) / width)) }
    : { width: Math.max(1, Math.round((width * side) / height)), height: side };
}

/** Rounds each colour channel to `bits` bits (alpha untouched), so the PNG compresses better. */
export function posterize(image: Rgba, bits: number): Rgba {
  const step = 1 << (8 - bits);
  const data = new Uint8Array(image.data);
  for (let i = 0; i < data.length; i++) {
    if (i % 4 !== 3) {
      data[i] = Math.min(255, Math.round((data[i] as number) / step) * step);
    }
  }
  return { ...image, data };
}
