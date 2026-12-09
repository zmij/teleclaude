import { describe, expect, it } from "vitest";
import {
  checkData,
  checkLayout,
  isWidgetType,
  parseWidgetAction,
  parseWidgetsConfig,
  WIDGET_LIMITS,
  WidgetError,
  widgetHandlerFor,
  widgetTypeOf,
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
      parseWidgetAction({
        kind: "create",
        layoutPath: "/w.html",
        width: 300,
        type: "clock",
        interactive: false,
      }),
    ).toEqual({
      kind: "create",
      layoutPath: "/w.html",
      width: 300,
      type: "clock",
      interactive: false,
    });
    expect(parseWidgetAction({ kind: "stop", widgetId: 3 })).toEqual({ kind: "stop", widgetId: 3 });
    expect(parseWidgetAction({ kind: "resume", widgetId: 3 })).toEqual({
      kind: "resume",
      widgetId: 3,
    });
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
    expect(() => parseWidgetAction({ kind: "subscribe", widgetId: 1 })).toThrow(/kind must be/);
    expect(() => parseWidgetAction({ kind: "create", layoutPath: "/w", type: "a b" })).toThrow(
      /type must be/,
    );
    expect(() =>
      parseWidgetAction({ kind: "create", layoutPath: "/w", interactive: "no" }),
    ).toThrow(/interactive must be/);
  });

  it("reads silent, who answered, and handler reports", () => {
    expect(parseWidgetAction({ kind: "create", layoutPath: "/w", silent: true })).toEqual({
      kind: "create",
      layoutPath: "/w",
      silent: true,
    });
    expect(() => parseWidgetAction({ kind: "create", layoutPath: "/w", silent: 1 })).toThrow(
      /silent must be/,
    );
    expect(parseWidgetAction({ kind: "answer", queryId: "q", by: "agent" })).toEqual({
      kind: "answer",
      queryId: "q",
      by: "agent",
    });
    expect(() => parseWidgetAction({ kind: "answer", queryId: "q", by: "robot" })).toThrow(
      /by must be one of/,
    );
    expect(
      parseWidgetAction({ kind: "handler", type: "*", handler: "triage", model: "haiku" }),
    ).toEqual({ kind: "handler", type: "*", handler: "triage", model: "haiku" });
    expect(parseWidgetAction({ kind: "handler", type: "dashboard", handler: "config" })).toEqual({
      kind: "handler",
      type: "dashboard",
      handler: "config",
    });
    expect(() => parseWidgetAction({ kind: "handler", type: "a b", handler: "session" })).toThrow(
      /type must be/,
    );
    expect(() => parseWidgetAction({ kind: "handler", type: "x", handler: "off" })).toThrow(
      /handler must be/,
    );
  });
});

describe("parseWidgetsConfig", () => {
  it("reads the handler defaults and refuses unknown keys or modes", () => {
    expect(
      parseWidgetsConfig({ handler: "triage", model: "haiku", instructions: " Be brief. " }, "w"),
    ).toEqual({
      default: { handler: "triage", model: "haiku", instructions: "Be brief." },
      types: {},
    });
    expect(parseWidgetsConfig({}, "w")).toEqual({ default: { handler: "session" }, types: {} });
    expect(parseWidgetsConfig({ handler: "off" }, "w").default.handler).toBe("session");
    expect(() => parseWidgetsConfig({ handler: "robot" }, "w")).toThrow(/handler must be one of/);
    expect(() => parseWidgetsConfig({ colour: "red" }, "w")).toThrow(/unknown key/);
  });

  it("reads per-type handlers over a default, the older keys as a fallback", () => {
    const config = parseWidgetsConfig(
      {
        handler: "triage",
        model: "haiku",
        instructions: "Old default.",
        default: { handler: "agent", instructions: "New default." },
        types: {
          clock: { handler: "triage", instructions: "Answer with the time." },
          board: { handler: "session" },
        },
      },
      "w",
    );
    expect(config.default).toEqual({
      handler: "agent",
      model: "haiku",
      instructions: "New default.",
    });
    expect(widgetHandlerFor(config, "clock")).toEqual({
      handler: "triage",
      model: "haiku",
      instructions: "Answer with the time.",
    });
    expect(widgetHandlerFor(config, "board").handler).toBe("session");
    expect(widgetHandlerFor(config, "other")).toEqual(config.default);
    expect(() => parseWidgetsConfig({ types: { "a b": { handler: "agent" } } }, "w")).toThrow(
      /widget type/,
    );
    expect(() => parseWidgetsConfig({ types: { a: { model: "haiku" } } }, "w")).toThrow(
      /handler is required/,
    );
    expect(() => parseWidgetsConfig({ default: { colour: 1 } }, "w")).toThrow(/unknown key/);
  });

  it("derives a widget's type from its layout file", () => {
    expect(widgetTypeOf("/tmp/dashboard.html")).toBe("dashboard");
    expect(widgetTypeOf("/tmp/My Board.v2.html")).toBe("My-Board.v2");
    expect(widgetTypeOf("/tmp/.html")).toBe("widget");
    expect(isWidgetType(widgetTypeOf("/x/__é__.htm"))).toBe(true);
  });
});
