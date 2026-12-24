import { randomBytes } from "node:crypto";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import {
  acceptKey,
  CLOSE,
  checkHandshake,
  closePayload,
  encodeFrame,
  type FrameEvent,
  FrameParser,
  OPCODE,
  WebSocketConnection,
} from "./websocket.js";

/** A client frame, as a browser sends it: masked, FIN unless `more`. */
function clientFrame(
  opcode: number,
  payload: Buffer | string,
  options: { more?: boolean; mask?: boolean; rsv?: number; length?: "16" | "64" } = {},
): Buffer {
  const data = typeof payload === "string" ? Buffer.from(payload, "utf8") : payload;
  const masked = options.mask !== false;
  const b0 = (options.more === true ? 0 : 0x80) | (options.rsv ?? 0) | opcode;
  let header: Buffer;
  if (data.length < 126 && options.length === undefined) {
    header = Buffer.from([b0, (masked ? 0x80 : 0) | data.length]);
  } else if (data.length < 65536 && options.length !== "64") {
    header = Buffer.alloc(4);
    header[0] = b0;
    header[1] = (masked ? 0x80 : 0) | 126;
    header.writeUInt16BE(data.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = b0;
    header[1] = (masked ? 0x80 : 0) | 127;
    header.writeUInt32BE(Math.floor(data.length / 2 ** 32), 2);
    header.writeUInt32BE(data.length >>> 0, 6);
  }
  if (!masked) {
    return Buffer.concat([header, data]);
  }
  const key = randomBytes(4);
  const body = Buffer.from(data);
  for (let i = 0; i < body.length; i++) {
    body[i] = (body[i] as number) ^ (key[i & 3] as number);
  }
  return Buffer.concat([header, key, body]);
}

const parse = (bytes: Buffer, max = 1024): FrameEvent[] =>
  new FrameParser({ maxMessageBytes: max }).push(bytes);

describe("the WebSocket handshake", () => {
  it("answers RFC 6455's sample key", () => {
    expect(acceptKey("dGhlIHNhbXBsZSBub25jZQ==")).toBe("s3pPLMBiTxaQ9kYGzzhZRbK+xOo=");
  });

  it("takes version 13 upgrades only, with a proper key", () => {
    const headers = {
      upgrade: "websocket",
      connection: "keep-alive, Upgrade",
      "sec-websocket-version": "13",
      "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
      "sec-websocket-extensions": "permessage-deflate; client_max_window_bits",
    };
    expect(checkHandshake("GET", headers)).toEqual({ ok: true, key: "dGhlIHNhbXBsZSBub25jZQ==" });
    expect(checkHandshake("POST", headers)).toMatchObject({ ok: false, status: 405 });
    expect(checkHandshake("GET", { ...headers, upgrade: "h2c" })).toMatchObject({ status: 400 });
    expect(checkHandshake("GET", { ...headers, "sec-websocket-version": "8" })).toMatchObject({
      status: 426,
      headers: { "sec-websocket-version": "13" },
    });
    expect(checkHandshake("GET", { ...headers, "sec-websocket-key": "short" })).toMatchObject({
      status: 400,
    });
  });
});

describe("the frame parser", () => {
  it("reads masked text in every length form, split anywhere", () => {
    for (const size of [0, 5, 125, 126, 300, 65535, 65536, 70_000]) {
      const text = "é".repeat(Math.floor(size / 2)) + "x".repeat(size % 2);
      const frame = clientFrame(OPCODE.text, text);
      expect(parse(frame, 100_000)).toEqual([{ type: "text", text }]);
      // A byte at a time.
      const parser = new FrameParser({ maxMessageBytes: 100_000 });
      const events: FrameEvent[] = [];
      if (size < 400) {
        for (const byte of frame) {
          events.push(...parser.push(Buffer.from([byte])));
        }
        expect(events).toEqual([{ type: "text", text }]);
      }
    }
  });

  it("reassembles fragments, with control frames between them", () => {
    const bytes = Buffer.concat([
      clientFrame(OPCODE.text, '{"a":', { more: true }),
      clientFrame(OPCODE.ping, "p"),
      clientFrame(OPCODE.continuation, "1", { more: true }),
      clientFrame(OPCODE.continuation, "}"),
      clientFrame(OPCODE.text, "next"),
    ]);
    expect(parse(bytes)).toEqual([
      { type: "ping", payload: Buffer.from("p") },
      { type: "text", text: '{"a":1}' },
      { type: "text", text: "next" },
    ]);
  });

  it("refuses a message over the cap from its header, before its payload arrives", () => {
    const parser = new FrameParser({ maxMessageBytes: 100 });
    const frame = clientFrame(OPCODE.text, "x".repeat(101));
    // Only the header so far: refused already, nothing kept.
    expect(parser.push(frame.subarray(0, 4))).toEqual([
      { type: "error", code: CLOSE.tooBig, reason: "message too large" },
    ]);
    expect(parser.buffered).toBe(0);
    expect(parser.push(frame.subarray(4))).toEqual([]);
    // Across fragments too.
    expect(
      parse(
        Buffer.concat([
          clientFrame(OPCODE.text, "x".repeat(60), { more: true }),
          clientFrame(OPCODE.continuation, "x".repeat(60)),
        ]),
        100,
      ),
    ).toEqual([{ type: "error", code: CLOSE.tooBig, reason: "message too large" }]);
    // A 64-bit length past 2^32.
    const huge = Buffer.from([0x81, 0xff, 0, 0, 0, 1, 0, 0, 0, 0]);
    expect(parse(huge)).toMatchObject([{ type: "error", code: CLOSE.tooBig }]);
  });

  it("refuses what the relay doesn't speak", () => {
    const cases: [Buffer, number][] = [
      [clientFrame(OPCODE.text, "hi", { mask: false }), CLOSE.protocol],
      [clientFrame(OPCODE.text, "hi", { rsv: 0x40 }), CLOSE.protocol],
      [clientFrame(0x3, "hi"), CLOSE.protocol],
      [clientFrame(OPCODE.binary, "hi"), CLOSE.unsupported],
      [clientFrame(OPCODE.continuation, "hi"), CLOSE.protocol],
      [clientFrame(OPCODE.ping, "x".repeat(126)), CLOSE.protocol],
      [clientFrame(OPCODE.ping, "p", { more: true }), CLOSE.protocol],
      [clientFrame(OPCODE.text, Buffer.from([0xc3, 0x28])), CLOSE.badData],
      [clientFrame(OPCODE.text, "short", { length: "16" }), CLOSE.protocol],
      [clientFrame(OPCODE.close, Buffer.from([3])), CLOSE.protocol],
      [clientFrame(OPCODE.close, closePayload(1005, "")), CLOSE.protocol],
      [clientFrame(OPCODE.close, Buffer.from([0x03, 0xe8, 0xff])), CLOSE.badData],
      [
        Buffer.concat([
          clientFrame(OPCODE.text, "a", { more: true }),
          clientFrame(OPCODE.text, "b"),
        ]),
        CLOSE.protocol,
      ],
    ];
    for (const [bytes, code] of cases) {
      const events = parse(bytes);
      expect(events.at(-1), bytes.toString("hex")).toMatchObject({ type: "error", code });
    }
    // Bad UTF-8 split across fragments is still caught (and good UTF-8 split mid-character isn't).
    const euro = Buffer.from("€", "utf8");
    expect(
      parse(
        Buffer.concat([
          clientFrame(OPCODE.text, euro.subarray(0, 1), { more: true }),
          clientFrame(OPCODE.continuation, euro.subarray(1)),
        ]),
      ),
    ).toEqual([{ type: "text", text: "€" }]);
  });

  it("reads close frames with and without a code", () => {
    expect(parse(clientFrame(OPCODE.close, ""))).toEqual([{ type: "close", reason: "" }]);
    expect(parse(clientFrame(OPCODE.close, closePayload(1000, "bye")))).toEqual([
      { type: "close", code: 1000, reason: "bye" },
    ]);
    expect(parse(clientFrame(OPCODE.close, closePayload(4100, "")))).toEqual([
      { type: "close", code: 4100, reason: "" },
    ]);
  });

  it("never throws on random bytes, and stops at its first error (fuzz)", () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    const pieces = () => {
      const choice = Math.floor(random() * 8);
      const text = "x".repeat(Math.floor(random() * 300));
      switch (choice) {
        case 0:
          return clientFrame(OPCODE.text, text);
        case 1:
          return clientFrame(OPCODE.text, text, { more: true });
        case 2:
          return clientFrame(OPCODE.continuation, text, { more: random() < 0.5 });
        case 3:
          return clientFrame(OPCODE.ping, text.slice(0, 125));
        case 4:
          return clientFrame(OPCODE.text, text, { mask: false });
        case 5:
          return randomBytes(Math.floor(random() * 20));
        case 6:
          return clientFrame(OPCODE.close, closePayload(1000, ""));
        default:
          return clientFrame(OPCODE.text, Buffer.from([0xff, 0xfe]));
      }
    };
    for (let round = 0; round < 2000; round++) {
      const parser = new FrameParser({ maxMessageBytes: 256 });
      const stream = Buffer.concat(Array.from({ length: 1 + Math.floor(random() * 6) }, pieces));
      // Cut into random chunks: framing is independent of the chunks.
      const events: FrameEvent[] = [];
      const whole = new FrameParser({ maxMessageBytes: 256 }).push(stream);
      let at = 0;
      while (at < stream.length) {
        const size = 1 + Math.floor(random() * 64);
        events.push(...parser.push(stream.subarray(at, at + size)));
        at += size;
      }
      expect(events).toEqual(whole);
      const errors = events.filter((event) => event.type === "error");
      expect(errors.length).toBeLessThanOrEqual(1);
      if (errors.length === 1) {
        expect(events.at(-1)?.type).toBe("error");
      }
      for (const event of events) {
        if (event.type === "text") {
          expect(Buffer.byteLength(event.text)).toBeLessThanOrEqual(256);
        }
      }
    }
  });
});

