/**
 * The generic core of knowledge (docs/design/knowledge.md#the-model): what a
 * concern is, its references and the parties to it, with the checks every
 * concern passes before it is stored or matched. Nothing here knows Telegram,
 * sessions or the switchboard, so the core can move into a library of its own.
 */

/** One coherent thing a conversation is about: the unit of discovery. */
export interface Concern {
  /** What sort of concern it is, from the project's vocabulary. */
  kind: string;
  /** Short and self-contained: searchable on its own. */
  text: string;
  references?: Reference[];
}

/** A typed, stable identifier: evidence of relevance, never proof. */
export interface Reference {
  kind: ReferenceKind;
  /** Its canonical form (see references.ts). */
  uri: string;
}

/** The kinds of reference the core knows, each with its canonical form and matching rule. */
export const REFERENCE_KINDS = [
  "issue",
  "file",
  "directory",
  "symbol",
  "package",
  "service",
  "document",
  "url",
  "repository",
] as const;
export type ReferenceKind = (typeof REFERENCE_KINDS)[number];

/**
 * Who is involved in a concern (the owner's addition to the design): a
 * person, a session or a role, kept with its registration, not in the concern.
 * `kind` is open: a later kind is stored and matched like the others.
 */
export interface Party {
  kind: PartyKind;
  /** A person's id, a session's identity, a role's name. */
  id: string;
  /** What to show for it, when known. */
  name?: string;
  /**
   * Claimed by whoever published the concern, not observed by the host (the
   * switchboard) itself: weaker evidence, and shown as claimed.
   */
  claimed?: boolean;
}
export type PartyKind = "person" | "session" | "role" | (string & {});

/** Limits of what one concern may carry. */
export const MAX_KIND = 32;
export const MAX_TEXT = 300;
export const MAX_REFERENCES = 16;
export const MAX_URI = 500;
export const MAX_PARTIES = 32;
export const MAX_PARTY_ID = 128;
export const MAX_PARTY_NAME = 128;

/** A kind's name: lower-case words joined by - or _. */
export const KIND_NAME = /^[a-z][a-z0-9_-]{0,31}$/;

/** Why a concern, a reference or a party was refused. */
export class ConcernError extends Error {
  override name = "ConcernError";
}

/** Text as one line, its runs of whitespace one space. */
export function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * Checks a party (untrusted input: a tool's, a config's): its kind a name, its
 * id and name strings within their limits. Throws a ConcernError.
 */
export function checkParty(value: unknown): Party {
  if (value === null || typeof value !== "object") {
    throw new ConcernError("a party must be an object with kind and id");
  }
  const { kind, id, name } = value as Record<string, unknown>;
  if (typeof kind !== "string" || !KIND_NAME.test(kind)) {
    throw new ConcernError("a party's kind must be a name such as person, session or role");
  }
  if (typeof id !== "string" || id.trim() === "" || id.length > MAX_PARTY_ID) {
    throw new ConcernError(`a party's id must be a text of 1 to ${MAX_PARTY_ID} characters`);
  }
  if (name !== undefined && (typeof name !== "string" || name.length > MAX_PARTY_NAME)) {
    throw new ConcernError(`a party's name must be a text of at most ${MAX_PARTY_NAME} characters`);
  }
  const shown = typeof name === "string" ? oneLine(name) : "";
  return { kind, id: id.trim(), ...(shown !== "" && { name: shown }) };
}

/** The key two parties share when they are the same one. */
export function partyKey(party: Pick<Party, "kind" | "id">): string {
  return `${party.kind}:${party.id}`;
}
