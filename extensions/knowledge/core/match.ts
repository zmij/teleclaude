import { type Concern, type Party, partyKey, type Reference } from "./model.js";
import { holds, REFERENCE_WEIGHTS, referenceKey } from "./references.js";

/**
 * Matching (docs/design/knowledge.md#discovery): a query (one or more
 * concerns, and parties) against a candidate concern. It combines
 *
 * - references: exact, or hierarchical for directories, each weighted by its kind;
 * - text: the full-text rank the registry's index gave the candidate, and the
 *   words both share;
 * - parties: a shared party is a weak signal, weaker than any shared reference;
 * - kind: the same kind ranks higher; a different kind never excludes.
 *
 * Every match carries its evidence: the caller judges it. Pure.
 */

/** A candidate as the registry hands it over. */
export interface Candidate {
  kind: string;
  text: string;
  references: readonly Reference[];
  parties: readonly Party[];
  /** FTS5's bm25 rank of its text for the query (lower is better), when the text matched. */
  textRank?: number;
}

export interface Query {
  concerns: readonly Concern[];
  parties?: readonly Party[];
}

/** Why a candidate matched. */
export interface Evidence {
  references: ReferenceEvidence[];
  /** The words its text shares with the query's. */
  words: string[];
  /** Its kind, and whether a query concern has the same one. */
  kind: { kind: string; same: boolean };
  /** The parties it shares with the query. */
  parties: Party[];
}

export interface ReferenceEvidence {
  /** The query's reference, and the candidate's. */
  query: Reference;
  match: Reference;
  /** exact: the same; under: the candidate's is under the query's directory; holds: the reverse. */
  how: "exact" | "under" | "holds";
  weight: number;
}

export interface Scored {
  score: number;
  evidence: Evidence;
}

/** What a shared party counts: observed, and claimed by a publisher. */
export const PARTY_WEIGHT = 0.15;
export const CLAIMED_PARTY_WEIGHT = 0.1;
/** At most this much from shared parties, however many. */
export const MAX_PARTY_SCORE = 0.3;
/** A directory holding the other's path counts this share of the directory's weight. */
export const HIERARCHY_SHARE = 0.8;
/** At most this much from shared references. */
export const MAX_REFERENCE_SCORE = 3;
/** The same kind multiplies the score by this. */
export const SAME_KIND_FACTOR = 1.25;

const PATH_KINDS: ReadonlySet<string> = new Set(["file", "directory", "document"]);

/** Words too common to be evidence (English; the index ranks them low anyway). */
const STOP_WORDS: ReadonlySet<string> = new Set(
  (
    "the and for with that this from into onto over under about after before when what which " +
    "who whom whose where why how are was were been being has have had not but its it's our " +
    "their them they his her you your can could should would will may might must also than then " +
    "there here some any all each other more most such only own same too very just one two"
  ).split(" "),
);

/** The words of a text, lower-cased, for evidence: letters and digits, two or more. */
export function wordsOf(text: string): string[] {
  const words = new Set<string>();
  for (const match of text.toLowerCase().matchAll(/[\p{L}\p{N}]+/gu)) {
    const word = match[0];
    if (word.length >= 2 && !STOP_WORDS.has(word)) {
      words.add(word);
    }
  }
  return [...words];
}

/** How a query reference bears on a candidate's, if at all. */
function relate(query: Reference, match: Reference): ReferenceEvidence | undefined {
  if (referenceKey(query) === referenceKey(match)) {
    return { query, match, how: "exact", weight: REFERENCE_WEIGHTS[query.kind] };
  }
  if (!PATH_KINDS.has(query.kind) || !PATH_KINDS.has(match.kind)) {
    return undefined;
  }
  const weight = REFERENCE_WEIGHTS.directory * HIERARCHY_SHARE;
  if (query.kind === "directory" && holds(query.uri, match.uri)) {
    return { query, match, how: "under", weight };
  }
  if (match.kind === "directory" && holds(match.uri, query.uri)) {
    return { query, match, how: "holds", weight };
  }
  return undefined;
}

/** bm25 as a share: 0 for none, towards 1 for a strong match. */
function textShare(rank: number | undefined): number {
  if (rank === undefined || !Number.isFinite(rank)) {
    return 0;
  }
  const strength = Math.max(0, -rank);
  return strength / (strength + 1);
}

/** Scores a candidate against a query, with its evidence; 0 when nothing is shared. */
export function score(query: Query, candidate: Candidate): Scored {
  const references: ReferenceEvidence[] = [];
  const seen = new Set<string>();
  for (const concern of query.concerns) {
    for (const asked of concern.references ?? []) {
      for (const has of candidate.references) {
        const related = relate(asked, has);
        const key = `${referenceKey(asked)}|${referenceKey(has)}`;
        if (related !== undefined && !seen.has(key)) {
          seen.add(key);
          references.push(related);
        }
      }
    }
  }
  const referenceScore = Math.min(
    MAX_REFERENCE_SCORE,
    references.reduce((sum, entry) => sum + entry.weight, 0),
  );

  const queryWords = new Set(query.concerns.flatMap((concern) => wordsOf(concern.text)));
  const words = wordsOf(candidate.text).filter((word) => queryWords.has(word));
  const overlap = queryWords.size === 0 ? 0 : words.length / queryWords.size;
  const textScore = 0.5 * overlap + 0.5 * textShare(candidate.textRank);

  const asked = new Map((query.parties ?? []).map((party) => [partyKey(party), party]));
  const parties = candidate.parties.filter((party) => asked.has(partyKey(party)));
  const partyScore = Math.min(
    MAX_PARTY_SCORE,
    parties.reduce(
      (sum, party) => sum + (party.claimed === true ? CLAIMED_PARTY_WEIGHT : PARTY_WEIGHT),
      0,
    ),
  );

  const same = query.concerns.some((concern) => concern.kind === candidate.kind);
  const total = (referenceScore + textScore + partyScore) * (same ? SAME_KIND_FACTOR : 1);
  return {
    score: Math.round(total * 1000) / 1000,
    evidence: { references, words, kind: { kind: candidate.kind, same }, parties },
  };
}
