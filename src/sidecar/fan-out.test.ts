import { describe, expect, it } from "vitest";
import {
  FAN_OUT_ID,
  FAN_OUT_MAX,
  FAN_OUT_TTL_MS,
  type FanOutCandidate,
  FanOuts,
  fanOutRecipients,
  newFanOutId,
  parseFanOut,
  recipientsLine,
} from "./fan-out.js";

const session = (
  name: string,
  roles: string[] = [],
  extra: Partial<FanOutCandidate> = {},
): FanOutCandidate => ({
  sessionId: `id-${name}`,
  name,
  roles,
  attached: true,
  headroom: true,
  ...extra,
});

describe("parseFanOut", () => {
  it("reads a bare @all and strips it", () => {
    expect(parseFanOut("@all who is here?")).toEqual({
      target: { kind: "all" },
      label: "@all",
      text: "who is here?",
    });
  });

  it("reads roles, lower-cased and once each", () => {
    expect(parseFanOut("@all:Coder,design,coder  report")).toEqual({
      target: { kind: "roles", roles: ["coder", "design"] },
      label: "@all:coder,design",
      text: "report",
    });
    expect(parseFanOut("@all:generic report who is not assigned a role yet?")?.target).toEqual({
      kind: "roles",
      roles: ["generic"],
    });
  });

  it("takes the prefix only as the first word", () => {
    expect(parseFanOut("hello @all")).toBeUndefined();
    expect(parseFanOut("@alliance rules")).toBeUndefined();
    expect(parseFanOut("@all,")).toBeUndefined();
    expect(parseFanOut("@all:")).toBeUndefined();
    expect(parseFanOut("@all:,")).toBeUndefined();
  });

  it("allows leading space, a newline after it, and nothing after it", () => {
    expect(parseFanOut("  @ALL\nline two")?.text).toBe("line two");
    expect(parseFanOut("@all")).toEqual({ target: { kind: "all" }, label: "@all", text: "" });
  });
});

describe("fanOutRecipients", () => {
  const sessions = [
    session("coder", ["coder"]),
    session("design", ["designer"]),
    session("poc"),
    session("review", ["reviewer"], { attached: false }),
    session("qa", [], { headroom: false, until: " until 14:00" }),
  ];
  const defined = ["coder", "designer", "reviewer"];

  it("sends @all to every attached session with budget, generic ones included", () => {
    const result = fanOutRecipients({ kind: "all" }, sessions, defined);
    expect(result.recipients.map((r) => r.name)).toEqual(["coder", "design", "poc"]);
    expect(result.skipped).toEqual([
      { name: "review", reason: "away" },
      { name: "qa", reason: "out-of-usage", until: " until 14:00" },
    ]);
    expect(recipientsLine(result, defined)).toBe(
      "Sent to 3: coder, design, poc. Skipped: review (away), qa (out of usage until 14:00).",
    );
  });

  it("sends @all:<roles> to the holders of any of them, once each", () => {
    const both = [...sessions, session("lead", ["coder", "designer"])];
    const result = fanOutRecipients({ kind: "roles", roles: ["coder", "designer"] }, both, defined);
    expect(result.recipients.map((r) => r.name)).toEqual(["coder", "design", "lead"]);
  });

  it("sends @all:generic to the sessions with no role", () => {
    const result = fanOutRecipients({ kind: "roles", roles: ["generic"] }, sessions, defined);
    expect(result.recipients.map((r) => r.name)).toEqual(["poc"]);
    expect(result.skipped).toEqual([{ name: "qa", reason: "out-of-usage", until: " until 14:00" }]);
  });

  it("sends to nobody when a role is unknown, and says which", () => {
    const result = fanOutRecipients(
      { kind: "roles", roles: ["coder", "ghost"] },
      sessions,
      defined,
    );
    expect(result.recipients).toEqual([]);
    expect(result.unknownRoles).toEqual(["ghost"]);
    expect(recipientsLine(result, defined)).toBe(
      "Sent to nobody: no role named ghost. Roles here: generic, coder, designer, reviewer.",
    );
  });

  it("says when nobody matches", () => {
    const result = fanOutRecipients({ kind: "roles", roles: ["reviewer"] }, sessions, defined);
    expect(recipientsLine(result, defined)).toBe(
      "Sent to nobody: no session matches it. Skipped: review (away).",
    );
    expect(recipientsLine(result, defined, true)).toBe(
      "Sent to nobody: there was nothing after the @all.",
    );
  });
});

describe("FanOuts", () => {
  it("makes ids its pattern accepts", () => {
    expect(newFanOutId()).toMatch(FAN_OUT_ID);
    expect(newFanOutId()).not.toBe(newFanOutId());
  });

  it("forgets fan-outs after a day, and the oldest past the cap", () => {
    let now = 0;
    const fanOuts = new FanOuts(() => now);
    fanOuts.add({ id: "a", chatId: 1, recipients: new Set(["s"]) });
    now = FAN_OUT_TTL_MS - 1;
    expect(fanOuts.get("a")?.chatId).toBe(1);
    now = FAN_OUT_TTL_MS + 1;
    expect(fanOuts.get("a")).toBeUndefined();
    for (let i = 0; i <= FAN_OUT_MAX; i += 1) {
      fanOuts.add({ id: `f${i}`, chatId: i, recipients: new Set() });
    }
    expect(fanOuts.get("f0")).toBeUndefined();
    expect(fanOuts.get(`f${FAN_OUT_MAX}`)?.chatId).toBe(FAN_OUT_MAX);
  });
});
