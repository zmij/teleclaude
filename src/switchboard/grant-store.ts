import type { DatabaseSync } from "node:sqlite";
import { type GrantSubject, subjectKey, subjectOfKey } from "../shared/grants.js";

/**
 * Schema 70: the per-user grants and denials the owner gave from prompts
 * (docs/design/model-tools.md#grants-and-denials), one per subject and
 * capability: whom it is for (`subject`: `person:<id>`, `timer:<id>` or
 * `watch:<watch>`, with the person behind a timer or a watch where known),
 * allow or deny, when, and where the prompt came from (a session or an app,
 * by name). Kept until the owner revokes it.
 */
export const GRANTS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS grants (
    subject     TEXT    NOT NULL,
    capability  TEXT    NOT NULL,
    verdict     TEXT    NOT NULL,   -- allow | deny
    person      INTEGER,            -- the person behind a timer or a watch, when known
    given_at    INTEGER NOT NULL,   -- ms since epoch
    source_kind TEXT    NOT NULL,   -- session | app
    source      TEXT    NOT NULL,   -- the session's name, or the app's id
    PRIMARY KEY (subject, capability)
  );
`;

export type GrantVerdict = "allow" | "deny";

/** Where a prompt came from: a session (by name) or an app (by id). */
export interface GrantSource {
  kind: "session" | "app";
  name: string;
}

/** A stored grant or denial. */
export interface StoredGrant {
  subject: GrantSubject;
  capability: string;
  verdict: GrantVerdict;
  givenAt: number;
  source: GrantSource;
}

interface GrantRow {
  subject: string;
  capability: string;
  verdict: string;
  person: number | null;
  given_at: number;
  source_kind: string;
  source: string;
}

function rowOf(row: GrantRow): StoredGrant | undefined {
  const subject = subjectOfKey(row.subject, row.person ?? undefined);
  if (
    subject === undefined ||
    (row.verdict !== "allow" && row.verdict !== "deny") ||
    (row.source_kind !== "session" && row.source_kind !== "app")
  ) {
    return undefined;
  }
  return {
    subject,
    capability: row.capability,
    verdict: row.verdict,
    givenAt: row.given_at,
    source: { kind: row.source_kind, name: row.source },
  };
}

export class GrantStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  /** The grant or denial for a subject and capability, if the owner gave one. */
  get(subject: GrantSubject, capability: string): StoredGrant | undefined {
    const row = this.#db
      .prepare("SELECT * FROM grants WHERE subject = ? AND capability = ?")
      .get(subjectKey(subject), capability) as GrantRow | undefined;
    return row === undefined ? undefined : rowOf(row);
  }

  /** Keeps a grant or a denial, replacing what the subject had for the capability. */
  put(grant: StoredGrant): void {
    const person = grant.subject.kind === "person" ? null : (grant.subject.person ?? null);
    this.#db
      .prepare(
        `INSERT OR REPLACE INTO grants (subject, capability, verdict, person, given_at, source_kind, source)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        subjectKey(grant.subject),
        grant.capability,
        grant.verdict,
        person,
        grant.givenAt,
        grant.source.kind,
        grant.source.name,
      );
  }

  /** Every grant and denial, by capability, then the latest first. */
  list(): StoredGrant[] {
    const rows = this.#db
      .prepare("SELECT * FROM grants ORDER BY capability, given_at DESC, subject")
      .all() as unknown as GrantRow[];
    return rows.flatMap((row) => rowOf(row) ?? []);
  }

  /** Revokes a grant or a denial; whether there was one. */
  revoke(subject: GrantSubject, capability: string): boolean {
    const result = this.#db
      .prepare("DELETE FROM grants WHERE subject = ? AND capability = ?")
      .run(subjectKey(subject), capability);
    return Number(result.changes) > 0;
  }
}
