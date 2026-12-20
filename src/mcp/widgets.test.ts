import { describe, expect, it } from "vitest";
import type { LatestChat } from "../shared/latest-chat.js";
import type { CtlReply } from "./session.js";
import { widgetCreateTool, widgetsTool, widgetUpdateTool } from "./widgets.js";

const WIDGET = {
  id: 3,
  chatId: 5,
  messageId: 9,
  layoutPath: "/w/board.html",
  type: "board",
  interactive: true,
  stopped: false,
  inert: false,
  sentAt: 0,
  createdBy: "s",
  owner: "s",
  createdAt: 0,
  updatedAt: 0,
  publicBytes: 2,
  chatBytes: 0,
};

function context(latest: LatestChat | undefined, answer: CtlReply, meter?: string) {
  const calls: { args: string[]; bot?: string; stdin?: string }[] = [];
  return {
    calls,
    context: {
      ctl: async (args: string[], options: { bot?: string; stdin?: string } = {}) => {
        calls.push({ args, ...options });
        return args[0] === "bots" ? { ok: true, default: "home" } : answer;
      },
      latest: async () => latest,
      ...(meter !== undefined && { meter }),
    },
  };
}

describe("widget_create", () => {
  it("sends to the latest chat and topic, with the meter", async () => {
    const h = context(
      { bot: "b", chatId: 5, threadId: 7 },
      { ok: true, widget: { summary: "sent widget 3", widget: WIDGET } },
      '{"m":1}',
    );
    const result = await widgetCreateTool(h.context).call({
      layout_path: "/w/board.html",
      reply_to: false,
      silent: true,
    });
    expect(result.text).toBe(
      "sent widget 3. widget 3 (type board): message #9 in chat 5, layout /w/board.html, " +
        "data 2+0 bytes, live, requests come by themselves, owned by s",
    );
    expect(h.calls).toEqual([
      {
        args: ["widget", "--chat=5", "--reply-to-message=none", '--meter={"m":1}'],
        bot: "b",
        stdin: JSON.stringify({
          kind: "create",
          layoutPath: "/w/board.html",
          threadId: 7,
          silent: true,
        }),
      },
    ]);
  });

  it("refuses a relative layout path", async () => {
    const h = context(undefined, { ok: true });
    expect((await widgetCreateTool(h.context).call({ layout_path: "x.html" })).isError).toBe(true);
  });
});

describe("widget_update and widgets", () => {
  it("updates, and lists the bot's widgets", async () => {
    const h = context(undefined, { ok: true, widget: { summary: "updated", widgets: [WIDGET] } });
    expect((await widgetUpdateTool(h.context).call({ widget_id: 3, public_data: "{}" })).text).toBe(
      "updated",
    );
    expect(h.calls.at(-1)?.stdin).toBe(
      JSON.stringify({ kind: "update", widgetId: 3, publicData: "{}" }),
    );
    const listed = await widgetsTool(h.context).call({});
    expect(listed.text).toMatch(/^Widgets of @home:\n- widget 3 \(type board\)/);
    expect((await widgetsTool(h.context).call({ action: "stop" })).text).toBe(
      "stop needs widget_id",
    );
  });
});
