/**
 * The switchboard's own WebSocket server (RFC 6455), for the app rooms' relay
 * (docs/design/app-rooms.md#the-websocket-server-in-house). Server side only,
 * and only what the relay needs:
 *
 * - the handshake: `Sec-WebSocket-Key` to `Sec-WebSocket-Accept`, version 13
 *   only, no subprotocols and no extensions (permessage-deflate is declined
 *   by not answering it);
 * - frames: client frames must be masked; text (UTF-8, checked); binary is
 *   refused (1003); continuation, reassembled up to the message cap; close,
 *   ping and pong; the 7-, 16- and 64-bit lengths, the cap checked from the
 *   header before the payload is read;
 * - back-pressure: what the socket hasn't sent yet is counted, and the caller
 *   closes a socket past its cap instead of queueing without end.
 *
 * The parser (`FrameParser`) is pure: bytes in, events out, so it is tested
 * against frames a browser sends and fuzzed without a socket.
 */
import { createHash } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import type { Duplex } from "node:stream";

/** RFC 6455's GUID for the accept key. */
const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

export const OPCODE = {
  continuation: 0x0,
  text: 0x1,
  binary: 0x2,
  close: 0x8,
  ping: 0x9,
  pong: 0xa,
} as const;

/** Close codes (RFC 6455 section 7.4.1), and the relay's own in the 4000 range. */
export const CLOSE = {
  normal: 1000,
  goingAway: 1001,
  protocol: 1002,
  unsupported: 1003,
  badData: 1007,
  policy: 1008,
  tooBig: 1009,
  serverError: 1011,
  restart: 1012,
  /** The relay's: no valid ticket in time. */
  unauthorized: 4001,
  /** The relay's: the person may no longer open the app, or the app is gone. */
  access: 4003,
  /** The relay's: the receiver didn't keep up (its unsent buffer passed the cap). */
  slow: 4008,
  /** The relay's: no pong to a keep-alive ping. */
  timeout: 4009,
} as const;

/** `Sec-WebSocket-Accept` for a key. */
export function acceptKey(key: string): string {
  return createHash("sha1").update(`${key}${WS_GUID}`).digest("base64");
}

export type HandshakeCheck =
  | { ok: true; key: string }
  | { ok: false; status: number; message: string; headers?: Record<string, string> };

/** Whether a header lists a token (comma-separated, case ignored). */
function lists(value: string | string[] | undefined, token: string): boolean {
  const text = Array.isArray(value) ? value.join(",") : (value ?? "");
  return text
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .includes(token);
}

/** Checks an upgrade request's WebSocket headers (not its path, origin or app). */
export function checkHandshake(
  method: string | undefined,
  headers: IncomingHttpHeaders,
): HandshakeCheck {
  if (method !== "GET") {
    return { ok: false, status: 405, message: "GET only" };
  }
  if (!lists(headers.upgrade, "websocket") || !lists(headers.connection, "upgrade")) {
    return { ok: false, status: 400, message: "not a WebSocket upgrade" };
  }
  if (headers["sec-websocket-version"] !== "13") {
    return {
      ok: false,
      status: 426,
      message: "WebSocket version 13 only",
      headers: { "sec-websocket-version": "13" },
    };
  }
  const key = headers["sec-websocket-key"];
  if (
    typeof key !== "string" ||
    !/^[A-Za-z0-9+/]{22}==$/.test(key) ||
    Buffer.from(key, "base64").length !== 16
  ) {
    return { ok: false, status: 400, message: "bad Sec-WebSocket-Key" };
  }
  return { ok: true, key };
}

/** The 101 answer that completes the handshake: no subprotocol, no extension. */
export function handshakeResponse(key: string): string {
  return (
    "HTTP/1.1 101 Switching Protocols\r\n" +
    "Upgrade: websocket\r\n" +
    "Connection: Upgrade\r\n" +
    `Sec-WebSocket-Accept: ${acceptKey(key)}\r\n\r\n`
  );
}

/** Refuses an upgrade with a plain HTTP answer, and drops the socket. */
export function refuseUpgrade(
  socket: Duplex,
  status: number,
  message: string,
  headers: Record<string, string> = {},
): void {
  const reason = STATUS_TEXT[status] ?? "Error";
  const extra = Object.entries(headers)
    .map(([name, value]) => `${name}: ${value}\r\n`)
    .join("");
  const body = `${message}\n`;
  socket.end(
    `HTTP/1.1 ${status} ${reason}\r\nContent-Type: text/plain; charset=utf-8\r\n` +
      `Content-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n${extra}\r\n${body}`,
  );
}

