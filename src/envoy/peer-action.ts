/**
 * A spam flag's ⛔ Block and report (docs/design/spam-filter.md#the-request): the owner's press,
 * passed on by the bot's switchboard as an `envoy-peer-action`, carried out on the owner's own
 * account. Per action, in order: `report-spam` (`messages.getPeerSettings`, then
 * `messages.reportSpam` while the chat is a new incoming one, `report_spam`, else
 * `account.reportPeer` with the spam reason and an empty comment), `block` (`contacts.block`),
 * `delete-history` (`messages.deleteHistory`, all of it, `revoke` as asked: only when asked; a
 * block never deletes the chat) and `unblock` (`contacts.unblock`).
 *
 * The peer: the user's access hash from the library's own storage. Where it doesn't have it,
 * one targeted lookup of that user (decision 23), never a chat list or a sweep: the flagged
 * message by its id (`messages.getMessages`, taken only when it is a message of that very chat),
 * else, where that finds nobody or no message is known, `contacts.resolveUsername` by the
 * record's username (taken only when it still names that very user). When neither finds them,
 * every action fails with {@link UNKNOWN_PEER}.
 *
 * Each call is audited (its method, the chat, the outcome); a flood wait is waited out once and
 * the call asked again, and a second failure is reported back: nothing is retried after. A
 * failed report doesn't stop the block (a chat no longer "new" still gets blocked); a code that
 * says the account's login is gone stops the rest.
 */

import type { PeerActionName, PeerActionResult } from "../shared/envoy.js";
import { FATAL, floodSeconds } from "./backfill.js";
import { type TelegramClient, telegramCode, UnknownPeerError } from "./telegram.js";

/** The client calls a peer action makes. */
export type PeerActionClient = Pick<
  TelegramClient,
  | "knowsUser"
  | "resolveByMessage"
  | "resolveUsername"
  | "peerSettings"
  | "reportSpam"
  | "reportPeerSpam"
  | "block"
  | "unblock"
  | "deleteHistory"
>;

export interface PeerActionDeps {
  client: PeerActionClient;
  /** Records a call in the audit log: its method, the chat, how it went. */
  audit(call: { method: string; chatId: number; outcome: string }): Promise<void>;
  /** Waits out a flood wait. */
  sleep(ms: number): Promise<void>;
  /** Told of each flood wait (its seconds), for the span. */
  floodWait?(seconds: number): void;
}

export interface PeerActionRun {
  /** The private chat's other side: a user id. */
  chatId: number;
  /** In the envoy's order ({@link orderPeerActions}). */
  actions: readonly PeerActionName[];
  revoke?: boolean;
  /**
   * A message of the user's in the chat (the flagged one, as secretary mode's record keeps it):
   * the lookup an unknown peer takes first.
   */
  messageId?: number;
  /** The user's username as the record keeps it: the lookup when the message finds nobody. */
  username?: string;
}

export interface PeerActionOutcome {
  results: PeerActionResult[];
  /** A failure that says the account's login is gone (its state should say so). */
  fatal?: unknown;
}

/** The code a peer that can't be used fails with. */
export const UNKNOWN_PEER = "UNKNOWN_PEER";

/** One call, audited; a flood wait waited out once, and the call asked again. */
async function call<T>(
  deps: PeerActionDeps,
  method: string,
  chatId: number,
  fn: () => Promise<T>,
): Promise<T> {
  let waited = false;
  for (;;) {
    try {
      const result = await fn();
      await deps.audit({ method, chatId, outcome: "done" });
      return result;
    } catch (error) {
      const code = telegramCode(error);
      const seconds = floodSeconds(code);
      if (seconds !== undefined && !waited) {
        waited = true;
        await deps.audit({ method, chatId, outcome: "flood-waited" });
        deps.floodWait?.(seconds);
        await deps.sleep(seconds * 1000);
        continue;
      }
      await deps.audit({
        method,
        chatId,
        outcome: error instanceof UnknownPeerError ? UNKNOWN_PEER : (code ?? "failed"),
      });
      throw error;
    }
  }
}

/** A failure as a result's code and words. */
function failure(error: unknown): { code: string; error: string } {
  if (error instanceof UnknownPeerError) {
    return { code: UNKNOWN_PEER, error: error.message };
  }
  const code = telegramCode(error);
  return code === undefined
    ? { code: "failed", error: (error as Error).message }
    : { code, error: `Telegram answered ${code}` };
}

