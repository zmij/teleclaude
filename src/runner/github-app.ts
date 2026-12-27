/**
 * `teleclaude github-app create|status|token|use`: starts creating a GitHub App in the
 * bot's GitHub extension (its `github_app_create` tool, asked as the session
 * the command runs in, which must be the owner's) and follows the flow until
 * it ends. The flow runs in the switchboard; this only starts it and reports.
 */

import type { ExtensionAnswer } from "../shared/protocol.js";

export const APP_CREATE_TOOL = "github_app_create";
/** `teleclaude github-app token`: the owner gets a secret link for the bot's GitHub token. */
export const TOKEN_LINK_TOOL = "github_token_link";
/** `teleclaude github-app use`: an existing App, confirmed by the owner in Telegram. */
export const APP_USE_TOOL = "github_app_use";

export interface GithubAppArgs {
  action: "create" | "status" | "token" | "use";
  /** `use`: the App's name, a link to it, or its ID. */
  app?: string;
  bot?: string;
  session?: string;
  name?: string;
  presets?: string[];
  org?: string;
  mode?: string;
  signInApps?: string[];
  /** "For": a role (defined or new), whose github-app the App becomes. */
  for?: string;
  /** Repositories (owner/name) to install it on, added to the config. */
  repos?: string[];
  flow?: string;
  /** Don't wait for the flow to end. */
  noWait?: boolean;
}

export interface GithubAppDeps {
  env: NodeJS.ProcessEnv;
  out: (line: string) => void;
  err: (line: string) => void;
  /** Calls the bot's tool as the session. */
  ask: (
    bot: string | undefined,
    sessionId: string,
    tool: string,
    input: Record<string, unknown>,
  ) => Promise<ExtensionAnswer>;
  sleep: (ms: number) => Promise<void>;
  /** How often the flow is asked about (default 3 s). */
  pollMs?: number;
}

const DONE = new Set(["created", "failed", "expired", "cancelled"]);

export async function githubApp(args: GithubAppArgs, deps: GithubAppDeps): Promise<number> {
  const sessionId = args.session ?? deps.env.CLAUDE_CODE_SESSION_ID;
  if (sessionId === undefined || sessionId === "") {
    deps.err(
      "teleclaude github-app: no session: run it in a Claude Code session attached to the bot (or name one with --session)",
    );
    return 1;
  }
  const ask = async (
    input: Record<string, unknown>,
    tool = APP_CREATE_TOOL,
  ): Promise<ExtensionAnswer | undefined> => {
    try {
      const answer = await deps.ask(args.bot, sessionId, tool, input);
      if (answer.error === true) {
        deps.err(`teleclaude github-app: ${answer.text}`);
        return undefined;
      }
      return answer;
    } catch (error) {
      deps.err(`teleclaude github-app: ${(error as Error).message}`);
      return undefined;
    }
  };
  if (args.action === "token") {
    // Only where the link went: the token never passes through here.
    const sent = await ask({}, TOKEN_LINK_TOOL);
    if (sent === undefined) {
      return 1;
    }
    deps.out(sent.text);
    return 0;
  }
  if (args.action === "use") {
    // What was asked of the owner: the key never passes through here.
    const asked = await ask({ app: args.app }, APP_USE_TOOL);
    if (asked === undefined) {
      return 1;
    }
    deps.out(asked.text);
    return 0;
  }
  let flow = args.flow;
  if (args.action === "create") {
    const started = await ask({
      name: args.name,
      ...(args.presets !== undefined && { presets: args.presets }),
      ...(args.org !== undefined && { org: args.org }),
      ...(args.mode !== undefined && { mode: args.mode }),
      ...(args.signInApps !== undefined && { sign_in_apps: args.signInApps }),
      ...(args.for !== undefined && { for: args.for }),
      ...(args.repos !== undefined && { repos: args.repos }),
    });
    if (started === undefined) {
      return 1;
    }
    deps.out(started.text);
    flow = typeof started.data?.flow === "string" ? started.data.flow : undefined;
    if (flow === undefined || args.noWait === true) {
      return 0;
    }
  }
  let last = "";
  for (;;) {
    const answer = await ask({ flow });
    if (answer === undefined) {
      return 1;
    }
    const status = answer.data?.status;
    if (answer.text !== last && (args.action === "status" || status !== "waiting")) {
      deps.out(answer.text);
      last = answer.text;
    }
    if (args.action === "status" || (typeof status === "string" && DONE.has(status))) {
      return status === "failed" || status === "expired" || status === "cancelled" ? 1 : 0;
    }
    await deps.sleep(deps.pollMs ?? 3000);
  }
}
