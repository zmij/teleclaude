import { describe, expect, it } from "vitest";
import { checkUnknownKeys, closest, collectUnknownKeys } from "./unknown-keys.js";

const fail = (message: string) => new Error(message);

describe("unknown keys", () => {
  it("throws outside a collection, with a likely key", () => {
    expect(() => checkUnknownKeys({ modle: "x" }, ["model", "route"], "w", fail)).toThrow(
      'w: unknown key "modle" (did you mean "model"?) (expected: model, route)',
    );
    expect(() => checkUnknownKeys({ colour: 1 }, ["model"], "w", fail)).toThrow(
      'w: unknown key "colour" (expected: model)',
    );
  });

  it("removes and notes unknown keys inside a collection, never their values", () => {
    const map: Record<string, unknown> = { model: "a", modle: "secret", colour: "red" };
    const { value, warnings } = collectUnknownKeys(() => {
      checkUnknownKeys(map, ["model"], "w", fail);
      return "parsed";
    });
    expect(value).toBe("parsed");
    expect(map).toEqual({ model: "a" });
    expect(warnings).toEqual([
      'w: ignored unknown key "modle" (did you mean "model"?)',
      'w: ignored unknown key "colour" (written for a newer teleclaude?)',
    ]);
    expect(warnings.join()).not.toContain("secret");
  });

  it("is strict again after a collection, even one that threw", () => {
    expect(() =>
      collectUnknownKeys(() => {
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(() => checkUnknownKeys({ x: 1 }, [], "w", fail)).toThrow(/unknown key "x"/);
  });

  it("suggests only close keys", () => {
    expect(closest("retnetion", ["retention", "route"])).toBe("retention");
    expect(closest("pin", ["pins", "keep"])).toBe("pins");
    expect(closest("github", ["telemetry", "tags"])).toBeUndefined();
  });
});
