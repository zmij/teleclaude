import { describe, expect, it } from "vitest";
import type { LatestChat } from "../shared/latest-chat.js";
import { allWatchTool, claimTool, inlineTool } from "./groups.js";
import type { CtlReply } from "./session.js";

function context(latest: LatestChat | undefined, answer: CtlReply) {
  const calls: { args: string[]; bot?: string; stdin?: string }[] = [];
  return {
    calls,
    context: {
      ctl: async (args: string[], options: { bot?: string; stdin?: string } = {}) => {
        calls.push({ args, ...options });
        return args[0] === "bots" ? { ok: true, default: "home" } : answer;
      },
      latest: async () => latest,
    },
  };
}

describe("inline", () => {
  it("turns inline mode on and lists the handlers", async () => {
    const h = context(
      { bot: "b", chatId: 1 },
      {
        ok: true,
        inline: {
          username: "b",
          on: true,
          placeholder: "find",
          configured: {
            handlers: [{ keyword: "w", type: "wiki", access: "all" }],
            counts: { answered: { w: 2 }, chosen: {}, people: 1, strangers: 0 },
            cacheSeconds: 30,
            menu: false,
            groupUsers: true,
          },
        },
      },
    );
    const result = await inlineTool(h.context).call({ action: "on", placeholder: "find" });
    expect(result.text).toBe(
      [
        '@b: inline mode on (placeholder: "find").',
        "Handlers (cache 30s, menu off, group-only people in, default none):",
        "- w: wiki, access all; 2 answered, 0 chosen",
        "Since start-up: 1 people with access queried; 0 queries from people without inline access got empty answers.",
      ].join("\n"),
    );
    expect(h.calls.at(-1)).toEqual({
      args: ["inline", "--action=on", "--placeholder=find"],
      bot: "b",
    });
  });

  it("names the handler the empty query runs", async () => {
    const h = context(
      { bot: "b", chatId: 1 },
      {
        ok: true,
        inline: {
          username: "b",
          on: true,
          configured: {
            handlers: [{ keyword: "w", type: "wiki", access: "all" }],
            counts: { answered: {}, chosen: {}, people: 0, strangers: 0 },
            cacheSeconds: 30,
            menu: "w",
            groupUsers: false,
          },
        },
      },
    );
    const result = await inlineTool(h.context).call({ action: "status" });
    expect(result.text?.split("\n")[1]).toBe(
      "Handlers (cache 30s, the empty query runs w, group-only people out, default none):",
    );
  });

  it("says plainly that inline mode is off while handlers are configured", async () => {
    const h = context(
      { bot: "b", chatId: 1 },
      {
        ok: true,
        inline: {
          username: "b",
          on: false,
          configured: {
            handlers: [{ keyword: "w", type: "wiki", access: "all" }],
            counts: { answered: {}, chosen: {}, people: 0, strangers: 0 },
            cacheSeconds: 30,
            menu: false,
            groupUsers: true,
          },
        },
      },
    );
    const result = await inlineTool(h.context).call({ action: "status" });
    expect(result.text?.split("\n").slice(0, 2)).toEqual([
      "@b: inline mode off.",
      "1 inline handler configured; the inline tool (action on) or /inline on turns it on.",
    ]);
  });
});

describe("all_watch", () => {
  it("lists the watched groups", async () => {
    const h = context(undefined, {
      ok: true,
      allWatch: {
        watched: [{ chatId: -1, title: "Team", source: "tool", unreadable: true }],
        off: [{ chatId: -2, source: "config" }],
      },
    });
    const result = await allWatchTool(h.context).call({ action: "list" });
    expect(result.text?.split("\n").slice(0, 4)).toEqual([
      "home: the owner's @all fans out in:",
      "- Team (-1, all_watch, the bot can't read its messages)",
      "Configured, turned off:",
      "- (-2, config)",
    ]);
    expect(h.calls.at(-1)).toEqual({ args: ["all-watch", "--action=list"], bot: "home" });
  });

  it("needs the group to change", async () => {
    const h = context(undefined, { ok: true });
    expect(await allWatchTool(h.context).call({ action: "add" })).toEqual({
      text: "add needs chat_id, the group's chat id",
      isError: true,
    });
  });
});

describe("claim", () => {
  it("claims a fan-out", async () => {
    const h = context(undefined, {
      ok: true,
      claim: { status: "claimed", role: "dev", answered: false },
    });
    const result = await claimTool(h.context).call({ id: "fo-0123456789ab", bot: "b" });
    expect(result.text).toBe("fo-0123456789ab: claimed; you answer it for the dev role.");
    expect(h.calls.at(-1)).toEqual({ args: ["claim", "--target=fo-0123456789ab"], bot: "b" });
  });

  it("says who holds it, and refuses a bad id", async () => {
    const h = context(undefined, {
      ok: true,
      claim: { status: "taken", by: "qa-1", answered: true, role: "dev" },
    });
    const result = await claimTool(h.context).call({ id: "mc-0123456789ab" });
    expect(result.text).toBe(
      "mc-0123456789ab: claimed by qa-1, who has answered; stay silent on it.",
    );
    expect((await claimTool(h.context).call({ id: "x" })).isError).toBe(true);
  });
});
