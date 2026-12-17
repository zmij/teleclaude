import { describe, expect, it } from "vitest";
import { Secret } from "../shared/config.js";
import {
  appTokenKey,
  bearerOf,
  fileCapability,
  randomTokenKey,
  readBearer,
  readCapability,
  signBearer,
} from "./app-tokens.js";

const KEY = appTokenKey(new Secret("123456:TEST-not-a-real-token"));
const SESSION = "a".repeat(64);
const NOW = Date.parse("2026-12-11T12:00:00Z");

describe("app tokens", () => {
  it("signs and reads a bearer token until it expires", () => {
    const token = signBearer(KEY, {
      app: "demo",
      version: 3,
      session: SESSION,
      expiresAt: NOW + 1000,
    });
    expect(readBearer(KEY, token, NOW)).toEqual({
      app: "demo",
      version: 3,
      session: SESSION,
      expiresAt: NOW + 1000,
    });
    expect(readBearer(KEY, token, NOW + 1000)).toBeUndefined();
    expect(readBearer(randomTokenKey(), token, NOW)).toBeUndefined();
  });

  it("refuses tampered and malformed bearer tokens", () => {
    const token = signBearer(KEY, {
      app: "demo",
      version: 1,
      session: SESSION,
      expiresAt: NOW + 1000,
    });
    const [payload, mac] = token.split(".") as [string, string];
    const other = Buffer.from(
      JSON.stringify({ a: "other", v: 1, s: SESSION, e: NOW + 1000 }),
    ).toString("base64url");
    expect(readBearer(KEY, `${other}.${mac}`, NOW)).toBeUndefined();
    expect(readBearer(KEY, `${payload}.${mac}.x`, NOW)).toBeUndefined();
    expect(readBearer(KEY, payload, NOW)).toBeUndefined();
    expect(readBearer(KEY, "x".repeat(600), NOW)).toBeUndefined();
    const bad = Buffer.from(
      JSON.stringify({ a: "demo", v: 1, s: "nothex", e: NOW + 1000 }),
    ).toString("base64url");
    expect(
      readBearer(KEY, signBearer(KEY, { app: "demo", version: 1, session: "x", expiresAt: 1 }), 0),
    ).toBeUndefined();
    expect(readBearer(KEY, `${bad}.${mac}`, NOW)).toBeUndefined();
  });

  it("binds a file capability to its app and session", () => {
    const capability = fileCapability(KEY, "demo", SESSION);
    expect(readCapability(KEY, "demo", capability)).toBe(SESSION);
    expect(readCapability(KEY, "other", capability)).toBeUndefined();
    expect(readCapability(KEY, "demo", capability.replace(/^a/, "b"))).toBeUndefined();
    expect(readCapability(KEY, "demo", "nope")).toBeUndefined();
  });

  it("reads the Authorization header", () => {
    expect(bearerOf("Bearer abc.def")).toBe("abc.def");
    expect(bearerOf("Basic abc")).toBeUndefined();
    expect(bearerOf(undefined)).toBeUndefined();
    expect(bearerOf("Bearer a b")).toBeUndefined();
  });
});
