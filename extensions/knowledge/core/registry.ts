import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { type Candidate, type Evidence, type Query, score, wordsOf } from "./match.js";
import {
  type Concern,
  MAX_PARTIES,
  type Party,
  partyKey,
  type Reference,
  type ReferenceKind,
} from "./model.js";

/**
 * The registry (docs/design/knowledge.md#the-registry): concerns with their
 * identity, lifetime and provenance, partitioned by project, in an SQLite
 * database the caller opens (the extension's own file). The text goes into an
 * FTS5 index. Projects, conversations, sessions and message ids are opaque
 * strings here: the core knows nothing of what they name.
 */

/** Where a concern came from. */
export type Origin =
  /** The extractor wrote it from the conversation. */
  | "extracted"
  /** A session published it (`concern_publish`). */
  | "published"
  /** A session's message carried it (`session_send`'s `concerns`). */
  | "given";

export type ConcernState = "live" | "superseded" | "ended";

export interface ConcernRecord {
  id: number;
  project: string;
  conversation: string;
  /** The session it came from, or that published it. */
  session?: string;
  origin: Origin;
  concern: Concern;
  parties: Party[];
  firstSeen: number;
  lastSeen: number;
  /** The messages it was taken from (the caller's ids), the latest last. */
  messages: string[];
  state: ConcernState;
  supersededBy?: number;
  endedReason?: string;
  endedAt?: number;
}

/** A concern to register. */
export interface NewConcern {
  project: string;
  conversation: string;
  session?: string;
  origin: Origin;
  concern: Concern;
  parties?: readonly Party[];
  messages?: readonly string[];
  at: number;
}

export interface Match {
  record: ConcernRecord;
  score: number;
  evidence: Evidence;
}

/** How {@link Registry.find} orders its matches: the best first, or the latest seen. */
export type FindSort = "relevance" | "recent";

/** A party to filter by: its kind and id. */
export type PartyFilter = Pick<Party, "kind" | "id">;

/** At most this many message ids are kept per concern (the latest). */
export const MAX_MESSAGES = 50;
/** At most this many candidates are read from each index before scoring. */
const CANDIDATES = 200;
/** At most this many words of a query go to the full-text index. */
const MAX_QUERY_WORDS = 32;

/**
 * The schema's version. Additions that an older version reads as it did (an
 * index, `concerns_seen` say) are made by IF NOT EXISTS and keep it: a bump
 * makes the older versions refuse the file.
 */