describe("a WebSocket connection", () => {
  /** A connection over a stream: what it writes is kept as the client would read it. */
  function connection(maxBufferedBytes = 1 << 20) {
    const toClient: Buffer[] = [];
    const socket = new PassThrough();
    socket.write = ((chunk: Buffer) => {
      toClient.push(Buffer.from(chunk));
      return true;
    }) as typeof socket.write;
    const texts: string[] = [];
    const closes: [number, string][] = [];
    const ws = new WebSocketConnection(socket, Buffer.alloc(0), {
      maxMessageBytes: 1024,
      maxBufferedBytes,
      onText: (text) => texts.push(text),
      onClose: (code, reason) => closes.push([code, reason]),
      closeWaitMs: 20,
    });
    return { toClient, socket, texts, closes, ws };
  }

  it("answers pings, echoes a close and reports it", async () => {
    const c = connection();
    c.socket.emit("data", clientFrame(OPCODE.text, "hello"));
    c.socket.emit("data", clientFrame(OPCODE.ping, "p"));
    expect(c.texts).toEqual(["hello"]);
    expect(c.toClient[0]).toEqual(encodeFrame(OPCODE.pong, Buffer.from("p")));
    c.socket.emit("data", clientFrame(OPCODE.close, closePayload(1000, "bye")));
    expect(c.toClient[1]).toEqual(encodeFrame(OPCODE.close, closePayload(1000, "")));
    c.socket.destroy();
    await new Promise((resolve) => setImmediate(resolve));
    expect(c.closes).toEqual([[1000, "bye"]]);
    expect(c.ws.send("late")).toBe("closed");
  });

  it("closes on a protocol error with its code", async () => {
    const c = connection();
    c.socket.emit("data", clientFrame(OPCODE.text, "x", { mask: false }));
    const frame = c.toClient[0] as Buffer;
    expect(frame[0]).toBe(0x88);
    expect(frame.readUInt16BE(2)).toBe(CLOSE.protocol);
    c.socket.destroy();
    await new Promise((resolve) => setImmediate(resolve));
    expect(c.closes[0]?.[0]).toBe(CLOSE.protocol);
  });

  it("frames what it sends in every length form", () => {
    for (const size of [3, 200, 70_000]) {
      const frame = encodeFrame(OPCODE.text, Buffer.alloc(size, 0x61));
      expect(frame[0]).toBe(0x81);
      // Server frames are never masked.
      expect((frame[1] as number) & 0x80).toBe(0);
      expect(frame.length).toBe(size + (size < 126 ? 2 : size < 65536 ? 4 : 10));
    }
  });
});
