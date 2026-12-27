/**
 * Handing the bot its GitHub token through a one-shot secret link
 * (README.md#a-token-through-a-secret-link): `/github_token` in Telegram, the
 * `github_token_link` tool and `teleclaude github-app token`. The owner gets
 * a link (the switchboard's own secret links, docs/one-shot-links.md); the
 * token is written once, `0600`, to `github-token` in the bot's secrets
 * folder, the bot's `extensions.github.token-file` is pointed at it
 * (config-edit.ts, after a backup) and the config reloaded, so the extension
 * has access at once, without a restart. The token itself goes nowhere else:
 * not to Telegram, a log, a tool's answer or a session; only its path does.
 *
 * Only the bot's owner hands it over (for a tenant, the tenant's admin: each
 * tenant has its own switchboard), as only the owner creates its Apps.
 */

import type { ExtensionSdk, ReloadOutcome } from "../../src/extension-sdk/index.js";
import { ConfigEditError, type SetTokenFileResult, setGithubTokenFile } from "./config-edit.js";

/** The token's file in the bot's secrets folder: one, replaced whole by the next. */
export const TOKEN_SECRET_NAME = "github-token";

export interface TokenLinkDeps {
  /** The token source configured now (named in the link's message when it is replaced). */
  current: () => "token-env" | "token-file" | "token-command" | undefined;
  /**
   * After the config took the file: forget a token read before (the same path
   * again is no config change), and say whose the token is on GitHub, if it can.
   */
  taken: () => Promise<string | undefined>;
  /** Writes `token-file` (tests replace it). */
  setTokenFile?: typeof setGithubTokenFile;
}

/** Whom a link is for, and where it goes. */
export interface TokenLinkAsk {
  chatId?: number;
  threadId?: number;
  /** The session that asked (told the path when it comes). */
  identity?: string;
}

export function registerTokenLink<C>(sdk: ExtensionSdk<C>, deps: TokenLinkDeps): void {
  const setTokenFile = deps.setTokenFile ?? setGithubTokenFile;
  /** What happens once the token is in its file: the config, a reload, the owner told. */
  const received = async (file: string): Promise<void> => {
    const config = sdk.bot.config;
    if (config === undefined) {
      return;
    }
    let written: SetTokenFileResult;
    try {
      written = await setTokenFile({
        file: config.file,
        section: config.section,
        tokenFile: file,
      });
    } catch (error) {
      const why =
        error instanceof ConfigEditError ? error.message : "the config couldn't be edited";
      sdk.log.warn(
        "github.token_link.config_failed",
        "the token's file couldn't go in the config",
        {
          error: why,
        },
      );
      await sdk.telegram.owner(
        `The GitHub token arrived (${file}), but the config wasn't changed: ${why}. Set extensions.github.token-file: ${file} by hand, then reload the config.`,
      );
      return;
    }
    let outcome: ReloadOutcome | undefined;
    let reloadError: string | undefined;
    try {
      outcome = await sdk.bot.reloadConfig();
    } catch (error) {
      reloadError = (error as Error).message;
    }
    const whose = reloadError === undefined ? await deps.taken() : undefined;
    const restart = outcome?.restart.filter((line) => line.startsWith("extensions.github")) ?? [];
    sdk.log.info("github.token_link.taken", "the bot's GitHub token came through a secret link", {
      ...(written.replaced !== undefined && { replaced: written.replaced }),
      live: reloadError === undefined && restart.length === 0 ? 1 : 0,
    });
    const replaced =
      written.replaced === undefined || written.replaced === "token-file"
        ? ""
        : ` (in place of its ${written.replaced})`;
    const state =
      reloadError !== undefined
        ? ` The config didn't reload (${reloadError}): reload it, or restart the switchboard.`
        : restart.length > 0
          ? ` Restart the switchboard to use it: ${restart.join("; ")}.`
          : ` The bot uses it now, without a restart${whose === undefined ? "" : `: ${whose}`}.`;
    await sdk.telegram.owner(
      `The GitHub token arrived. It is in ${file}, and the bot's extensions.github.token-file points at it${replaced}${written.backup === undefined ? " (it already did)" : ` (the config's backup: ${written.backup})`}.${state}`,
    );
  };
  /** Sends the owner the link; the answer says where it went, never the token. */
  const send = async (ask: TokenLinkAsk): Promise<string> => {
    if (sdk.bot.config === undefined) {
      throw new Error(
        "this bot's section isn't in the config file (a managed bot): set extensions.github.token-file by hand",
      );
    }
    const current = deps.current();
    const replaces =
      current === undefined ? "" : ` It replaces the bot's current token (its ${current}).`;
    const sent = await sdk.links.secret(
      {
        label: "GitHub token",
        target: TOKEN_SECRET_NAME,
        text: `The bot's GitHub token: tap the button to enter it on a private page (a personal access token, or one an App's installation gives). It goes to the bot's machine only, never through Telegram, and nobody can read it back; the bot then uses it at once.${replaces} The link works once.`,
        ...(ask.chatId !== undefined && { chatId: ask.chatId }),
        ...(ask.threadId !== undefined && { threadId: ask.threadId }),
        ...(ask.identity !== undefined && { identity: ask.identity }),
      },
      received,
    );
    return sent.summary;
  };
  sdk.commands.telegram({
    name: "github_token",
    description: "Hand the bot its GitHub token through a private link (owner only)",
    access: "owner",
    handle: async (run) => {
      if (run.chatId !== sdk.bot.ownerId) {
        return "Hand over the bot's GitHub token in your private chat with the bot.";
      }
      try {
        await send({ chatId: run.chatId });
        return undefined;
      } catch (error) {
        return `No link: ${(error as Error).message}`;
      }
    },
  });
  sdk.tools.register({
    name: "token_link",
    description:
      "Send the bot's owner a one-time private link to enter the bot's GitHub token (the owner's own sessions only). The token is written to a file only the owner can read, the bot's extensions.github.token-file is set to it and the config reloaded, so the bot uses it at once. The token never reaches you, the chat or the logs; you get only where the link went.",
    inputSchema: { type: "object", properties: {} },
    handle: async (input, caller) => {
      if (caller.owner !== true) {
        return {
          text: "only the owner's own sessions may set the bot's GitHub token",
          error: true,
        };
      }
      if (Object.keys((input ?? {}) as Record<string, unknown>).length > 0) {
        return { text: "github_token_link takes no fields", error: true };
      }
      try {
        const summary = await send({
          ...(caller.identity !== undefined && { identity: caller.identity }),
        });
        return { text: summary };
      } catch (error) {
        return { text: (error as Error).message, error: true };
      }
    },
  });
  sdk.skills.add(
    "`github_token_link` sends the bot's owner a one-time private link to enter the bot's GitHub token (the owner's own sessions only): the bot then sets `extensions.github.token-file` to it and uses it at once. Offer it when the bot has no GitHub access yet and the owner wants a token rather than a GitHub App, or to replace the token. Never ask for a token in the chat. The owner can also run `/github_token` in Telegram, or `teleclaude github-app token` in a shell.",
  );
}
