import { describe, expect, it } from "vitest";
import type { LatestChat } from "../shared/latest-chat.js";
import {
  appAnswerTool,
  appPushTool,
  commandAnswerTool,
  welcomePostTool,
  widgetAnswerTool,
} from "./requests.js";
import type { CtlReply } from "./session.js";

function context(latest: LatestChat | undefined, answer: CtlReply, by?: "delegate" | "agent") {
  const calls: { args: string[]; bot?: string; stdin?: string }[] = [];
  return {
    calls,
    context: {
      ctl: async (args: string[], options: { bot?: string; stdin?: string } = {}) => {
        calls.push({ args, ...options });
        return args[0] === "bots" ? { ok: true, default: "home" } : answer;
      },
      latest: async () => latest,
      ...(by !== undefined && { by }),
    },
  };
}

describe("command_answer", () => {
  it("answers through the request's bot, as the helper agent that answers it", async () => {
    const h = context(
      undefined,
      { ok: true, commandAnswer: { summary: "answered /stats" } },
      "delegate",
    );
    const result = await commandAnswerTool(h.context).call({ request: "r1", text: "42", bot: "b" });
    expect(result.text).toBe("answered /stats");
    expect(h.calls).toEqual([
      {
        args: ["command-answer", "--by=delegate"],
        bot: "b",
        stdin: JSON.stringify({ request: "r1", text: "42" }),
      },
    ]);
  });

  it("needs the request and passes a failure on", async () => {
    const h = context({ bot: "c", chatId: 1 }, { ok: false, message: "no such request" });
    expect((await commandAnswerTool(h.context).call({})).isError).toBe(true);
    expect(await commandAnswerTool(h.context).call({ request: "r2" })).toEqual({
      text: "teleclaude: no such request",
      isError: true,
    });
    expect(h.calls.at(-1)?.bot).toBe("c");
    expect(h.calls.at(-1)?.args).toEqual(["command-answer", "--by=agent"]);
  });
});

describe("welcome_post", () => {
  it("posts the welcome with its photo", async () => {
    const h = context(undefined, { ok: true, welcome: { summary: "welcomed Ann" } });
    const result = await welcomePostTool(h.context).call({
      welcome_id: 3,
      text: "Hi Ann",
      photo: "cat.jpg",
      bot: "b",
    });
    expect(result.text).toBe("welcomed Ann");
    expect(h.calls).toEqual([
      {
        args: ["welcome-post", "--welcome=3", "--by=agent", "--photo=cat.jpg"],
        bot: "b",
        stdin: "Hi Ann",
      },
    ]);
    expect((await welcomePostTool(h.context).call({ welcome_id: 3 })).isError).toBe(true);
  });
});

describe("widget_answer, app_answer and app_push", () => {
  it("answer a widget as the helper that answers it", async () => {
    const h = context(undefined, { ok: true, widget: { summary: "answered" } }, "delegate");
    expect((await widgetAnswerTool(h.context).call({ query_id: "q", bot: "b" })).text).toBe(
      "answered",
    );
    expect(h.calls).toEqual([
      {
        args: ["widget"],
        bot: "b",
        stdin: JSON.stringify({ kind: "answer", queryId: "q", by: "delegate" }),
      },
    ]);
  });

  it("answer an app request as the session by default", async () => {
    const h = context({ bot: "b", chatId: 1 }, { ok: true, apps: { summary: "answered r" } });
    expect((await appAnswerTool(h.context).call({ request: "r", status: 200 })).text).toBe(
      "answered r",
    );
    expect(h.calls.at(-1)?.stdin).toBe(
      JSON.stringify({ kind: "answer", request: "r", status: 200, by: "agent" }),
    );
  });

  it("push an event: the whole outcome for the session, the summary for a helper", async () => {
    const outcome = { ok: true, apps: { summary: "pushed", notes: ["no pages open"] } };
    const own = context({ bot: "b", chatId: 1 }, outcome);
    expect(
      (await appPushTool(own.context).call({ app: "a", channel: "app", type: "t" })).text,
    ).toBe("pushed\nNote: no pages open");
    const helper = context(undefined, outcome, "delegate");
    expect(
      (await appPushTool(helper.context).call({ app: "a", channel: "app", type: "t", bot: "b" }))
        .text,
    ).toBe("pushed");
  });
});
