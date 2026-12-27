import { describe, expect, it } from "vitest";
import type { ExtensionAnswer } from "../shared/protocol.js";
import { parseArgs } from "./args.js";
import {
  APP_CREATE_TOOL,
  APP_USE_TOOL,
  type GithubAppArgs,
  githubApp,
  TOKEN_LINK_TOOL,
} from "./github-app.js";

function io(answers: ExtensionAnswer[]) {
  const out: string[] = [];
  const err: string[] = [];
  const asked: { tool: string; input: Record<string, unknown> }[] = [];
  return {
    out,
    err,
    asked,
    deps: {
      env: { CLAUDE_CODE_SESSION_ID: "s-1" },
      out: (line: string) => out.push(line),
      err: (line: string) => err.push(line),
      ask: async (
        _bot: string | undefined,
        _session: string,
        tool: string,
        input: Record<string, unknown>,
      ) => {
        asked.push({ tool, input });
        const next = answers.shift();
        if (next === undefined) {
          throw new Error("no answer queued");
        }
        return next;
      },
      sleep: async () => undefined,
    },
  };
}

describe("teleclaude github-app", () => {
  it("parses create and status", () => {
    expect(
      parseArgs([
        "github-app",
        "create",
        "--name=slave",
        "--preset",
        "sessions,sign-in",
        "--org=acme",
        "--mode=local",
        "--sign-in-apps=board",
        "--bot=tcldbot",
      ]),
    ).toEqual({
      kind: "github-app",
      githubApp: {
        action: "create",
        name: "slave",
        presets: ["sessions", "sign-in"],
        org: "acme",
        mode: "local",
        signInApps: ["board"],
        bot: "tcldbot",
      },
    });
    expect(parseArgs(["github-app", "status", "--flow=f1"])).toEqual({
      kind: "github-app",
      githubApp: { action: "status", flow: "f1" },
    });
    expect(parseArgs(["github-app", "create"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["github-app", "remove"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["github-app", "create", "--name=x", "--key=y"])).toMatchObject({
      kind: "error",
    });
  });

  it("starts the flow and follows it until it ends", async () => {
    const run = io([
      { text: "Open the link", data: { flow: "f1", mode: "exposed" } },
      { text: "waiting", data: { status: "waiting" } },
      { text: "created the GitHub App slave", data: { status: "created" } },
    ]);
    const args: GithubAppArgs = { action: "create", name: "slave", presets: ["sessions"] };
    expect(await githubApp(args, run.deps)).toBe(0);
    expect(run.asked[0]).toEqual({
      tool: APP_CREATE_TOOL,
      input: { name: "slave", presets: ["sessions"] },
    });
    expect(run.asked.slice(1).map((a) => a.input)).toEqual([{ flow: "f1" }, { flow: "f1" }]);
    expect(run.out).toEqual(["Open the link", "created the GitHub App slave"]);
  });

  it("passes For and the repositories to the tool", async () => {
    expect(
      parseArgs([
        "github-app",
        "create",
        "--name=team",
        "--for=playground/Alice",
        "--repos=o/r,o/s",
      ]),
    ).toEqual({
      kind: "github-app",
      githubApp: {
        action: "create",
        name: "team",
        for: "playground/Alice",
        repos: ["o/r", "o/s"],
      },
    });
    const run = io([{ text: "taken", error: true }]);
    await githubApp(
      { action: "create", name: "team", for: "playground/Alice", repos: ["o/r"] },
      run.deps,
    );
    expect(run.asked[0]?.input).toEqual({
      name: "team",
      for: "playground/Alice",
      repos: ["o/r"],
    });
  });

  it("fails on a refusal, and when the flow fails", async () => {
    const refused = io([
      {
        text: "github_app_create acts for the owner: only for the owner's own sessions",
        error: true,
      },
    ]);
    expect(await githubApp({ action: "create", name: "x" }, refused.deps)).toBe(1);
    expect(refused.err).toEqual([
      "teleclaude github-app: github_app_create acts for the owner: only for the owner's own sessions",
    ]);
    const failed = io([{ text: "failed: GitHub answered 500", data: { status: "failed" } }]);
    expect(await githubApp({ action: "status", flow: "f1" }, failed.deps)).toBe(1);
    expect(failed.out).toEqual(["failed: GitHub answered 500"]);
  });

  it("token: asks for the bot's token link, printing only where it went", async () => {
    expect(parseArgs(["github-app", "token", "--bot=alpha"])).toEqual({
      kind: "github-app",
      githubApp: { action: "token", bot: "alpha" },
    });
    expect(parseArgs(["github-app", "token", "--name=x"])).toMatchObject({ kind: "error" });
    const run = io([{ text: "Sent the owner a secret link for GitHub token" }]);
    expect(await githubApp({ action: "token" }, run.deps)).toBe(0);
    expect(run.asked).toEqual([{ tool: TOKEN_LINK_TOOL, input: {} }]);
    expect(run.out).toEqual(["Sent the owner a secret link for GitHub token"]);
    const refused = io([{ text: "only the owner's own sessions", error: true }]);
    expect(await githubApp({ action: "token" }, refused.deps)).toBe(1);
  });

  it("use: asks the owner to confirm an existing App, printing what was asked", async () => {
    expect(
      parseArgs(["github-app", "use", "https://github.com/apps/my-app", "--bot=alpha"]),
    ).toEqual({
      kind: "github-app",
      githubApp: { action: "use", app: "https://github.com/apps/my-app", bot: "alpha" },
    });
    expect(parseArgs(["github-app", "use"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["github-app", "use", "a", "b"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["github-app", "use", "a", "--name=x"])).toMatchObject({ kind: "error" });
    const run = io([{ text: "Asked the owner in Telegram to confirm My App" }]);
    expect(await githubApp({ action: "use", app: "42" }, run.deps)).toBe(0);
    expect(run.asked).toEqual([{ tool: APP_USE_TOOL, input: { app: "42" } }]);
    expect(run.out).toEqual(["Asked the owner in Telegram to confirm My App"]);
    const refused = io([{ text: "the bot already has a GitHub App named my-app", error: true }]);
    expect(await githubApp({ action: "use", app: "my-app" }, refused.deps)).toBe(1);
  });

  it("needs a session", async () => {
    const run = io([]);
    expect(await githubApp({ action: "create", name: "x" }, { ...run.deps, env: {} })).toBe(1);
    expect(run.err[0]).toMatch(/no session/);
  });
});
