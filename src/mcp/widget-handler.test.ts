import { describe, expect, it } from "vitest";
import type { CtlReply } from "./session.js";
import { resolveWidgetHandler, widgetHandlerTool } from "./widget-handler.js";

const CONFIG = {
  default: { route: "agent" as const, triage: { model: "haiku", instructions: "be brief" } },
  types: { board: { route: "delegate" as const, delegate: { instructions: "the board" } } },
};

function context(setting: unknown) {
  const calls: { args: string[]; bot?: string; stdin?: string }[] = [];
  return {
    calls,
    context: {
      ctl: async (args: string[], options: { bot?: string; stdin?: string } = {}) => {
        calls.push({ args, ...options });
        const reply: CtlReply =
          args[0] === "widget-settings"
            ? { ok: true, widgets: CONFIG }
            : args[0] === "session-setting"
              ? { ok: true, setting }
              : { ok: true };
        return reply;
      },
      latest: async () => ({ bot: "b", chatId: 1 }),
    },
  };
}

describe("resolveWidgetHandler", () => {
  it("takes the session's choice, then the config's, with the helper from the config", () => {
    expect(resolveWidgetHandler(CONFIG, {}, "board").settings).toEqual({
      route: "delegate",
      instructions: "the board",
    });
    expect(resolveWidgetHandler(CONFIG, {}, "other", "triage").settings).toEqual({
      route: "triage",
      model: "haiku",
      instructions: "be brief",
    });
    expect(resolveWidgetHandler(CONFIG, { board: { route: "agent" } }, "board").settings).toEqual({
      route: "agent",
    });
  });
});

describe("widget_handler", () => {
  it("records the choice with the switchboard and reports it", async () => {
    const h = context({ "*": { route: "agent" } });
    const result = await widgetHandlerTool(h.context).call({ route: "triage", type: "chart" });
    expect(result.text).toBe(
      "Requests of widgets of type chart via b go to a small model (haiku); unclear ones come to you.",
    );
    expect(h.calls.find((c) => c.args.includes("--set"))).toEqual({
      args: ["session-setting", "--key=widgetHandlers", "--set"],
      bot: "b",
      stdin: JSON.stringify({
        "*": { route: "agent" },
        chart: { route: "triage", model: "haiku", instructions: "be brief" },
      }),
    });
    expect(h.calls.at(-1)).toEqual({
      args: ["widget"],
      bot: "b",
      stdin: JSON.stringify({ kind: "handler", type: "chart", route: "triage", model: "haiku" }),
    });
  });

  it("drops the choice with config, and the setting with the last one", async () => {
    const h = context({ board: { route: "agent" } });
    const result = await widgetHandlerTool(h.context).call({ route: "config", type: "board" });
    expect(result.text).toBe(
      "Requests of widgets of type board via b follow the bot's config again (delegate).",
    );
    expect(h.calls.find((c) => c.args.includes("--set"))?.stdin).toBe("null");
  });

  it("refuses a helper without instructions", async () => {
    const h = context(null);
    const result = await widgetHandlerTool(h.context).call({ route: "delegate", type: "x" });
    expect(result.isError).toBe(true);
    expect(h.calls.some((c) => c.args.includes("--set"))).toBe(false);
  });
});