const SCHEMA_VERSION = 1;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS concerns (
  id INTEGER PRIMARY KEY,
  project TEXT NOT NULL,
  conversation TEXT NOT NULL,
  session TEXT,
  origin TEXT NOT NULL,
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  first_seen INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'live',
  superseded_by INTEGER,
  ended_reason TEXT,
  ended_at INTEGER
);
CREATE INDEX IF NOT EXISTS concerns_live ON concerns (project, state, conversation);
CREATE INDEX IF NOT EXISTS concerns_seen ON concerns (project, state, last_seen);
CREATE TABLE IF NOT EXISTS concern_refs (
  concern_id INTEGER NOT NULL REFERENCES concerns (id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  uri TEXT NOT NULL,
  PRIMARY KEY (concern_id, kind, uri)
);
CREATE INDEX IF NOT EXISTS concern_refs_uri ON concern_refs (kind, uri);
CREATE TABLE IF NOT EXISTS concern_parties (
  concern_id INTEGER NOT NULL REFERENCES concerns (id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  name TEXT,
  claimed INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (concern_id, kind, id)
);
CREATE INDEX IF NOT EXISTS concern_parties_id ON concern_parties (kind, id);
CREATE TABLE IF NOT EXISTS concern_messages (
  concern_id INTEGER NOT NULL REFERENCES concerns (id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  message TEXT NOT NULL,
  PRIMARY KEY (concern_id, message)
);
CREATE TABLE IF NOT EXISTS conversations (
  project TEXT NOT NULL,
  conversation TEXT NOT NULL,
  last_active INTEGER NOT NULL,
  PRIMARY KEY (project, conversation)
);
CREATE VIRTUAL TABLE IF NOT EXISTS concern_text USING fts5 (
  text,
  tokenize = 'porter unicode61 remove_diacritics 2'
);
`;

interface ConcernRow {
  id: number;
  project: string;
  conversation: string;
  session: string | null;
  origin: string;
  kind: string;
  text: string;
  first_seen: number;
  last_seen: number;
  state: string;
  superseded_by: number | null;
  ended_reason: string | null;
  ended_at: number | null;
}

/** The words of a query as an FTS5 expression: each quoted, any of them. */
export function ftsQuery(texts: readonly string[]): string | undefined {
  const words = [...new Set(texts.flatMap(wordsOf))].slice(0, MAX_QUERY_WORDS);
  // Words are letters and digits only, so quoting them leaves no syntax of the user's.
  return words.length === 0 ? undefined : words.map((word) => `"${word}"`).join(" OR ");
}

/** Every directory above a path: `a/b/c` gives `a`, `a/b`. */
function ancestors(uri: string): string[] {
  const parts = uri.split("/");
  return parts.slice(1).map((_, index) => parts.slice(0, index + 1).join("/"));
}

/** What a read of live concerns filters on. */
export interface LiveFilter {
  conversation?: string;
  kind?: string;
  party?: PartyFilter;
  since?: number;
}

/** A party of live concerns, with how many and when last seen. */
export interface PartyCount {
  party: Party;
  count: number;
  lastSeen: number;
}

/** The WHERE of a read of live concerns (`c`), with its parameters. */
function liveWhere(
  project: string,
  filter: LiveFilter,
): { where: string; params: SQLInputValue[] } {
  const where = ["c.project = ?", "c.state = 'live'"];
  const params: SQLInputValue[] = [project];
  if (filter.since !== undefined) {
    where.push("c.last_seen >= ?");
    params.push(filter.since);
  }
  if (filter.conversation !== undefined) {
    where.push("c.conversation = ?");
    params.push(filter.conversation);
  }
  if (filter.kind !== undefined) {
    where.push("c.kind = ?");
    params.push(filter.kind);
  }
  if (filter.party !== undefined) {
    where.push(
      "EXISTS (SELECT 1 FROM concern_parties q WHERE q.concern_id = c.id AND q.kind = ? AND q.id = ?)",
    );
    params.push(filter.party.kind, filter.party.id);
  }
  return { where: where.join(" AND "), params };
}

export class Registry {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
    const version = (db.prepare("PRAGMA user_version").get() as { user_version: number })
      .user_version;
    if (version > SCHEMA_VERSION) {
      throw new Error(
        `the knowledge registry was written by a newer version (schema ${version}); this one knows ${SCHEMA_VERSION}`,
      );
    }
    db.exec("PRAGMA foreign_keys = ON");
    db.exec(SCHEMA);
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  }

  /** Registers a concern, live. */
  add(entry: NewConcern): ConcernRecord {
    const { concern } = entry;
    const result = this.#db
      .prepare(
        `INSERT INTO concerns (project, conversation, session, origin, kind, text, first_seen, last_seen)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        entry.project,
        entry.conversation,
        entry.session ?? null,
        entry.origin,
        concern.kind,
        concern.text,
        entry.at,
        entry.at,
      );
    const id = Number(result.lastInsertRowid);
    this.#db.prepare("INSERT INTO concern_text (rowid, text) VALUES (?, ?)").run(id, concern.text);
    const insertRef = this.#db.prepare(
      "INSERT OR IGNORE INTO concern_refs (concern_id, kind, uri) VALUES (?, ?, ?)",
    );
    for (const reference of concern.references ?? []) {
      insertRef.run(id, reference.kind, reference.uri);
    }
    this.addParties(id, entry.parties ?? []);
    this.#addMessages(id, entry.messages ?? []);
    return this.get(id) as ConcernRecord;
  }

  /** Registers a concern that replaces a live one: the old one is superseded by it. */
  supersede(oldId: number, entry: NewConcern): ConcernRecord | undefined {
    const old = this.get(oldId);
    if (old === undefined || old.state !== "live" || old.project !== entry.project) {
      return undefined;
    }
    const added = this.add(entry);
    this.#db
      .prepare(
        "UPDATE concerns SET state = 'superseded', superseded_by = ?, ended_at = ? WHERE id = ?",
      )
      .run(added.id, entry.at, oldId);
    return added;
  }

  /** Ends a live concern, saying why. False when it is not live. */
  end(id: number, reason: string, at: number): boolean {
    const result = this.#db
      .prepare(
        "UPDATE concerns SET state = 'ended', ended_reason = ?, ended_at = ? WHERE id = ? AND state = 'live'",
      )
      .run(reason, at, id);
    return Number(result.changes) > 0;
  }

  /**
   * Seen again: its last seen time, and the messages and parties it was seen
   * with. Seen in an older message (history read back), its first seen time
   * moves back too.
   */
  touch(
    id: number,
    seen: { at: number; messages?: readonly string[]; parties?: readonly Party[] },
  ): void {
    this.#db
      .prepare(
        "UPDATE concerns SET last_seen = MAX(last_seen, ?), first_seen = MIN(first_seen, ?) WHERE id = ?",
      )
      .run(seen.at, seen.at, id);
    this.#addMessages(id, seen.messages ?? []);
    this.addParties(id, seen.parties ?? []);
  }

  /**
   * Adds parties (up to {@link MAX_PARTIES} per concern). An observed party
   * replaces a claimed one; a claim never weakens an observation.
   */
  addParties(id: number, parties: readonly Party[]): void {
    if (parties.length === 0) {
      return;
    }
    const count = this.#db.prepare(
      "SELECT COUNT(*) AS n FROM concern_parties WHERE concern_id = ?",
    );
    const existing = this.#db.prepare(
      "SELECT claimed FROM concern_parties WHERE concern_id = ? AND kind = ? AND id = ?",
    );
    const insert = this.#db.prepare(
      "INSERT INTO concern_parties (concern_id, kind, id, name, claimed) VALUES (?, ?, ?, ?, ?)",
    );
    const update = this.#db.prepare(
      `UPDATE concern_parties SET name = COALESCE(?, name), claimed = MIN(claimed, ?)
       WHERE concern_id = ? AND kind = ? AND id = ?`,
    );
    for (const party of parties) {
      const claimed = party.claimed === true ? 1 : 0;
      const had = existing.get(id, party.kind, party.id);
      if (had !== undefined) {
        update.run(party.name ?? null, claimed, id, party.kind, party.id);
        continue;
      }
      if ((count.get(id) as { n: number }).n >= MAX_PARTIES) {
        continue;
      }
      insert.run(id, party.kind, party.id, party.name ?? null, claimed);
    }
  }

  #addMessages(id: number, messages: readonly string[]): void {
    if (messages.length === 0) {
      return;
    }
    const next = this.#db.prepare(
      "SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM concern_messages WHERE concern_id = ?",
    );
    const insert = this.#db.prepare(
      "INSERT OR IGNORE INTO concern_messages (concern_id, seq, message) VALUES (?, ?, ?)",
    );
    for (const message of messages) {
      insert.run(id, (next.get(id) as { seq: number }).seq, message);
    }
    this.#db
      .prepare(
        `DELETE FROM concern_messages WHERE concern_id = ? AND seq <= (
           SELECT MAX(seq) - ? FROM concern_messages WHERE concern_id = ?)`,
      )
      .run(id, MAX_MESSAGES, id);
  }

  /** The live concerns drawn from a message (by the caller's id for it). */
  liveFrom(message: string): ConcernRecord[] {
    const rows = this.#db
      .prepare(
        `SELECT c.* FROM concerns c JOIN concern_messages m ON m.concern_id = c.id
         WHERE m.message = ? AND c.state = 'live' ORDER BY c.id`,
      )
      .all(message) as unknown as ConcernRow[];
    return rows.map((row) => this.#record(row));
  }

  get(id: number): ConcernRecord | undefined {
    const row = this.#db.prepare("SELECT * FROM concerns WHERE id = ?").get(id) as
      | ConcernRow
      | undefined;
    return row === undefined ? undefined : this.#record(row);
  }

  #record(row: ConcernRow): ConcernRecord {
    const references = (
      this.#db
        .prepare("SELECT kind, uri FROM concern_refs WHERE concern_id = ? ORDER BY rowid")
        .all(row.id) as { kind: string; uri: string }[]
    ).map((ref) => ({ kind: ref.kind as ReferenceKind, uri: ref.uri }));
    const parties = (
      this.#db
        .prepare(
          "SELECT kind, id, name, claimed FROM concern_parties WHERE concern_id = ? ORDER BY rowid",
        )
        .all(row.id) as { kind: string; id: string; name: string | null; claimed: number }[]
    ).map((party) => ({
      kind: party.kind,
      id: party.id,
      ...(party.name !== null && { name: party.name }),
      ...(party.claimed === 1 && { claimed: true }),
    }));
    const messages = (
      this.#db
        .prepare("SELECT message FROM concern_messages WHERE concern_id = ? ORDER BY seq")
        .all(row.id) as { message: string }[]
    ).map((entry) => entry.message);
    return {
      id: row.id,
      project: row.project,
      conversation: row.conversation,
      ...(row.session !== null && { session: row.session }),
      origin: row.origin as Origin,
      concern: {
        kind: row.kind,
        text: row.text,
        ...(references.length > 0 && { references }),
      },
      parties,
      firstSeen: row.first_seen,
      lastSeen: row.last_seen,
      messages,
      state: row.state as ConcernState,
      ...(row.superseded_by !== null && { supersededBy: row.superseded_by }),
      ...(row.ended_reason !== null && { endedReason: row.ended_reason }),
      ...(row.ended_at !== null && { endedAt: row.ended_at }),
    };
  }

  /**
   * A project's live concerns, the latest seen first: of one conversation,
   * one kind, with one party, or seen since a time, when asked.
   */
  live(
    project: string,
    filter: LiveFilter & { limit?: number; offset?: number } = {},
  ): ConcernRecord[] {
    const { where, params } = liveWhere(project, filter);
    params.push(filter.limit ?? 1000, filter.offset ?? 0);
    const rows = this.#db
      .prepare(
        `SELECT c.* FROM concerns c WHERE ${where} ORDER BY c.last_seen DESC, c.id DESC LIMIT ? OFFSET ?`,
      )
      .all(...params) as unknown as ConcernRow[];
    return rows.map((row) => this.#record(row));
  }

  /** How many live concerns {@link live} would list without a limit. */
  countLive(project: string, filter: LiveFilter = {}): number {
    const { where, params } = liveWhere(project, filter);
    return (
      this.#db.prepare(`SELECT COUNT(*) AS n FROM concerns c WHERE ${where}`).get(...params) as {
        n: number;
      }
    ).n;
  }

  /**
   * The parties of a project's live concerns (of one kind, seen since a time,
   * when asked), each with how many it is in and the latest last seen of
   * them, the most recent first: one pass over the live concerns by the
   * (project, state, last_seen) index, each party by its key. The name is the
   * one on its latest concern.
   */
  liveParties(
    project: string,
    filter: Omit<LiveFilter, "party" | "conversation"> & { limit?: number; offset?: number } = {},
  ): PartyCount[] {
    const { where, params } = liveWhere(project, filter);
    params.push(filter.limit ?? 1000, filter.offset ?? 0);
    const rows = this.#db
      .prepare(
        `SELECT p.kind AS kind, p.id AS id, p.name AS name, MAX(c.last_seen) AS last_seen, COUNT(*) AS n
         FROM concerns c JOIN concern_parties p ON p.concern_id = c.id
         WHERE ${where}
         GROUP BY p.kind, p.id
         ORDER BY last_seen DESC, p.kind, p.id LIMIT ? OFFSET ?`,
      )
      .all(...params) as {
      kind: string;
      id: string;
      name: string | null;
      last_seen: number;
      n: number;
    }[];
    return rows.map((row) => ({
      party: { kind: row.kind, id: row.id, ...(row.name !== null && { name: row.name }) },
      count: row.n,
      lastSeen: row.last_seen,
    }));
  }

  /** The kinds of a project's live concerns (with a party, seen since a time), with their counts, the most first. */
  liveKinds(
    project: string,
    filter: Omit<LiveFilter, "kind" | "conversation"> = {},
  ): { kind: string; count: number }[] {
    const { where, params } = liveWhere(project, filter);
    return (
      this.#db
        .prepare(
          `SELECT c.kind AS kind, COUNT(*) AS n FROM concerns c WHERE ${where}
           GROUP BY c.kind ORDER BY n DESC, c.kind`,
        )
        .all(...params) as { kind: string; n: number }[]
    ).map((row) => ({ kind: row.kind, count: row.n }));
  }

  /**
   * Discovery: the project's live concerns that match the query, best first,
   * each with its evidence. With `party`, only concerns that party is in;
   * with `since`, only those seen since then. `exclude` leaves out concerns by
   * id (the asker's own, say). `sort: "recent"` puts the latest seen first
   * instead of the best.
   */
  find(
    project: string,
    query: Query,
    options: {
      party?: PartyFilter;
      since?: number;
      sort?: FindSort;
      limit?: number;
      exclude?: ReadonlySet<number>;
    } = {},
  ): Match[] {
    const candidates = new Map<number, number | undefined>();
    // Filtered in each index's query, so old concerns don't use up its candidates.
    const since = options.since ?? Number.MIN_SAFE_INTEGER;
    const fts = ftsQuery(query.concerns.map((concern) => concern.text));
    if (fts !== undefined) {
      const rows = this.#db
        .prepare(
          `SELECT c.id AS id, bm25(concern_text) AS rank FROM concern_text
           JOIN concerns c ON c.id = concern_text.rowid
           WHERE concern_text MATCH ? AND c.project = ? AND c.state = 'live' AND c.last_seen >= ?
           ORDER BY rank LIMIT ?`,
        )
        .all(fts, project, since, CANDIDATES) as { id: number; rank: number }[];
      for (const row of rows) {
        candidates.set(row.id, row.rank);
      }
    }
    const byRef = this.#db.prepare(
      `SELECT r.concern_id AS id FROM concern_refs r JOIN concerns c ON c.id = r.concern_id
       WHERE r.kind = ? AND r.uri = ? AND c.project = ? AND c.state = 'live' AND c.last_seen >= ?
       LIMIT ?`,
    );
    const under = this.#db.prepare(
      `SELECT r.concern_id AS id FROM concern_refs r JOIN concerns c ON c.id = r.concern_id
       WHERE r.kind IN ('file', 'directory', 'document') AND substr(r.uri, 1, ?) = ?
         AND c.project = ? AND c.state = 'live' AND c.last_seen >= ? LIMIT ?`,
    );
    const note = (rows: unknown[]) => {
      for (const row of rows as { id: number }[]) {
        if (!candidates.has(row.id)) {
          candidates.set(row.id, undefined);
        }
      }
    };
    for (const concern of query.concerns) {
      for (const reference of concern.references ?? []) {
        note(byRef.all(reference.kind, reference.uri, project, since, CANDIDATES));
        if (reference.kind === "directory") {
          const prefix = `${reference.uri}/`;
          note(under.all(prefix.length, prefix, project, since, CANDIDATES));
        }
        if (
          reference.kind === "file" ||
          reference.kind === "directory" ||
          reference.kind === "document"
        ) {
          for (const above of ancestors(reference.uri)) {
            note(byRef.all("directory", above, project, since, CANDIDATES));
          }
        }
      }
    }
    const byParty = this.#db.prepare(
      `SELECT p.concern_id AS id FROM concern_parties p JOIN concerns c ON c.id = p.concern_id
       WHERE p.kind = ? AND p.id = ? AND c.project = ? AND c.state = 'live' AND c.last_seen >= ?
       ORDER BY c.last_seen DESC LIMIT ?`,
    );
    for (const party of query.parties ?? []) {
      note(byParty.all(party.kind, party.id, project, since, CANDIDATES));
    }
    if (options.party !== undefined) {
      note(byParty.all(options.party.kind, options.party.id, project, since, CANDIDATES));
    }
    const filterKey = options.party === undefined ? undefined : partyKey(options.party);
    const matches: Match[] = [];
    for (const [id, rank] of candidates) {
      if (options.exclude?.has(id) === true) {
        continue;
      }
      const record = this.get(id);
      if (record === undefined) {
        continue;
      }
      if (
        filterKey !== undefined &&
        !record.parties.some((party) => partyKey(party) === filterKey)
      ) {
        continue;
      }
      const candidate: Candidate = {
        kind: record.concern.kind,
        text: record.concern.text,
        references: record.concern.references ?? [],
        parties: record.parties,
        ...(rank !== undefined && { textRank: rank }),
      };
      const scored = score(query, candidate);
      // A party filter alone (no query) lists what the party is in.
      if (scored.score > 0 || (filterKey !== undefined && query.concerns.length === 0)) {
        matches.push({ record, score: scored.score, evidence: scored.evidence });
      }
    }
    const recent = (a: Match, b: Match) =>
      b.record.lastSeen - a.record.lastSeen || b.record.id - a.record.id;
    matches.sort(options.sort === "recent" ? recent : (a, b) => b.score - a.score || recent(a, b));
    return matches.slice(0, options.limit ?? 20);
  }

  /**
   * The full-text rank (FTS5's bm25, lower is better) of one concern's text
   * for a query's texts, as {@link find} gives its candidates; undefined when
   * the text doesn't match.
   */
  textRank(id: number, texts: readonly string[]): number | undefined {
    const fts = ftsQuery(texts);
    if (fts === undefined) {
      return undefined;
    }
    const row = this.#db
      .prepare(
        "SELECT bm25(concern_text) AS rank FROM concern_text WHERE concern_text MATCH ? AND rowid = ?",
      )
      .get(fts, id) as { rank: number } | undefined;
    return row?.rank;
  }

  /** Ends the live concerns of these kinds in a conversation (it closed). */
  endConversation(
    project: string,
    conversation: string,
    kinds: readonly string[],
    reason: string,
    at: number,
  ): number {
    if (kinds.length === 0) {
      return 0;
    }
    const result = this.#db
      .prepare(
        `UPDATE concerns SET state = 'ended', ended_reason = ?, ended_at = ?
         WHERE project = ? AND conversation = ? AND state = 'live'
           AND kind IN (${kinds.map(() => "?").join(", ")})`,
      )
      .run(reason, at, project, conversation, ...kinds);
    return Number(result.changes);
  }

  /** When the earliest concern was first seen (any project), if there is one. */
  earliest(): number | undefined {
    const row = this.#db.prepare("SELECT MIN(first_seen) AS at FROM concerns").get() as {
      at: number | null;
    };
    return row.at ?? undefined;
  }

  /** A conversation was active (a message in it, a batch extracted). */
  active(project: string, conversation: string, at: number): void {
    this.#db
      .prepare(
        `INSERT INTO conversations (project, conversation, last_active) VALUES (?, ?, ?)
         ON CONFLICT (project, conversation) DO UPDATE SET last_active = MAX(last_active, excluded.last_active)`,
      )
      .run(project, conversation, at);
  }

  /** Ends the live concerns of a kind first seen before a time (their age is past). */
  endOlder(project: string, kind: string, before: number, reason: string, at: number): number {
    const result = this.#db
      .prepare(
        `UPDATE concerns SET state = 'ended', ended_reason = ?, ended_at = ?
         WHERE project = ? AND kind = ? AND state = 'live' AND first_seen < ?`,
      )
      .run(reason, at, project, kind, before);
    return Number(result.changes);
  }

  /**
   * Ends the live concerns of a kind last seen before a time (their kind's
   * `max-age` is past).
   */
  endUnseen(project: string, kind: string, before: number, reason: string, at: number): number {
    const result = this.#db
      .prepare(
        `UPDATE concerns SET state = 'ended', ended_reason = ?, ended_at = ?
         WHERE project = ? AND state = 'live' AND last_seen < ? AND kind = ?`,
      )
      .run(reason, at, project, before, kind);
    return Number(result.changes);
  }

  /**
   * Ends the live concerns of these kinds in the conversations idle since a
   * time (no activity noted since, nor any concern of theirs seen since).
   */
  endIdle(
    project: string,
    kinds: readonly string[],
    before: number,
    reason: string,
    at: number,
  ): number {
    if (kinds.length === 0) {
      return 0;
    }
    const result = this.#db
      .prepare(
        `UPDATE concerns SET state = 'ended', ended_reason = ?, ended_at = ?
         WHERE project = ? AND state = 'live' AND kind IN (${kinds.map(() => "?").join(", ")})
           AND NOT EXISTS (SELECT 1 FROM conversations v WHERE v.project = concerns.project
             AND v.conversation = concerns.conversation AND v.last_active >= ?)
           AND NOT EXISTS (SELECT 1 FROM concerns o WHERE o.project = concerns.project
             AND o.conversation = concerns.conversation AND o.last_seen >= ?)`,
      )
      .run(reason, at, project, ...kinds, before, before);
    return Number(result.changes);
  }

  /** Forgets concerns that ended (or were superseded) before a time; how many. */
  prune(endedBefore: number): number {
    const ids = this.#db
      .prepare("SELECT id FROM concerns WHERE state != 'live' AND ended_at < ?")
      .all(endedBefore) as { id: number }[];
    const remove = this.#db.prepare("DELETE FROM concerns WHERE id = ?");
    const removeText = this.#db.prepare("DELETE FROM concern_text WHERE rowid = ?");
    for (const { id } of ids) {
      removeText.run(id);
      remove.run(id);
    }
    // Conversations quiet as long, with nothing left in them, are forgotten too.
    this.#db
      .prepare(
        `DELETE FROM conversations WHERE last_active < ? AND NOT EXISTS (
           SELECT 1 FROM concerns c WHERE c.project = conversations.project
             AND c.conversation = conversations.conversation)`,
      )
      .run(endedBefore);
    return ids.length;
  }

  /** How many concerns a project has, by state. */
  counts(project?: string): Record<ConcernState, number> {
    const rows = (
      project === undefined
        ? this.#db.prepare("SELECT state, COUNT(*) AS n FROM concerns GROUP BY state").all()
        : this.#db
            .prepare("SELECT state, COUNT(*) AS n FROM concerns WHERE project = ? GROUP BY state")
            .all(project)
    ) as { state: ConcernState; n: number }[];
    const counts: Record<ConcernState, number> = { live: 0, superseded: 0, ended: 0 };
    for (const row of rows) {
      counts[row.state] = row.n;
    }
    return counts;
  }

  /** How many concerns of each of these kinds a project has, by state (every kind named, zeros too). */
  kindCounts(project: string, kinds: readonly string[]): Map<string, Record<ConcernState, number>> {
    const counts = new Map<string, Record<ConcernState, number>>(
      kinds.map((kind) => [kind, { live: 0, superseded: 0, ended: 0 }]),
    );
    if (kinds.length === 0) {
      return counts;
    }
    const rows = this.#db
      .prepare(
        `SELECT kind, state, COUNT(*) AS n FROM concerns
         WHERE project = ? AND kind IN (${kinds.map(() => "?").join(", ")})
         GROUP BY kind, state`,
      )
      .all(project, ...kinds) as { kind: string; state: ConcernState; n: number }[];
    for (const row of rows) {
      const entry = counts.get(row.kind);
      if (entry !== undefined) {
        entry[row.state] = row.n;
      }
    }
    return counts;
  }

  /**
   * Moves a project's concerns of these kinds to another kind, in every state
   * (live, ended, superseded), so their history reads under the new kind; how many.
   */
  renameKinds(project: string, from: readonly string[], to: string): number {
    if (from.length === 0) {
      return 0;
    }
    const result = this.#db
      .prepare(
        `UPDATE concerns SET kind = ?
         WHERE project = ? AND kind IN (${from.map(() => "?").join(", ")})`,
      )
      .run(to, project, ...from);
    return Number(result.changes);
  }

  /** Runs several changes as one. */
  transaction<T>(run: () => T): T {
    this.#db.exec("BEGIN");
    try {
      const result = run();
      this.#db.exec("COMMIT");
      return result;
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }
}

export type { Reference };
