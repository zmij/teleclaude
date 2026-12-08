import { describe, expect, it } from "vitest";
import { encode, NdjsonDecoder, NdjsonError } from "./ndjson.js";

describe("encode", () => {
  it("writes one JSON value per line", () => {
    expect(encode({ type: "ping", n: 1 })).toBe('{"type":"ping","n":1}\n');
  });

  it("escapes newlines inside strings so a message stays on one line", () => {
    expect(encode({ text: "a\nb" })).toBe('{"text":"a\\nb"}\n');
  });
});

describe("NdjsonDecoder", () => {
  it("decodes complete lines", () => {
    const decoder = new NdjsonDecoder();
    expect(decoder.push('{"a":1}\n{"b":2}\n')).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it("reassembles values split across chunks", () => {
    const decoder = new NdjsonDecoder();
    expect(decoder.push('{"text":"hel')).toEqual([]);
    expect(decoder.hasPartialLine).toBe(true);
    expect(decoder.push('lo"}\n')).toEqual([{ text: "hello" }]);
    expect(decoder.hasPartialLine).toBe(false);
  });

  it("accepts CRLF line endings and skips blank lines", () => {
    const decoder = new NdjsonDecoder();
    expect(decoder.push('{"a":1}\r\n\r\n\n{"b":2}\r\n')).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it("round-trips encoded messages", () => {
    const decoder = new NdjsonDecoder();
    const messages = [{ type: "send", text: "multi\nline ✓" }, { type: "status" }];
    expect(decoder.push(messages.map(encode).join(""))).toEqual(messages);
  });

  it("rejects malformed lines", () => {
    const decoder = new NdjsonDecoder();
    expect(() => decoder.push("{not json}\n")).toThrow(NdjsonError);
  });

  it("rejects an oversized complete line", () => {
    const decoder = new NdjsonDecoder(8);
    expect(() => decoder.push('{"text":"too long"}\n')).toThrow(NdjsonError);
  });

  it("rejects an oversized partial line before it completes", () => {
    const decoder = new NdjsonDecoder(8);
    expect(() => decoder.push('{"text":"still going')).toThrow(NdjsonError);
  });
});
