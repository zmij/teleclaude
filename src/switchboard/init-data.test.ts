import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Secret } from "../shared/config.js";
import {
  checkInitData,
  newChatToken,
  splitChatToken,
  splitStartParam,
  startParamOf,
  webAppKey,
  withChatToken,
} from "./init-data.js";

const KEY = webAppKey(new Secret("123456:TEST-not-a-real-token"));
const NOW = Date.parse("2026-12-11T12:00:00Z");
const NOW_S = Math.floor(NOW / 1000);

function sign(fields: Record<string, string>, key = KEY): string {
  const check = Object.keys(fields)
    .sort()
    .map((name) => `${name}=${fields[name]}`)
    .join("\n");
  const hash = createHmac("sha256", key).update(check).digest("hex");
  return new URLSearchParams({ ...fields, hash }).toString();
}

const user = (id: number, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ id, first_name: "Ann & Bob = ok?", ...extra });

describe("checkInitData", () => {
  it("accepts data Telegram signed, with the decoded values", () => {
    const raw = sign({
      auth_date: String(NOW_S - 60),
      query_id: "AAH",
      user: user(42),
      signature: "abc",
    });
    expect(checkInitData(raw, KEY, NOW)).toEqual({
      ok: true,
      data: { userId: 42, firstName: "Ann & Bob = ok?", authDate: NOW_S - 60 },
    });
  });

  it("reports a link launch's start_param and chat type", () => {
    const raw = sign({
      auth_date: String(NOW_S),
      user: user(42),
      start_param: "demo__x",
      chat_type: "supergroup",
      chat_instance: "-1",
    });
    expect(checkInitData(raw, KEY, NOW)).toMatchObject({
      ok: true,
      data: { userId: 42, startParam: "demo__x", chatType: "supergroup" },
    });
  });

  it("refuses another bot's signature, changed fields and a bad hash", () => {
    const fields = { auth_date: String(NOW_S), user: user(42) };
    const other = webAppKey(new Secret("654321:OTHER"));
    expect(checkInitData(sign(fields, other), KEY, NOW)).toEqual({
      ok: false,
      reason: "bad signature",
    });
    const changed = sign(fields).replace("42", "43");
    expect(checkInitData(changed, KEY, NOW)).toMatchObject({ ok: false });
    const noHash = new URLSearchParams(fields).toString();
    expect(checkInitData(noHash, KEY, NOW)).toEqual({ ok: false, reason: "no hash" });
    expect(checkInitData(`${sign(fields)}&extra=1`, KEY, NOW)).toEqual({
      ok: false,
      reason: "bad signature",
    });
  });

  it("refuses duplicate fields, empty and oversized data", () => {
    const raw = sign({ auth_date: String(NOW_S), user: user(42) });
    expect(checkInitData(`${raw}&user=${encodeURIComponent(user(1))}`, KEY, NOW)).toEqual({
      ok: false,
      reason: "duplicate field user",
    });
    expect(checkInitData("", KEY, NOW)).toMatchObject({ ok: false });
    expect(checkInitData("a".repeat(5000), KEY, NOW)).toMatchObject({ ok: false });
  });

  it("checks freshness: at most an hour old, five minutes ahead", () => {
    const at = (seconds: number) => sign({ auth_date: String(seconds), user: user(42) });
    expect(checkInitData(at(NOW_S - 3600), KEY, NOW).ok).toBe(true);
    expect(checkInitData(at(NOW_S - 3601), KEY, NOW)).toEqual({ ok: false, reason: "expired" });
    expect(checkInitData(at(NOW_S + 300), KEY, NOW).ok).toBe(true);
    expect(checkInitData(at(NOW_S + 301), KEY, NOW)).toEqual({
      ok: false,
      reason: "from the future",
    });
  });

  it("needs a real person", () => {
    const base = { auth_date: String(NOW_S) };
    expect(checkInitData(sign(base), KEY, NOW)).toEqual({ ok: false, reason: "no user" });
    expect(checkInitData(sign({ ...base, user: "{" }), KEY, NOW)).toEqual({
      ok: false,
      reason: "bad user",
    });
    expect(checkInitData(sign({ ...base, user: user(-5) }), KEY, NOW)).toEqual({
      ok: false,
      reason: "bad user",
    });
    expect(checkInitData(sign({ ...base, user: user(7, { is_bot: true }) }), KEY, NOW)).toEqual({
      ok: false,
      reason: "a bot",
    });
  });
});

describe("splitStartParam", () => {
  it("splits the app id from its parameter", () => {
    expect(splitStartParam("demo")).toEqual({ app: "demo" });
    expect(splitStartParam("demo__line-42")).toEqual({ app: "demo", param: "line-42" });
    expect(splitStartParam("demo__a__b")).toEqual({ app: "demo", param: "a__b" });
    // App ids may hold "--", never "_": the id is everything before the first "__".
    expect(splitStartParam("my--app__x")).toEqual({ app: "my--app", param: "x" });
  });

  it("round-trips through startParamOf", () => {
    expect(startParamOf("demo")).toBe("demo");
    expect(startParamOf("demo", "")).toBe("demo");
    expect(startParamOf("my--app", "a_b-c")).toBe("my--app__a_b-c");
    expect(splitStartParam(startParamOf("my--app", "a_b-c"))).toEqual({
      app: "my--app",
      param: "a_b-c",
    });
  });
});

describe("link tokens", () => {
  it("are random, and of the characters startapp allows", () => {
    const a = newChatToken();
    const b = newChatToken();
    expect(a).toMatch(/^tc[0-9a-f]{32}$/);
    expect(a).not.toBe(b);
  });

  it("go in front of the app's own parameter, and come off it", () => {
    const token = newChatToken();
    expect(withChatToken(token)).toBe(token);
    expect(withChatToken(token, "")).toBe(token);
    expect(withChatToken(token, "line-42")).toBe(`${token}__line-42`);
    expect(splitChatToken(token)).toEqual({ token });
    expect(splitChatToken(`${token}__a__b`)).toEqual({ token, param: "a__b" });
    // The whole round trip of a main-app link's start parameter.
    const start = startParamOf("demo", withChatToken(token, "x"));
    expect(start).toBe(`demo__${token}__x`);
    expect(splitChatToken(splitStartParam(start).param as string)).toEqual({ token, param: "x" });
  });

  it("leave an app's own parameter alone", () => {
    for (const param of [
      "line-42",
      "tc123",
      `tc${"0".repeat(31)}`,
      `tc${"A".repeat(32)}`,
      "x__y",
    ]) {
      expect(splitChatToken(param)).toBeUndefined();
    }
  });
});