const STATUS_TEXT: Record<number, string> = {
  400: "Bad Request",
  403: "Forbidden",
  404: "Not Found",
  405: "Method Not Allowed",
  426: "Upgrade Required",
  429: "Too Many Requests",
  503: "Service Unavailable",
};

/** What the parser makes of the bytes. */
export type FrameEvent =
  | { type: "text"; text: string }
  | { type: "ping"; payload: Buffer }
  | { type: "pong"; payload: Buffer }
  | { type: "close"; code?: number; reason: string }
  /** A protocol error: close the socket with this code. Nothing more is parsed. */
  | { type: "error"; code: number; reason: string };

const DECODER = new TextDecoder("utf-8", { fatal: true });

/** Whether a close code may be sent by a peer (RFC 6455 section 7.4). */
function validCloseCode(code: number): boolean {
  return (
    (code >= 1000 && code <= 1003) ||
    (code >= 1007 && code <= 1014) ||
    (code >= 3000 && code <= 4999)
  );
}

/**
 * An incremental parser of client frames. `push` takes the bytes as they
 * arrive and returns what they completed. A message larger than
 * `maxMessageBytes` (counted across its fragments, from each frame's header,
 * before its payload is kept) is an error (1009); so are an unmasked frame,
 * reserved bits, unknown opcodes, fragmented or long control frames, a
 * continuation without a start, a new message inside a fragmented one (1002),
 * binary data (1003) and text that isn't UTF-8 (1007). After an error the
 * parser takes nothing more.
 */
export class FrameParser {
  readonly #maxMessageBytes: number;
  #chunks: Buffer[] = [];
  #buffered = 0;
  /** The fragments of a message in progress (text only). */
  #fragments: Buffer[] | undefined;
  #fragmentBytes = 0;
  #failed = false;

  constructor(options: { maxMessageBytes: number }) {
    this.#maxMessageBytes = options.maxMessageBytes;
  }

  /** Bytes held while a frame is incomplete. */
  get buffered(): number {
    return this.#buffered;
  }

  push(chunk: Buffer): FrameEvent[] {
    if (this.#failed) {
      return [];
    }
    if (chunk.length > 0) {
      this.#chunks.push(chunk);
      this.#buffered += chunk.length;
    }
    const events: FrameEvent[] = [];
    for (;;) {
      const event = this.#next();
      if (event === undefined) {
        return events;
      }
      if (event !== null) {
        events.push(event);
        if (event.type === "error") {
          this.#failed = true;
          this.#chunks = [];
          this.#buffered = 0;
          return events;
        }
      }
    }
  }

  /** The first `n` buffered bytes, without taking them (undefined when fewer). */
  #peek(n: number): Buffer | undefined {
    if (this.#buffered < n) {
      return undefined;
    }
    if (n === 0) {
      return Buffer.alloc(0);
    }
    const first = this.#chunks[0] as Buffer;
    if (first.length >= n) {
      return first.subarray(0, n);
    }
    const joined = Buffer.concat(this.#chunks);
    this.#chunks = [joined];
    return joined.subarray(0, n);
  }

