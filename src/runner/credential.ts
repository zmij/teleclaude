/**
 * `teleclaude git-credential` and `teleclaude github-token`: GitHub tokens for
 * git and gh, from the bot's GitHub extension (its `github_token` tool), so a
 * session pushes and opens pull requests without keys of its own. They ask as
 * the session they run in (`CLAUDE_CODE_SESSION_ID`, which Claude Code sets in
 * every session's shell and so in the git it runs, or `--session`), which must
 * be attached to the bot: the switchboard picks the App from that session's
 * roles. Outside any session (a shell), only with `--app`, and only the
 * owner's own account gets one. The bot's switchboard is reached as ctl
 * reaches it: locally, through another OS user's shared socket, or over SSH.
 *
 * git runs the helper as `teleclaude git-credential --bot=<bot> get` with
 * `protocol=`, `host=` and (with `credential.useHttpPath`) `path=` on stdin.
 *
 * A sandboxed session (a sandbox profile's, under the harness's sandbox) can't reach any
 * socket: its runner keeps a file of the session's tokens instead, named by
 * `TELECLAUDE_GIT_TOKENS` in its environment, and the helper reads that (git-tokens.ts).
 */

import type { ExtensionAnswer } from "../shared/protocol.js";
import { GIT_TOKENS_ENV, tokenFromFile } from "./git-tokens.js";

export interface CredentialArgs {
  bot?: string;
  repo?: string;
  app?: string;
  session?: string;
  /** git-credential's operation: get, store or erase. */
  operation?: string;
}

export interface CredentialDeps {
  env: NodeJS.ProcessEnv;
  readStdin: () => Promise<string>;
  out: (text: string) => void;
  err: (line: string) => void;
  /** Calls the bot's `github_token` tool as the session. */
  ask: (
    bot: string | undefined,
    sessionId: string,
    input: { repo?: string; app?: string },
  ) => Promise<ExtensionAnswer>;
  /** A file's text; undefined when it is missing (the sandboxed sessions' token file). */
  readFile: (file: string) => Promise<string | undefined>;
  now: () => number;
}

/** The tool the GitHub extension adds for sessions. */
export const TOKEN_TOOL = "github_token";

/** The session id a request from outside any session carries (as ctl's health does). */
export const NO_SESSION = "ctl";

/** git's credential description: `key=value` lines. */
export function parseCredentialInput(text: string): Map<string, string> {
  const attributes = new Map<string, string>();
  for (const line of text.split("\n")) {
    const eq = line.indexOf("=");
    if (eq > 0) {
      attributes.set(line.slice(0, eq), line.slice(eq + 1).replace(/\r$/, ""));
    }
  }
  return attributes;
}

/** `owner/name` of a GitHub path such as `owner/name.git`; undefined for anything else. */
export function repoOfPath(path: string | undefined): string | undefined {
  if (path === undefined) {
    return undefined;
  }
  const match = /^\/?([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9_.-]{1,100}?)(?:\.git)?\/?$/.exec(
    path,
  );
  return match === null ? undefined : `${match[1]}/${match[2]}`;
}

/** The token, from the tool's answer; a string says why there is none. */
async function tokenOf(
  args: CredentialArgs,
  repo: string | undefined,
  deps: CredentialDeps,
): Promise<{ token: string; note?: string } | { problem: string }> {
  const file = deps.env[GIT_TOKENS_ENV];
  if (file !== undefined && file !== "") {
    if (args.app !== undefined) {
      return { problem: `in a sandboxed session only the session's own App's tokens (${file})` };
    }
    let text: string | undefined;
    try {
      text = await deps.readFile(file);
    } catch (error) {
      return { problem: `reading the token file ${file}: ${(error as Error).message}` };
    }
    return tokenFromFile(text, file, repo, deps.now());
  }
  const own = args.session ?? deps.env.CLAUDE_CODE_SESSION_ID;
  const inSession = own !== undefined && own !== "";
  if (!inSession && args.app === undefined) {
    return {
      problem:
        "no session: run it in a Claude Code session attached to the bot (or name one with --session), or name the App with --app from your own account",
    };
  }
  const sessionId = inSession ? own : NO_SESSION;
  let answer: ExtensionAnswer;
  try {
    answer = await deps.ask(args.bot, sessionId, {
      ...(repo !== undefined && { repo }),
      ...(args.app !== undefined && { app: args.app }),
    });
  } catch (error) {
    return { problem: (error as Error).message };
  }
  if (answer.error === true) {
    return { problem: answer.text };
  }
  const token = answer.data?.token;
  if (typeof token !== "string" || token === "" || /\s/.test(token)) {
    return { problem: "the bot answered without a token (is its GitHub extension up to date?)" };
  }
  const note = answer.data?.note;
  return { token, ...(typeof note === "string" && note !== "" && { note }) };
}

/** `teleclaude git-credential [--bot=..] [--repo=..] [--app=..] <get|store|erase>`. */
export async function gitCredential(args: CredentialArgs, deps: CredentialDeps): Promise<number> {
  const input = await deps.readStdin();
  if (args.operation !== "get") {
    // store and erase: nothing is kept here, the tokens are short-lived.
    return 0;
  }
  const attributes = parseCredentialInput(input);
  const host = attributes.get("host")?.toLowerCase();
  if (attributes.get("protocol") !== "https" || host !== "github.com") {
    // Not ours: git asks its other helpers.
    return 0;
  }
  const repo = args.repo ?? repoOfPath(attributes.get("path"));
  const got = await tokenOf(args, repo, deps);
  if ("problem" in got) {
    deps.err(
      `teleclaude git-credential: ${got.problem}${
        repo === undefined && attributes.get("path") === undefined
          ? " (git sent no repository: git config credential.https://github.com.useHttpPath true)"
          : ""
      }`,
    );
    return 1;
  }
  if (got.note !== undefined) {
    deps.err(`teleclaude git-credential: ${got.note}`);
  }
  deps.out(`username=x-access-token\npassword=${got.token}\n`);
  return 0;
}

/** `teleclaude github-token [--bot=..] [--repo=..] [--app=..]`: prints the token alone. */
export async function githubToken(args: CredentialArgs, deps: CredentialDeps): Promise<number> {
  const got = await tokenOf(args, args.repo, deps);
  if ("problem" in got) {
    deps.err(`teleclaude github-token: ${got.problem}`);
    return 1;
  }
  if (got.note !== undefined) {
    deps.err(`teleclaude github-token: ${got.note}`);
  }
  deps.out(`${got.token}\n`);
  return 0;
}
