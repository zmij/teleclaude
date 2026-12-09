import { describe, expect, it } from "vitest";
import {
  checkData,
  checkLayout,
  parseWidgetAction,
  parseWidgetsConfig,
  WIDGET_LIMITS,
  WidgetError,
} from "./widgets.js";

describe("checkLayout", () => {
  it("accepts a small layout and reports its sizes", () => {
    const sizes = checkLayout("<p>hi</p>");
    expect(sizes.bytes).toBe(9);
    expect(sizes.compressed).toBeGreaterThan(0);
  });

  it("refuses empty, oversized, badly compressing and broken-UTF-8 layouts", () => {
    expect(() => checkLayout("")).toThrow(/empty/);
    expect(() => checkLayout("x".repeat(WIDGET_LIMITS.html + 1))).toThrow(/32768 bytes/);
    const noisy = Array.from({ length: 6000 }, (_, i) => ((i * 7919) % 9973).toString(36)).join("");
    expect(() => checkLayout(noisy)).toThrow(/compresses to/);
    expect(() => checkLayout("bad � byte")).toThrow(/UTF-8/);
  });
});

describe("checkData", () => {
  it("counts bytes, not characters", () => {
    expect(checkData("publicData", "я".repeat(512))).toHaveLength(512);
    expect(() => checkData("publicData", "я".repeat(513))).toThrow(/1026 bytes/);
    expect(() => checkData("chatData", 5)).toThrow(/must be a string/);
  });
});

describe("parseWidgetAction", () => {
  it("validates every kind", () => {
    expect(
      parseWidgetAction({ kind: "create", layoutPath: "/w.html", width: 300, subscribe: false }),
    ).toEqual({ kind: "create", layoutPath: "/w.html", width: 300, subscribe: false });
    expect(parseWidgetAction({ kind: "update", widgetId: 2, chatData: "" })).toEqual({
      kind: "update",
      widgetId: 2,
      chatData: "",
    });
    expect(parseWidgetAction({ kind: "answer", queryId: "q", data: "{}" })).toEqual({
      kind: "answer",
      queryId: "q",
      data: "{}",
    });
    expect(parseWidgetAction({ kind: "list" })).toEqual({ kind: "list" });
    expect(parseWidgetAction({ kind: "resend", widgetId: 1 })).toEqual({
      kind: "resend",
      widgetId: 1,
    });
  });

  it("refuses what Telegram would", () => {
    expect(() => parseWidgetAction({ kind: "create", layoutPath: "w.html" })).toThrow(/absolute/);
    expect(() => parseWidgetAction({ kind: "create", layoutPath: "/w", width: 100 })).toThrow(
      /width must be 200/,
    );
    expect(() => parseWidgetAction({ kind: "create", layoutPath: "/w", height: 700 })).toThrow(
      /height must be 50-600/,
    );
    expect(() => parseWidgetAction({ kind: "update", widgetId: 1 })).toThrow(/needs publicData/);
    expect(() => parseWidgetAction({ kind: "remove" })).toThrow(/widgetId is required/);
    expect(() =>
      parseWidgetAction({ kind: "answer", queryId: "q", data: "z".repeat(1025) }),
    ).toThrow(WidgetError);
    expect(() => parseWidgetAction({ kind: "fly" })).toThrow(/kind must be/);
  });
});

describe("parseWidgetsConfig", () => {
  it("reads the handler defaults and refuses unknown keys or modes", () => {
    expect(
      parseWidgetsConfig({ handler: "triage", model: "haiku", instructions: " Be brief. " }, "w"),
    ).toEqual({
      handler: "triage",
      model: "haiku",
      instructions: "Be brief.",
    });
    expect(parseWidgetsConfig({}, "w")).toEqual({ handler: "off" });
    expect(() => parseWidgetsConfig({ handler: "robot" }, "w")).toThrow(/handler must be one of/);
    expect(() => parseWidgetsConfig({ colour: "red" }, "w")).toThrow(/unknown key/);
  });
});
