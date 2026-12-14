import { describe, expect, it } from "vitest";
import {
  decideRoute,
  offlineSetting,
  type RouteTarget,
  widgetTargetSetting,
} from "./session-routing.js";

const here = (name: string): RouteTarget<string> => ({
  identity: `id-${name}`,
  name,
  session: name,
});
const away = (name: string): RouteTarget<string> => ({ identity: `id-${name}`, name });

describe("decideRoute (#225, step 4)", () => {
  it("sends what no rule names to the front desk", () => {
    expect(decideRoute({})).toEqual({ action: "deliver", rule: "front-desk" });
  });

  it("applies each rule on its own", () => {
    expect(decideRoute({ topic: here("a") })).toEqual({
      action: "deliver",
      rule: "topic",
      session: "a",
    });
    expect(decideRoute({ reply: here("b") })).toMatchObject({ rule: "reply", session: "b" });
    expect(decideRoute({ creator: here("c") })).toMatchObject({ rule: "creator", session: "c" });
    expect(decideRoute({ watch: here("d") })).toMatchObject({ rule: "watch", session: "d" });
  });

  it("names the role a route went through when it delivers (#255)", () => {
    expect(decideRoute({ topic: { ...here("a"), role: "designer" } })).toEqual({
      action: "deliver",
      rule: "topic",
      session: "a",
      role: "designer",
    });
  });

  it("applies the rules in order: topic, reply, creator, watch", () => {
    const all = { topic: here("t"), reply: here("r"), creator: here("c"), watch: here("w") };
    expect(decideRoute(all)).toMatchObject({ rule: "topic", session: "t" });
    expect(decideRoute({ ...all, topic: undefined })).toMatchObject({ rule: "reply" });
    expect(decideRoute({ ...all, topic: undefined, reply: undefined })).toMatchObject({
      rule: "creator",
    });
    expect(
      decideRoute({ ...all, topic: undefined, reply: undefined, creator: undefined }),
    ).toMatchObject({ rule: "watch" });
  });

  it("sends anyone but the owner in a private chat to the front desk, naming the session", () => {
    expect(decideRoute({ reply: here("b"), notOwner: true })).toEqual({
      action: "deliver",
      rule: "front-desk",
      meantFor: { session: "b", reason: "not-owner" },
    });
    expect(decideRoute({ creator: away("b"), notOwner: true, event: true })).toEqual({
      action: "deliver",
      rule: "front-desk",
      meantFor: { session: "b", reason: "not-owner" },
    });
    expect(decideRoute({ notOwner: true })).toEqual({ action: "deliver", rule: "front-desk" });
  });

  it("holds a message for an away session by default", () => {
    expect(decideRoute({ topic: away("b") })).toEqual({
      action: "hold",
      rule: "topic",
      identity: "id-b",
      name: "b",
    });
    expect(decideRoute({ reply: away("b"), offline: "hold" })).toMatchObject({ action: "hold" });
  });

  it("gives it to the front desk, marked, when the offline rule says front-desk", () => {
    expect(decideRoute({ reply: away("b"), offline: "front-desk" })).toEqual({
      action: "deliver",
      rule: "front-desk",
      meantFor: { session: "b", reason: "offline" },
    });
    // The session's own rule, by identity.
    const rule = (identity: string) => (identity === "id-b" ? "front-desk" : "hold");
    expect(decideRoute({ topic: away("b"), offline: rule })).toMatchObject({
      action: "deliver",
      meantFor: { reason: "offline" },
    });
    expect(decideRoute({ topic: away("c"), offline: rule })).toMatchObject({ action: "hold" });
  });

  it("always holds events for an away creator", () => {
    expect(decideRoute({ creator: away("b"), offline: "front-desk", event: true })).toEqual({
      action: "hold",
      rule: "creator",
      identity: "id-b",
      name: "b",
    });
  });

  it("puts a route's target session after topic and reply, before creator and watch", () => {
    const all = {
      topic: here("t"),
      reply: here("r"),
      target: here("g"),
      creator: here("c"),
      watch: here("w"),
    };
    expect(decideRoute({ target: here("g") })).toEqual({
      action: "deliver",
      rule: "target",
      session: "g",
    });
    expect(decideRoute(all)).toMatchObject({ rule: "topic" });
    expect(decideRoute({ ...all, topic: undefined })).toMatchObject({ rule: "reply" });
    expect(decideRoute({ ...all, topic: undefined, reply: undefined })).toMatchObject({
      rule: "target",
      session: "g",
    });
  });

  it("applies the offline rule to an away target, for events too", () => {
    expect(decideRoute({ target: away("g"), event: true })).toEqual({
      action: "hold",
      rule: "target",
      identity: "id-g",
      name: "g",
    });
    expect(decideRoute({ target: away("g"), offline: "front-desk", event: true })).toEqual({
      action: "deliver",
      rule: "front-desk",
      meantFor: { session: "g", reason: "offline" },
    });
    expect(decideRoute({ target: away("g"), notOwner: true })).toMatchObject({
      rule: "front-desk",
      meantFor: { reason: "not-owner" },
    });
  });

  it("skips a rule whose session is away and unknown", () => {
    expect(decideRoute({ reply: { name: "gone" }, watch: here("w") })).toMatchObject({
      rule: "watch",
      session: "w",
    });
  });
});

describe("offlineSetting", () => {
  it("reads a session's own offline rule from its settings", () => {
    expect(offlineSetting(undefined)).toBeUndefined();
    expect(offlineSetting("{}")).toBeUndefined();
    expect(offlineSetting('{"offline":"front-desk"}')).toBe("front-desk");
    expect(offlineSetting('{"offline":"hold"}')).toBe("hold");
    expect(offlineSetting('{"offline":"drop"}')).toBeUndefined();
    expect(offlineSetting("not json")).toBeUndefined();
  });
});

describe("widgetTargetSetting", () => {
  it("reads the sessions a session's widget handlers name, for a type and by default", () => {
    const settings = JSON.stringify({
      widgetHandlers: {
        board: { route: "agent", session: "design" },
        "*": { route: "triage", instructions: "x", session: "coder" },
        clock: { route: "agent" },
      },
    });
    expect(widgetTargetSetting(settings, "board")).toEqual({ type: "design", default: "coder" });
    expect(widgetTargetSetting(settings, "clock")).toEqual({ default: "coder" });
    expect(widgetTargetSetting(undefined, "board")).toEqual({});
    expect(widgetTargetSetting("not json", "board")).toEqual({});
  });
});
