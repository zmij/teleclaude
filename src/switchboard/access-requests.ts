import type { AdminAction, AdminOutcome } from "../shared/admin.js";
import type { AccessAsk, AccessEntry, AccessOutcome } from "../shared/protocol.js";
import type { AccessScope, Grantee, MessageStore } from "./store.js";

/**
 * Sessions managing who may reach them: people with access (the `access`
 * table) and peer bots (the `peers` table). Listing and revoking take effect
 * at once (the owner hears of a revoke); granting only asks the owner, who
 * confirms in Telegram, because anything in a chat reaches the model as data
 * and a crafted message could try to talk it into granting access.
 */

export type GrantAccess = Extract<AdminAction, { kind: "grant-access" }>;

type AccessStore = Pick<
  MessageStore,
  | "grants"
  | "peers"
  | "grant"
  | "revoke"
  | "grantPeer"
  | "revokePeer"
  | "isPeer"
  | "senderByUsername"
  | "senderById"
  | "seenAsBot"
  | "hasConfiguredAccess"
>;

export interface AccessRequestDeps {
  store: AccessStore;
  ownerId: number;
  /** This bot's own id: never a peer of itself. */
  botId: number;
  /** Asks the owner to confirm a grant (the admin confirmation). */
  askOwner: (grant: GrantAccess) => Promise<AdminOutcome>;
  /** A silent notice to the owner (after a revoke). */
  tellOwner: (text: string) => Promise<void>;
  /** Who asked, for the owner's notice. */
  requestedBy: () => string;
}

export class AccessRefusal extends Error {
  override name = "AccessRefusal";
}

/** Handles a session's access request. Throws {@link AccessRefusal} when refused. */
export async function handleAccessRequest(
  deps: AccessRequestDeps,
  ask: AccessAsk,
): Promise<AccessOutcome> {
  if (ask.action === "list") {
    const entries = listAccess(deps.store, ask.target);
    return {
      status: "done",
      summary:
        entries.length === 0
          ? "no one besides the owner has access, and there are no peer bots"
          : `${entries.length} with access or peer bots`,
      entries,
    };
  }
  const who = resolve(deps.store, ask.who ?? "");
  if (who.id === deps.ownerId) {
    throw new AccessRefusal("that is the bot's owner, who always has access");
  }
  if (who.id === deps.botId) {
    throw new AccessRefusal("that is this bot itself");
  }
  const isBot =
    ask.target === "bot" || (ask.target === undefined && looksLikeBot(deps.store, who.id));
  if (ask.action === "revoke") {
    return revoke(deps, who, isBot, ask.scope);
  }
  if (isBot) {
    if (ask.scope === "dm" || ask.scope === "both" || ask.scope === "app") {
      throw new AccessRefusal("bots can only be peers in groups (scope group)");
    }
    if (deps.store.isPeer(who.id)) {
      return { status: "done", summary: `${describe(who)} is already a peer bot` };
    }
    if (deps.store.grants().some((grant) => grant.userId === who.id)) {
      throw new AccessRefusal(`${describe(who)} is a person with access, not a bot`);
    }
    return pending(
      await deps.askOwner({
        kind: "grant-access",
        target: "bot",
        userId: who.id,
        scopes: ["group"],
        ...named(who),
        knownBot: deps.store.seenAsBot(who.id),
      }),
    );
  }
  if (ask.scope === undefined) {
    throw new AccessRefusal("say which access to grant a person: scope dm, group, both or app");
  }
  if (deps.store.seenAsBot(who.id)) {
    throw new AccessRefusal(`${describe(who)} is a bot: allow it as a peer (target bot) instead`);
  }
  const scopes: AccessScope[] = ask.scope === "both" ? ["dm", "group"] : [ask.scope];
  const current = deps.store.grants().find((grant) => grant.userId === who.id);
  const missing = scopes.filter((scope) => current?.[scope] !== true);
  if (missing.length === 0) {
    return { status: "done", summary: `${describe(who)} already has that access` };
  }
  return pending(
    await deps.askOwner({
      kind: "grant-access",
      target: "user",
      userId: who.id,
      scopes: missing,
      ...named(who),
    }),
  );
}

/** Carries out a grant the owner confirmed; returns what changed. */
export function applyGrant(store: AccessStore, grant: GrantAccess): string {
  const who: Grantee = { id: grant.userId, ...named(grant) };
  if (grant.target === "bot") {
    store.grantPeer(who);
    return `${describe(who)} is now a peer bot`;
  }
  for (const scope of grant.scopes) {
    store.grant(who, scope);
  }
  return `${describe(who)} now has ${grant.scopes.map(scopeName).join(" and ")} access`;
}

