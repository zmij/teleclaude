import { describe, expect, it } from "vitest";
import type { ExtensionAnswer } from "../shared/protocol.js";
import { parseArgs } from "./args.js";
import {
  type CredentialArgs,
  type CredentialDeps,
  gitCredential,
  githubToken,
  NO_SESSION,
  parseCredentialInput,
  repoOfPath,
} from "./credential.js";

const FAKE = "ghs_fake_for_tests";

function deps(
  stdin: string,
  answer: ExtensionAnswer = { text: "a token", data: { token: FAKE } },
  env: NodeJS.ProcessEnv = { CLAUDE_CODE_SESSION_ID: "session-1" },
) {
  const out: string[] = [];
  const err: string[] = [];
  const asked: { bot?: string; sessionId: string; input: unknown }[] = [];
  const value: CredentialDeps = {
    env,
    readStdin: async () => stdin,
    out: (text) => out.push(text),
    err: (line) => err.push(line),
    ask: async (bot, sessionId, input) => {
      asked.push({ ...(bot !== undefined && { bot }), sessionId, input });
      return answer;
    },
  };
  return { value, out, err, asked };
}

const GET = "protocol=https\nhost=github.com\npath=zmij/teleclaude.git\n\n";

describe("teleclaude git-credential", () => {
  it("answers git's get for github.com with the session's token for the repository", async () => {
    const io = deps(GET);
    const args: CredentialArgs = { bot: "tcldbot", operation: "get" };
    expect(await gitCredential(args, io.value)).toBe(0);
    expect(io.out.join("")).toBe(`username=x-access-token\npassword=${FAKE}\n`);
    expect(io.asked).toEqual([
      { bot: "tcldbot", sessionId: "session-1", input: { repo: "zmij/teleclaude" } },
    ]);
  });

  it("says on stderr when the token is the owner's own fallback, still answering git", async () => {
    const note =
      "no App is installed on zmij/teleclaude, so this is the bot's configured GitHub token (token-command)";
    const io = deps(GET, { text: "a token", data: { token: FAKE, note } });
    expect(await gitCredential({ operation: "get" }, io.value)).toBe(0);
    expect(io.out.join("")).toBe(`username=x-access-token\npassword=${FAKE}\n`);
    expect(io.err).toEqual([`teleclaude git-credential: ${note}`]);
    const printed = deps("", { text: "a token", data: { token: FAKE, note } });
    expect(await githubToken({ repo: "zmij/teleclaude" }, printed.value)).toBe(0);
    expect(printed.out).toEqual([`${FAKE}\n`]);
    expect(printed.err).toEqual([`teleclaude github-token: ${note}`]);
  });

  it("leaves other hosts and protocols to git's other helpers", async () => {
    for (const stdin of [
      "protocol=https\nhost=gitlab.com\npath=a/b.git\n",
      "protocol=http\nhost=github.com\npath=a/b.git\n",
    ]) {
      const io = deps(stdin);
      expect(await gitCredential({ operation: "get" }, io.value)).toBe(0);
      expect(io.out).toEqual([]);
      expect(io.asked).toEqual([]);
    }
  });

  it("keeps nothing on store and erase", async () => {
    for (const operation of ["store", "erase"]) {
      const io = deps(`${GET}username=x\npassword=${FAKE}\n`);
      expect(await gitCredential({ operation }, io.value)).toBe(0);
      expect(io.out).toEqual([]);
      expect(io.asked).toEqual([]);
    }
  });

  it("takes --repo, --app and --session over what git and the environment say", async () => {
    const io = deps("protocol=https\nhost=github.com\n");
    await gitCredential(
      { operation: "get", repo: "o/r", app: "slave", session: "other" },
      io.value,
    );
    expect(io.asked).toEqual([{ sessionId: "other", input: { repo: "o/r", app: "slave" } }]);
  });

  it("says why there is no token, on stderr, with a hint when git sent no path", async () => {
    const refused = deps("protocol=https\nhost=github.com\n", {
      text: "name the repository (owner/name)",
      error: true,
    });
    expect(await gitCredential({ operation: "get" }, refused.value)).toBe(1);
    expect(refused.out).toEqual([]);
    expect(refused.err.join("\n")).toMatch(/name the repository.*useHttpPath true/);

    const outside = deps(GET, undefined, {});
    expect(await gitCredential({ operation: "get" }, outside.value)).toBe(1);
    expect(outside.err.join("\n")).toMatch(/no session/);
    expect(outside.asked).toEqual([]);
  });

  it("asks from outside a session only with --app, as no session (the bot allows it the owner alone)", async () => {
    const outside = deps(GET, undefined, {});
    expect(await gitCredential({ operation: "get", app: "slave" }, outside.value)).toBe(0);
    expect(outside.asked).toEqual([
      { sessionId: NO_SESSION, input: { repo: "zmij/teleclaude", app: "slave" } },
    ]);
    expect(outside.err.join("\n")).not.toMatch(/no session/);
  });

  it("refuses an answer without a usable token", async () => {
    const io = deps(GET, { text: "ok" });
    expect(await gitCredential({ operation: "get" }, io.value)).toBe(1);
    expect(io.out).toEqual([]);
  });
});

describe("teleclaude github-token", () => {
  it("prints the token alone, for GH_TOKEN", async () => {
    const io = deps("");
    expect(await githubToken({ repo: "zmij/teleclaude" }, io.value)).toBe(0);
    expect(io.out.join("")).toBe(`${FAKE}\n`);
    expect(io.asked[0]).toEqual({ sessionId: "session-1", input: { repo: "zmij/teleclaude" } });
    // Outside a session it needs --app too.
    const outside = deps("", undefined, {});
    expect(await githubToken({ repo: "zmij/teleclaude" }, outside.value)).toBe(1);
    expect(outside.err.join("\n")).toMatch(/--app/);
  });
});

describe("git's credential description", () => {
  it("reads key=value lines and the repository of a path", () => {
    expect(
      Object.fromEntries(parseCredentialInput("protocol=https\r\nhost=github.com\nx\n")),
    ).toEqual({ protocol: "https", host: "github.com" });
    expect(repoOfPath("zmij/teleclaude.git")).toBe("zmij/teleclaude");
    expect(repoOfPath("/zmij/teleclaude")).toBe("zmij/teleclaude");
    expect(repoOfPath("zmij/tele.claude.git")).toBe("zmij/tele.claude");
    expect(repoOfPath("zmij")).toBeUndefined();
    expect(repoOfPath("a/b/c")).toBeUndefined();
    expect(repoOfPath(undefined)).toBeUndefined();
  });
});

describe("the command line", () => {
  it("parses git-credential with git's operation last, and github-token", () => {
    expect(parseArgs(["git-credential", "--bot=tcldbot", "get"])).toEqual({
      kind: "git-credential",
      credential: { bot: "tcldbot", operation: "get" },
    });
    expect(parseArgs(["github-token", "--repo", "o/r", "--app=slave"])).toEqual({
      kind: "github-token",
      credential: { repo: "o/r", app: "slave" },
    });
    expect(parseArgs(["git-credential", "--bot=x"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["github-token", "get"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["github-token", "--token=x"])).toMatchObject({ kind: "error" });
  });
});