/** Why a peer action's user couldn't be found: the account hasn't met them, and the lookups failed. */
function unknownPeer(chatId: number, tried: readonly string[]): { code: string; error: string } {
  const how = tried.length === 0 ? " (nothing to look them up by)" : ` (${tried.join("; ")})`;
  return {
    code: UNKNOWN_PEER,
    error: `the account's session doesn't know user ${chatId} (no access hash stored) and couldn't look them up${how}: opening the chat in the account's Telegram app lets it`,
  };
}

/**
 * Makes sure the session knows the chat's user: from its storage, else by one targeted lookup
 * of that user: the message (it must be that chat's), then the username (it must name that user
 * still). Undefined when it does; the failure when it doesn't. A code that says the account's
 * login is gone ends it there.
 */
async function ensurePeer(
  deps: PeerActionDeps,
  run: PeerActionRun,
): Promise<{ code: string; error: string } | undefined> {
  if (await deps.client.knowsUser(run.chatId)) {
    return undefined;
  }
  const tried: string[] = [];
  const { messageId, username } = run;
  if (messageId !== undefined) {
    try {
      const found = await call(deps, "messages.getMessages", run.chatId, () =>
        deps.client.resolveByMessage(run.chatId, messageId),
      );
      if (found) {
        return undefined;
      }
      tried.push(`message ${messageId} is no message of this chat`);
    } catch (error) {
      const code = telegramCode(error);
      if (code !== undefined && FATAL.test(code)) {
        return { code, error: `looking up message ${messageId} failed: ${code}` };
      }
      tried.push(`looking up message ${messageId} failed${code === undefined ? "" : `: ${code}`}`);
    }
  }
  if (username === undefined) {
    return unknownPeer(run.chatId, tried);
  }
  let found: number | undefined;
  try {
    found = await call(deps, "contacts.resolveUsername", run.chatId, () =>
      deps.client.resolveUsername(username),
    );
  } catch (error) {
    const code = telegramCode(error);
    tried.push(`looking up @${username} failed${code === undefined ? "" : `: ${code}`}`);
    return { ...unknownPeer(run.chatId, tried), code: code ?? UNKNOWN_PEER };
  }
  if (found !== run.chatId) {
    tried.push(`@${username} ${found === undefined ? "names no user" : "names someone else now"}`);
    return unknownPeer(run.chatId, tried);
  }
  return undefined;
}

/** Carries out a peer action's steps, in order; each step's result, and a fatal failure if any. */
export async function runPeerAction(
  deps: PeerActionDeps,
  run: PeerActionRun,
): Promise<PeerActionOutcome> {
  const { chatId } = run;
  let missing: { code: string; error: string } | undefined;
  try {
    missing = await ensurePeer(deps, run);
  } catch (error) {
    missing = failure(error);
  }
  if (missing !== undefined) {
    return {
      results: run.actions.map((action) => ({ action, outcome: "failed", ...missing })),
    };
  }
  const results: PeerActionResult[] = [];
  let fatal: unknown;
  for (const action of run.actions) {
    if (fatal !== undefined) {
      const code = telegramCode(fatal) ?? "failed";
      results.push({
        action,
        outcome: "failed",
        code,
        error: `not tried: the account's login is gone (${code})`,
      });
      continue;
    }
    try {
      switch (action) {
        case "report-spam": {
          const settings = await call(deps, "messages.getPeerSettings", chatId, () =>
            deps.client.peerSettings(chatId),
          );
          const method = settings.reportSpam ? "messages.reportSpam" : "account.reportPeer";
          await call(deps, method, chatId, () =>
            settings.reportSpam
              ? deps.client.reportSpam(chatId)
              : deps.client.reportPeerSpam(chatId),
          );
          results.push({ action, outcome: "done", method });
          break;
        }
        case "block":
          await call(deps, "contacts.block", chatId, () => deps.client.block(chatId));
          results.push({ action, outcome: "done", method: "contacts.block" });
          break;
        case "delete-history":
          await call(deps, "messages.deleteHistory", chatId, () =>
            deps.client.deleteHistory(chatId, run.revoke === true),
          );
          results.push({ action, outcome: "done", method: "messages.deleteHistory" });
          break;
        case "unblock":
          await call(deps, "contacts.unblock", chatId, () => deps.client.unblock(chatId));
          results.push({ action, outcome: "done", method: "contacts.unblock" });
          break;
      }
    } catch (error) {
      results.push({ action, outcome: "failed", ...failure(error) });
      const code = telegramCode(error);
      if (code !== undefined && FATAL.test(code)) {
        fatal = error;
      }
    }
  }
  return { results, ...(fatal !== undefined && { fatal }) };
}
