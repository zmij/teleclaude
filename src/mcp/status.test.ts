import { describe, expect, it } from "vitest";
import type { StatusResult } from "../shared/protocol.js";
import type { CtlReply } from "./session.js";
import { formatStatus, statusTool } from "./status.js";

const NOW = 1_000_000_000;

describe("formatStatus", () => {
  it("says a switchboard is down, with the config's warnings", () => {
    expect(
      formatStatus({ bot: "b", running: false, configWarnings: ["x ignored"] }, undefined),
    ).toBe("Telegram bot b: switchboard not running.\nConfig: x ignored.");
  });

  it("describes a running switchboard and this session's attachment", () => {
    const status = {
      polling: true,
      version: "0.2.0",
      startedAt: NOW - 120_000,
      attached: true,
      attachedIdentity: { id: "i", name: "tlc" },
      transcription: "ready",
      permissionRelay: true,
    } as unknown as StatusResult;
    const text = formatStatus(
      { bot: "b", running: true, status },
      {
        status: "degraded",
        checks: [{ name: "telegram", status: "warn", detail: "slow" }],
      } as never,
      NOW,
    );
    expect(text).toContain(
      "Telegram bot b: switchboard running, polling on. teleclaude 0.2.0, up 2m.",
    );
    expect(text).toContain("Health: degraded.\n  ! telegram: slow");
    expect(text).toContain("This session is connected as tlc.");
    expect(text).toContain("Voice transcription: ready.");
    expect(text).toContain("Permission relay: on for this bot");
  });

  it("says when updates come by webhook, with Telegram's view of it", () => {
    const status = {
      polling: true,
      attached: false,
      updates: "webhook",
      webhook: {
        subscribed: true,
        pending: 2,
        lastError: { at: NOW - 60_000, message: "Connection refused" },
      },
    } as StatusResult;
    const text = formatStatus({ bot: "b", running: true, status }, undefined, NOW);
    expect(text).toContain("Telegram bot b: switchboard running, updates by webhook on.");
    expect(text).toContain(
      "Webhook: subscribed, 2 update(s) waiting at Telegram; the last failed delivery 60s ago: Connection refused.",
    );
    const elsewhere = formatStatus(
      {
        bot: "b",
        running: true,
        status: { ...status, webhook: { subscribed: false, pending: 0 } },
      },
      undefined,
      NOW,
    );
    expect(elsewhere).toContain("Webhook: Telegram delivers the bot's updates elsewhere");
  });

  it("says when the bot is a tenant, with its router's root", () => {
    const tenant = {
      polling: true,
      attached: true,
      apiRoot: "https://router.example.test",
      tenant: true,
    } as unknown as StatusResult;
    expect(formatStatus({ bot: "b", running: true, status: tenant }, undefined, NOW)).toContain(
      "This bot is a tenant: its Bot API calls go to its router at https://router.example.test",
    );
    const own = { polling: true, attached: true, apiRoot: "https://botapi.example.test" };
    expect(
      formatStatus(
        { bot: "b", running: true, status: own as unknown as StatusResult },
        undefined,
        NOW,
      ),
    ).toContain("Bot API calls go to https://botapi.example.test (telegram.api-root)");
  });

  it("names the connected session when it is another", () => {
    const status = { polling: false, attached: false, attachedLabel: "other" } as StatusResult;
    const text = formatStatus({ bot: "b", running: true, status }, undefined, NOW);
    expect(text).toContain("polling stopped");
    expect(text).toContain("Connected session: other.");
    // Connecting is the interactive plugin's to say: a headless session's runner attaches it.
    expect(text).not.toContain("/teleclaude");
  });
});

describe("status", () => {
  it("asks the default bot's switchboard, and its health when it runs", async () => {
    const calls: { args: string[]; bot?: string }[] = [];
    const answers: Record<string, CtlReply> = {
      bots: { ok: true, default: "home" },
      status: { ok: true, bot: "home", running: true, status: { polling: true, attached: false } },
      health: { ok: true, health: { status: "ok", checks: [] } },
    };
    const tool = statusTool({
      ctl: async (args, options = {}) => {
        calls.push({ args, ...(options.bot !== undefined && { bot: options.bot }) });
        return answers[args[0] ?? ""] ?? { ok: false };
      },
      latest: async () => undefined,
    });
    const result = await tool.call({});
    expect(result.text).toContain("Telegram bot home: switchboard running, polling on.");
    expect(calls).toEqual([
      { args: ["bots"] },
      { args: ["status"], bot: "home" },
      { args: ["health"], bot: "home" },
    ]);
    answers.status = { ok: false, message: "no such bot" };
    expect(await tool.call({ bot: "x" })).toEqual({
      text: "teleclaude: no such bot",
      isError: true,
    });
  });
});
