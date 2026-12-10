/**
 * How someone joined a group, read from Telegram's membership update: added by
 * a member, through an invite link, after a join request was approved, through
 * a chat folder link, or on their own (a public group's username or search).
 * Everything here is data from Telegram, for welcomes, `info`, the logs and
 * (later) a guard bot; names in it are set by the people themselves.
 */

/** The ways in, as the welcome settings and helpers name them. */
export type JoinSourceKind = "added" | "link" | "request" | "folder" | "direct";
export const JOIN_SOURCE_KINDS: readonly JoinSourceKind[] = [
  "added",
  "link",
  "request",
  "folder",
  "direct",
];

/**
 * A derived source: the bot's owner brought them in (added them, made the
 * invite link they used, or approved their join request). It is a key of the
 * welcome settings next to the kinds, so the owner's guests can be welcomed
 * differently from people who walked in.
 */
export const OWNER_INVITED = "owner-invited";
export type WelcomeSourceKey = JoinSourceKind | typeof OWNER_INVITED;
export const WELCOME_SOURCE_KEYS: readonly WelcomeSourceKey[] = [
  ...JOIN_SOURCE_KINDS,
  OWNER_INVITED,
];

/** A person involved in a join (who added them, who made the link). */
export interface JoinPerson {
  id: number;
  username?: string;
  /** Display name; anyone can set it. */
  name?: string;
}

/** The invite link used, as far as Telegram shows it. */
export interface JoinLink {
  /** The link; Telegram shortens links other administrators made (the end replaced by "…"). */
  link?: string;
  /** The link's name, as its creator set it. */
  name?: string;
  creator?: JoinPerson;
  /** Whether the link sends join requests instead of letting people in. */
  approval?: boolean;
}

export interface JoinSource {
  kind: JoinSourceKind;
  /** `added`: who added them; `request`: who approved the request, when Telegram reports it. */
  by?: JoinPerson;
  /** `link`, and `request` or `folder` when a link was used. */
  link?: JoinLink;
  /** The bot's owner added them, made the link, or approved the request. */
  ownerInvited: boolean;
}

/** The parts of a membership update that say how someone joined. */
export interface JoinFacts {
  /** The person who joined. */
  joinerId: number;
  /** Who performed the change (Telegram's `from`). */
  from: JoinPerson;
  link?: JoinLink;
  viaJoinRequest?: boolean;
  viaFolderLink?: boolean;
}

/** Classifies a join; `ownerId` marks the owner's guests. */
export function classifyJoin(facts: JoinFacts, ownerId: number): JoinSource {
  const other = facts.from.id !== facts.joinerId ? facts.from : undefined;
  const linkByOwner = facts.link?.creator?.id === ownerId;
  const link = facts.link !== undefined ? { link: facts.link } : {};
  if (facts.viaJoinRequest === true) {
    return {
      kind: "request",
      ...(other !== undefined && { by: other }),
      ...link,
      ownerInvited: other?.id === ownerId || linkByOwner,
    };
  }
  if (facts.viaFolderLink === true) {
    return { kind: "folder", ...link, ownerInvited: linkByOwner };
  }
  if (facts.link !== undefined) {
    return { kind: "link", ...link, ownerInvited: linkByOwner };
  }
  if (other !== undefined) {
    return { kind: "added", by: other, ownerInvited: other.id === ownerId };
  }
  return { kind: "direct", ownerInvited: false };
}

function person(p: JoinPerson | undefined): string | undefined {
  if (p === undefined) {
    return undefined;
  }
  return p.username !== undefined ? `@${p.username}` : (p.name ?? `user ${p.id}`);
}

/** One line for `info` and notices, such as `via the link "Friends" (made by @ann)`. */
export function describeJoinSource(source: JoinSource): string {
  const link = source.link;
  const linkText =
    link === undefined
      ? "a link"
      : `${link.name !== undefined ? `the link ${JSON.stringify(link.name)}` : "a link"}${
          link.creator !== undefined ? ` (made by ${person(link.creator)})` : ""
        }`;
  const owner = source.ownerInvited ? ", invited by the owner" : "";
  switch (source.kind) {
    case "added":
      return `added by ${person(source.by)}${owner}`;
    case "link":
      return `via ${linkText}${owner}`;
    case "request":
      return `join request approved${source.by !== undefined ? ` by ${person(source.by)}` : ""}${
        source.link !== undefined ? `, via ${linkText}` : ""
      }${owner}`;
    case "folder":
      return `via a chat folder${source.link !== undefined ? ` (${linkText})` : ""}${owner}`;
    case "direct":
      return "on their own (no link, nobody added them)";
  }
}

/** Reads a stored or sent source back; undefined when it doesn't look like one. */
export function parseJoinSource(value: unknown): JoinSource | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const v = value as Record<string, unknown>;
  if (!(JOIN_SOURCE_KINDS as readonly unknown[]).includes(v.kind)) {
    return undefined;
  }
  const personOf = (p: unknown): JoinPerson | undefined => {
    if (typeof p !== "object" || p === null) {
      return undefined;
    }
    const q = p as Record<string, unknown>;
    if (typeof q.id !== "number" || !Number.isSafeInteger(q.id)) {
      return undefined;
    }
    return {
      id: q.id,
      ...(typeof q.username === "string" && { username: q.username }),
      ...(typeof q.name === "string" && { name: q.name }),
    };
  };
  const by = personOf(v.by);
  let link: JoinLink | undefined;
  if (typeof v.link === "object" && v.link !== null) {
    const l = v.link as Record<string, unknown>;
    const creator = personOf(l.creator);
    link = {
      ...(typeof l.link === "string" && { link: l.link }),
      ...(typeof l.name === "string" && { name: l.name }),
      ...(creator !== undefined && { creator }),
      ...(typeof l.approval === "boolean" && { approval: l.approval }),
    };
  }
  return {
    kind: v.kind as JoinSourceKind,
    ...(by !== undefined && { by }),
    ...(link !== undefined && { link }),
    ownerInvited: v.ownerInvited === true,
  };
}
