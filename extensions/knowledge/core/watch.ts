import { type Candidate, type Scored, score, wordsOf } from "./match.js";
import {
  type Concern,
  ConcernError,
  checkParty,
  KIND_NAME,
  MAX_REFERENCES,
  MAX_TEXT,
  oneLine,
  type Party,
  partyKey,
  type Reference,
} from "./model.js";
import { canonicalReference, referenceKey } from "./references.js";

/**
 * Concern watches (docs/design/knowledge.md#concern-watches), the generic
 * part: a standing query of the shape discovery takes, and whether a concern
 * the registry takes matches it. Lexical, no model call; nothing here knows
 * who holds a watch or how its holder is told.
 */

/** What a watch fires on: a concern added, one that supersedes another, one that ended. */
export const WATCH_TRIGGERS = ["new", "superseded", "ended"] as const;
export type WatchTrigger = (typeof WATCH_TRIGGERS)[number];
export const DEFAULT_TRIGGERS: readonly WatchTrigger[] = ["new", "superseded"];

/** A watch's query: kinds, text, references and parties, as `concern_find` takes them. */
export interface WatchQuery {
  /** Kinds that rank a match higher (never a filter, as in discovery). */
  kinds?: string[];
  text?: string;
  references?: Reference[];
  /** Only concerns with one of these parties; alone, every concern they are in. */
  parties?: Pick<Party, "kind" | "id">[];
}

/** Limits of a watch's query. */
export const MAX_WATCH_KINDS = 8;
export const MAX_WATCH_PARTIES = 8;

/**
 * Checks a watch's query (untrusted input: a tool's, a config's). It needs
 * text, references or a party: kinds alone never score. Throws a ConcernError.
 */
export function checkWatchQuery(value: Record<string, unknown>): WatchQuery {
  const query: WatchQuery = {};
  const kinds = value.kinds ?? (value.kind === undefined ? undefined : [value.kind]);
  if (kinds !== undefined) {
    if (
      !Array.isArray(kinds) ||
      kinds.length > MAX_WATCH_KINDS ||
      !kinds.every((kind) => typeof kind === "string" && KIND_NAME.test(kind))
    ) {
      throw new ConcernError(`kinds must be a list of at most ${MAX_WATCH_KINDS} kind names`);
    }
    if (kinds.length > 0) {
      query.kinds = [...new Set(kinds as string[])];
    }
  }
  if (value.text !== undefined) {
    if (typeof value.text !== "string" || oneLine(value.text).length > MAX_TEXT) {
      throw new ConcernError(`text must be a text of at most ${MAX_TEXT} characters`);
    }
    const text = oneLine(value.text);
    if (text !== "") {
      query.text = text;
    }
  }
  if (value.references !== undefined) {
    if (!Array.isArray(value.references) || value.references.length > MAX_REFERENCES) {
      throw new ConcernError(`references must be a list of at most ${MAX_REFERENCES}`);
    }
    const seen = new Map<string, Reference>();
    for (const entry of value.references) {
      const reference = canonicalReference(entry);
      seen.set(referenceKey(reference), reference);
    }
    if (seen.size > 0) {
      query.references = [...seen.values()];
    }
  }
  if (value.parties !== undefined) {
    if (!Array.isArray(value.parties) || value.parties.length > MAX_WATCH_PARTIES) {
      throw new ConcernError(`parties must be a list of at most ${MAX_WATCH_PARTIES}`);
    }
    const seen = new Map<string, Pick<Party, "kind" | "id">>();
    for (const entry of value.parties) {
      const party = checkParty(entry);
      seen.set(partyKey(party), { kind: party.kind, id: party.id });
    }
    if (seen.size > 0) {
      query.parties = [...seen.values()];
    }
  }
  if (query.text === undefined && query.references === undefined && query.parties === undefined) {
    throw new ConcernError("a watch needs text, references or parties (kinds alone never match)");
  }
  return query;
}

/** The query's concerns for scoring: one per kind (or one of no kind), with its text and references. */
function queryConcerns(query: WatchQuery): Concern[] {
  if (query.text === undefined && query.references === undefined) {
    return [];
  }
  return (query.kinds ?? [""]).map((kind) => ({
    kind,
    text: query.text ?? "",
    ...(query.references !== undefined && { references: query.references }),
  }));
}

/**
 * Whether a concern matches a watch, with discovery's score and evidence
 * (match.ts). A shared reference (exact, or one under the other's directory)
 * matches on its own; so does a text that has every word of the watch's;
 * one that has fewer of them only when the score (kind included) reaches
 * `minScore`. With parties, the concern must have one of them,
 * and a watch of parties alone matches every concern they are in. Undefined:
 * no match. `textRank` is the full-text rank of the candidate for the
 * watch's text (lower is better), as the registry gives it.
 */
export function watchMatch(
  query: WatchQuery,
  candidate: Omit<Candidate, "textRank">,
  textRank: number | undefined,
  minScore: number,
): Scored | undefined {
  const wanted = new Set((query.parties ?? []).map(partyKey));
  if (wanted.size > 0 && !candidate.parties.some((party) => wanted.has(partyKey(party)))) {
    return undefined;
  }
  const scored = score(
    {
      concerns: queryConcerns(query),
      ...(query.parties !== undefined && { parties: query.parties }),
    },
    { ...candidate, ...(textRank !== undefined && { textRank }) },
  );
  if (scored.evidence.references.length > 0) {
    return scored;
  }
  if (query.text === undefined && query.references === undefined) {
    return scored; // parties alone: what they are in
  }
  if (query.text === undefined || scored.evidence.words.length === 0) {
    return undefined;
  }
  // Every word of the watch's text in the concern's: a match whatever the index makes of
  // them (bm25 counts a word that half the registry has as nothing, which a watch on it
  // shouldn't). Fewer: only at the minimum score, which weighs the rarer words higher.
  const words = wordsOf(query.text);
  return scored.evidence.words.length >= words.length || scored.score >= minScore
    ? scored
    : undefined;
}