  /** Takes `n` bytes off the front. */
  #take(n: number): Buffer {
    const joined = this.#peek(n) as Buffer;
    const out = Buffer.from(joined);
    let left = n;
    while (left > 0) {
      const first = this.#chunks[0] as Buffer;
      if (first.length <= left) {
        this.#chunks.shift();
        left -= first.length;
      } else {
        this.#chunks[0] = first.subarray(left);
        left = 0;
      }
    }
    this.#buffered -= n;
    return out;
  }

  /** One frame: an event, null (a frame that completed nothing yet), undefined (need more bytes). */
  #next(): FrameEvent | null | undefined {
    const head = this.#peek(2);
    if (head === undefined) {
      return undefined;
    }
    const b0 = head[0] as number;
    const b1 = head[1] as number;
    const fin = (b0 & 0x80) !== 0;
    const opcode = b0 & 0x0f;
    if ((b0 & 0x70) !== 0) {
      return { type: "error", code: CLOSE.protocol, reason: "reserved bits set (no extensions)" };
    }
    if ((b1 & 0x80) === 0) {
      return { type: "error", code: CLOSE.protocol, reason: "client frames must be masked" };
    }
    const control = opcode >= 0x8;
    if (
      ![
        OPCODE.continuation,
        OPCODE.text,
        OPCODE.binary,
        OPCODE.close,
        OPCODE.ping,
        OPCODE.pong,
      ].includes(opcode as 0)
    ) {
      return { type: "error", code: CLOSE.protocol, reason: `unknown opcode ${opcode}` };
    }
    let length = b1 & 0x7f;
    let headerBytes = 2;
    if (length === 126) {
      const ext = this.#peek(4);
      if (ext === undefined) {
        return undefined;
      }
      length = ext.readUInt16BE(2);
      headerBytes = 4;
      if (length < 126) {
        return { type: "error", code: CLOSE.protocol, reason: "length not in its shortest form" };
      }
    } else if (length === 127) {
      const ext = this.#peek(10);
      if (ext === undefined) {
        return undefined;
      }
      const high = ext.readUInt32BE(2);
      const low = ext.readUInt32BE(6);
      if (high >= 0x80000000) {
        return { type: "error", code: CLOSE.protocol, reason: "the length's top bit is set" };
      }
      // Anything past 2^32 is far past any cap: no need for its exact value.
      length = high > 0 ? Number.MAX_SAFE_INTEGER : low;
      headerBytes = 10;
      if (length < 65536) {
        return { type: "error", code: CLOSE.protocol, reason: "length not in its shortest form" };
      }
    }
    if (control && (!fin || length > 125)) {
      return {
        type: "error",
        code: CLOSE.protocol,
        reason: "control frames are short and never fragmented",
      };
    }
    if (!control) {
      if (opcode === OPCODE.continuation && this.#fragments === undefined) {
        return { type: "error", code: CLOSE.protocol, reason: "continuation without a message" };
      }
      if (opcode !== OPCODE.continuation && this.#fragments !== undefined) {
        return {
          type: "error",
          code: CLOSE.protocol,
          reason: "a new message inside a fragmented one",
        };
      }
      if (opcode === OPCODE.binary) {
        return { type: "error", code: CLOSE.unsupported, reason: "text (JSON) messages only" };
      }
      // The cap, from the header: the payload is never kept past it.
      if (this.#fragmentBytes + length > this.#maxMessageBytes) {
        return { type: "error", code: CLOSE.tooBig, reason: "message too large" };
      }
    }
    const total = headerBytes + 4 + length;
    if (this.#buffered < total) {
      return undefined;
    }
    this.#take(headerBytes);
    const mask = this.#take(4);
    const payload = this.#take(length);
    for (let i = 0; i < payload.length; i++) {
      payload[i] = (payload[i] as number) ^ (mask[i & 3] as number);
    }
    switch (opcode) {
      case OPCODE.ping:
        return { type: "ping", payload };
      case OPCODE.pong:
        return { type: "pong", payload };
      case OPCODE.close: {
        if (payload.length === 0) {
          return { type: "close", reason: "" };
        }
        if (payload.length === 1) {
          return {
            type: "error",
            code: CLOSE.protocol,
            reason: "a close frame's code is two bytes",
          };
        }
        const code = payload.readUInt16BE(0);
        if (!validCloseCode(code)) {
          return {
            type: "error",
            code: CLOSE.protocol,
            reason: `close code ${code} is not allowed`,
          };
        }
        try {
          return { type: "close", code, reason: DECODER.decode(payload.subarray(2)) };
        } catch {
          return { type: "error", code: CLOSE.badData, reason: "a close reason that isn't UTF-8" };
        }
      }
      default: {
        // Text, or its continuation.
        if (!fin) {
          this.#fragments ??= [];
          this.#fragments.push(payload);
          this.#fragmentBytes += length;
          return null;
        }
        const whole =
          this.#fragments === undefined ? payload : Buffer.concat([...this.#fragments, payload]);
        this.#fragments = undefined;
        this.#fragmentBytes = 0;
        try {
          return { type: "text", text: DECODER.decode(whole) };
        } catch {
          return { type: "error", code: CLOSE.badData, reason: "text that isn't UTF-8" };
        }
      }
    }
  }
}

/** A server frame (never masked): FIN set, one frame per message. */
export function encodeFrame(opcode: number, payload: Buffer): Buffer {
  const length = payload.length;
  let header: Buffer;
  if (length < 126) {
    header = Buffer.from([0x80 | opcode, length]);
  } else if (length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeUInt32BE(Math.floor(length / 2 ** 32), 2);
    header.writeUInt32BE(length >>> 0, 6);
  }
  return Buffer.concat([header, payload]);
}

/** A close frame's payload: the code and a reason cut to fit 123 bytes. */
export function closePayload(code: number, reason: string): Buffer {
  let text = Buffer.from(reason, "utf8");
  if (text.length > 123) {
    text = Buffer.from(reason.slice(0, 60), "utf8").subarray(0, 123);
  }
  const out = Buffer.alloc(2 + text.length);
  out.writeUInt16BE(code, 0);
  text.copy(out, 2);
  return out;
}