async function revoke(
  deps: AccessRequestDeps,
  who: Grantee,
  isBot: boolean,
  scope: AccessAsk["scope"],
): Promise<AccessOutcome> {
  let summary: string;
  if (isBot) {
    const peer = deps.store.peers().find((p) => p.botId === who.id);
    const target = peer === undefined ? who : { ...who, ...fromPeer(peer) };
    if (!deps.store.revokePeer(who.id)) {
      return { status: "done", summary: `${describe(target)} was not a peer bot` };
    }
    summary = `${describe(target)} is no longer a peer bot`;
  } else {
    // No scope takes all of it away, app-level access too; `both` is DM and group.
    const scopes: AccessScope[] =
      scope === undefined ? ["dm", "group", "app"] : scope === "both" ? ["dm", "group"] : [scope];
    const known = deps.store.grants().find((grant) => grant.userId === who.id);
    const target = known === undefined ? who : { ...who, ...named(known) };
    const changed = scopes.map((s) => deps.store.revoke(who.id, s)).some(Boolean);
    const what = scopes.map(scopeName).join(" and ");
    if (deps.store.hasConfiguredAccess(who.id)) {
      // Any grant they also had is gone, but the config still gives them access.
      return {
        status: "done",
        summary:
          `${describe(target)} is a creator: their access comes from creators: in the bot's ` +
          "config, and only taking them out of it removes it",
      };
    }
    if (!changed) {
      return { status: "done", summary: `${describe(target)} had no ${what} access` };
    }
    summary = `revoked ${what} access for ${describe(target)}`;
  }
  try {
    await deps.tellOwner(`🔓 Changed by ${deps.requestedBy()}: ${summary}.`);
  } catch {
    // The change stands; the session's result says what happened.
  }
  return { status: "done", summary };
}

function pending(outcome: AdminOutcome): AccessOutcome {
  if (outcome.status === "pending") {
    return {
      status: "pending",
      actionId: outcome.actionId,
      summary: `waiting for the owner to confirm in Telegram: ${outcome.summary}`,
    };
  }
  return { status: "done", summary: outcome.summary };
}

/** People with access and peer bots, people first. */
export function listAccess(store: AccessStore, target?: AccessAsk["target"]): AccessEntry[] {
  const people: AccessEntry[] =
    target === "bot"
      ? []
      : store.grants().map((grant) => ({
          id: grant.userId,
          ...named(grant),
          scopes: [
            ...(grant.dm ? ["dm" as const] : []),
            ...(grant.group ? ["group" as const] : []),
            ...(grant.app === true ? ["app" as const] : []),
          ],
          ...(grant.creator === true && { creator: true as const }),
          since: grant.updatedAt,
        }));
  const bots: AccessEntry[] =
    target === "user"
      ? []
      : store.peers().map((peer) => ({
          id: peer.botId,
          ...named(fromPeer(peer)),
          scopes: ["group"],
          bot: true,
          since: peer.updatedAt,
        }));
  return [...people, ...bots];
}

/** A numeric id, or an @username of someone the bot has seen write. */
function resolve(store: AccessStore, ref: string): Grantee {
  if (/^\d+$/.test(ref)) {
    const id = Number(ref);
    if (!Number.isSafeInteger(id) || id <= 0) {
      throw new AccessRefusal("that is not a Telegram id");
    }
    return store.senderById(id) ?? { id };
  }
  const known = store.senderByUsername(ref);
  if (known === undefined) {
    throw new AccessRefusal(
      `the bot has not seen ${ref} write anywhere it can see, so it cannot tell the id; use the numeric id`,
    );
  }
  return known;
}

function looksLikeBot(store: AccessStore, id: number): boolean {
  return store.isPeer(id) || store.seenAsBot(id);
}

function named(who: { name?: string | undefined; username?: string | undefined }): {
  name?: string;
  username?: string;
} {
  return {
    ...(who.name !== undefined && { name: who.name }),
    ...(who.username !== undefined && { username: who.username }),
  };
}

function fromPeer(peer: { botId: number; name?: string; username?: string }): Grantee {
  return { id: peer.botId, ...named(peer) };
}

function scopeName(scope: AccessScope): string {
  return scope === "dm" ? "private-message" : scope === "app" ? "app-level" : "group";
}

function describe(who: Grantee): string {
  const handle = who.username !== undefined ? `@${who.username} ` : "";
  const name = who.name !== undefined ? ` (${who.name})` : "";
  return `${handle}(id ${who.id})${name}`;
}
