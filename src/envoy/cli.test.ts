import { describe, expect, it } from "vitest";
import type { EnvoyReply, EnvoyRequest, LoginStep } from "../shared/envoy.js";
import { askPrompt, type CliDeps, login, status } from "./cli.js";
import { applyKeys } from "./terminal.js";

function deps(answer: (request: EnvoyRequest) => EnvoyReply, version = "1.0.0") {
  const sent: EnvoyRequest[] = [];
  const out: string[] = [];
  const err: string[] = [];
  const shown: string[] = [];
  const asked: string[] = [];
  const cli: CliDeps = {
    send: async (request) => {
      sent.push(request);
      return answer(request);
    },
    running: async () => true,
    version,
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    readSecret: async (prompt) => {
      asked.push(prompt);
      return "12345";
    },
    showQr: async (url) => {
      shown.push(url);
    },
    sleep: async () => {},
  };
  return { cli, sent, out, err, shown, asked };
}

describe("teleclaude envoy login", () => {
  it("shows the QR codes, answers the questions, and ends when logged in", async () => {
    const steps: LoginStep[] = [
      { kind: "qr", url: "tg://login?token=a", expires: 1 },
      { kind: "ask", ask: "password", hint: "pet" },
      { kind: "done", userId: 42 },
    ];
    const { cli, sent, out, shown, asked } = deps((request) => {
      switch (request.type) {
        case "version":
          return { id: request.id, ok: true, type: "version", version: "1.0.0" };
        case "login-start":
        case "login-next":
          return {
            id: request.id,
            ok: true,
            type: "login-step",
            login: request.login,
            step: steps.shift() as LoginStep,
          };
        case "login-answer":
          return { id: request.id, ok: true, type: "login-answered", login: request.login };
        default:
          return { id: request.id, ok: false, error: "unexpected" };
      }
    });
    expect(await login("personal", "qr", cli)).toBe(0);
    expect(shown).toEqual(["tg://login?token=a"]);
    expect(asked).toEqual(["The account's 2FA password (hint: pet): "]);
    expect(sent.map((request) => request.type)).toEqual([
      "version",
      "login-start",
      "login-next",
      "login-answer",
      "login-next",
    ]);
    expect(sent[1]).toMatchObject({ account: "personal", method: "qr" });
    expect(out.at(-1)).toContain("Telegram user 42");
  });

  it("restarts an envoy of another version first", async () => {
    let version = "0.9.0";
    const { cli, sent, err } = deps((request) => {
      if (request.type === "version") {
        return { id: request.id, ok: true, type: "version", version };
      }
      if (request.type === "stop") {
        version = "1.0.0";
        return { id: request.id, ok: true, type: "stop" };
      }
      return { id: request.id, ok: false, error: "no account personal" };
    });
    cli.running = async () => false;
    expect(await login("personal", "phone", cli)).toBe(1);
    expect(sent.map((request) => request.type)).toEqual([
      "version",
      "stop",
      "version",
      "login-start",
    ]);
    expect(err[0]).toContain("restarting it");
    expect(err.at(-1)).toContain("no account personal");
  });
});

describe("teleclaude envoy status", () => {
  it("tells the accounts, their states and links", async () => {
    const { cli, out } = deps((request) => ({
      id: request.id,
      ok: true,
      type: "status",
      version: "1.0.0",
      library: "run teleclaude envoy install",
      accounts: [
        {
          name: "personal",
          apiId: 7,
          bots: ["a", "b"],
          state: "logged-in",
          userId: 42,
          links: [{ bot: "a", state: "refused", reason: "envoy-refused: not the owner" }],
        },
      ],
      warnings: [],
    }));
    expect(await status(cli)).toBe(0);
    expect(out).toEqual([
      "the envoy 1.0.0 runs",
      "its library: run teleclaude envoy install",
      "account personal (api_id 7): logged-in, Telegram user 42",
      "  bot a: refused (envoy-refused: not the owner)",
      "  bot b: not linked (the account isn't logged in)",
    ]);
  });

  it("says when no envoy runs, never starting one", async () => {
    const { cli, out } = deps(() => {
      throw new Error("connect ENOENT");
    });
    cli.send = async (_request, start) => {
      expect(start).toBe(false);
      throw new Error("connect ENOENT");
    };
    expect(await status(cli)).toBe(1);
    expect(out[0]).toContain("isn't running");
  });
});

describe("the terminal", () => {
  it("reads typed keys, with backspace, Enter and Ctrl-C", () => {
    expect(applyKeys("", "12a\u007f3")).toEqual({ typed: "123" });
    expect(applyKeys("123", "4\r")).toEqual({ typed: "1234", done: true });
    expect(applyKeys("12", "\u0003")).toEqual({ typed: "12", interrupted: true });
  });

  it("asks each question in words", () => {
    expect(askPrompt("code", "app", true)).toBe(
      "That was not right. The login code Telegram sent (by app): ",
    );
    expect(askPrompt("api-hash")).toContain("my.telegram.org");
  });
});