export interface WebSocketOptions {
  maxMessageBytes: number;
  /** Bytes the socket may hold unsent before `send` answers "slow". */
  maxBufferedBytes: number;
  onText: (text: string) => void;
  /** Once, when the socket is gone (closed by either side, or dropped). */
  onClose: (code: number, reason: string) => void;
  /** How long a close waits for the peer's own close frame before dropping the socket. */
  closeWaitMs?: number;
}

/**
 * One accepted WebSocket on a socket the handshake completed. Text in
 * through `onText`, out through `send`; pings answered; a close answered
 * and the socket ended.
 */
export class WebSocketConnection {
  readonly #socket: Duplex;
  readonly #options: WebSocketOptions;
  readonly #parser: FrameParser;
  #state: "open" | "closing" | "closed" = "open";
  #closeTimer: NodeJS.Timeout | undefined;
  #closed = { code: CLOSE.goingAway as number, reason: "" };
  /** Pings sent with no pong since. */
  pendingPings = 0;

  constructor(socket: Duplex, head: Buffer, options: WebSocketOptions) {
    this.#socket = socket;
    this.#options = options;
    this.#parser = new FrameParser({ maxMessageBytes: options.maxMessageBytes });
    socket.on("data", (chunk: Buffer) => this.#receive(chunk));
    socket.on("error", () => {
      // A dropped peer: "close" follows.
    });
    socket.on("close", () => this.#gone());
    socket.on("end", () => {
      if (this.#state === "open") {
        // The peer ended without a close frame.
        this.#closed = { code: 1006, reason: "dropped" };
      }
      socket.end();
    });
    if (head.length > 0) {
      this.#receive(head);
    }
  }

  get open(): boolean {
    return this.#state === "open";
  }

  /** Bytes written to the socket that it hasn't sent yet. */
  get buffered(): number {
    return this.#socket.writableLength;
  }

  /**
   * Sends one text message. "slow" when the socket's unsent bytes are past the
   * cap after it (the caller closes it: no silent gaps); "closed" when it is gone.
   */
  send(text: string): "sent" | "slow" | "closed" {
    if (this.#state !== "open") {
      return "closed";
    }
    this.#socket.write(encodeFrame(OPCODE.text, Buffer.from(text, "utf8")));
    return this.#socket.writableLength > this.#options.maxBufferedBytes ? "slow" : "sent";
  }

  ping(): void {
    if (this.#state === "open") {
      this.pendingPings += 1;
      this.#socket.write(encodeFrame(OPCODE.ping, Buffer.alloc(0)));
    }
  }

  /** Starts the closing handshake; the socket is dropped if the peer doesn't answer in time. */
  close(code: number, reason: string): void {
    if (this.#state !== "open") {
      return;
    }
    this.#state = "closing";
    this.#closed = { code, reason };
    this.#socket.write(encodeFrame(OPCODE.close, closePayload(code, reason)));
    this.#closeTimer = setTimeout(() => this.#socket.destroy(), this.#options.closeWaitMs ?? 2000);
    this.#closeTimer.unref?.();
  }

  /** Drops the socket at once (a peer that stopped reading, or a shutdown). */
  terminate(code: number, reason: string): void {
    if (this.#state === "open") {
      this.#closed = { code, reason };
    }
    this.#state = "closing";
    this.#socket.destroy();
  }

  #receive(chunk: Buffer): void {
    for (const event of this.#parser.push(chunk)) {
      if (this.#state === "closed") {
        return;
      }
      switch (event.type) {
        case "text":
          if (this.#state === "open") {
            this.#options.onText(event.text);
          }
          break;
        case "ping":
          if (this.#state === "open") {
            this.#socket.write(encodeFrame(OPCODE.pong, event.payload));
          }
          break;
        case "pong":
          this.pendingPings = 0;
          break;
        case "close":
          if (this.#state === "open") {
            // The peer closes: echo its code, then end.
            this.#closed = { code: event.code ?? 1005, reason: event.reason };
            this.#socket.write(
              encodeFrame(
                OPCODE.close,
                event.code === undefined ? Buffer.alloc(0) : closePayload(event.code, ""),
              ),
            );
          }
          this.#state = "closing";
          this.#socket.end();
          break;
        case "error":
          // Nothing more is read: the close frame goes, and the socket ends.
          this.close(event.code, event.reason);
          this.#socket.end();
          break;
      }
    }
  }

  #gone(): void {
    if (this.#state === "closed") {
      return;
    }
    this.#state = "closed";
    clearTimeout(this.#closeTimer);
    this.#options.onClose(this.#closed.code, this.#closed.reason);
  }
}
