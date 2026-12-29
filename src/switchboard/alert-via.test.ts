import { describe, expect, it } from "vitest";
import type { BotConfig } from "../shared/config.js";
import { type AlertConnection, alertVia } from "./alert-via.js";

const bot = (name: string, extra: Partial<BotConfig> = {}): BotConfig =>
  ({
    name,
    fileKey: name,
    alerts: { kinds: {}, cooldownMs: 1_800_000 },
    ...extra,
  }) as unknown as BotConfig;

describe("alertVia", () => {
  it("is nothing without alerts.via", () => {
    expect(alertVia(bot("a"), new Map())).toBeUndefined();
  });

  it("names the problem with a bot that is unknown, itself, or another user's", () => {
    const self = bot("a", { alerts: { kinds: {}, cooldownMs: 1, via: "b" } } as never);
    expect(alertVia(self, new Map())).toEqual({ problem: expect.stringMatching(/not another/) });
    const selfVia = bot("a", { alerts: { kinds: {}, cooldownMs: 1, via: "a" } } as never);
    expect(alertVia(selfVia, new Map([["a", selfVia]]))).toEqual({
      problem: expect.stringMatching(/not another/),
    });
    const remote = bot("b", { remote: { socket: "/x" } } as never);
    expect(alertVia(self, new Map([["b", remote]]))).toEqual({
      problem: expect.stringMatching(/another user's or host's/),
    });
  });

  it("asks the other bot's switchboard over its socket, and closes the connection", async () => {
    const self = bot("a", { alerts: { kinds: {}, cooldownMs: 1, via: "b" } } as never);
    const asked: { socket: string; body: unknown }[] = [];
    let closed = 0;
    const via = alertVia(self, new Map([["b", bot("b")]]), async (socket) => {
      const connection: AlertConnection = {
        request: async (body) => {
          asked.push({ socket, body });
          return {};
        },
        close: () => {
          closed++;
        },
      };
      return connection;
    });
    if (via === undefined || !("send" in via)) {
      throw new Error("expected a sender");
    }
    await via.send({ bot: "a", until: 5, detail: "sendMessage in your chat" });
    expect(asked).toEqual([
      {
        socket: expect.stringMatching(/b\.sock$/),
        body: {
          type: "bot-alert",
          sessionId: "switchboard",
          bot: "a",
          until: 5,
          detail: "sendMessage in your chat",
        },
      },
    ]);
    expect(closed).toBe(1);
  });
});
