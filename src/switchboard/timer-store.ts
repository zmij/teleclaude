import type { DatabaseSync } from "node:sqlite";
import type { WorkAttribution } from "../shared/session-trust.js";
import type { TimerDo } from "../shared/timers.js";

/**
 * Schema 62: the timers sessions and programs set (docs/timers.md), kept until they fire
 * (a one-shot) or are cancelled (a recurring one). Each row is the setter's
 * key, the optional name it gave (unique per setter: setting it again
 * replaces the timer), when it fires next, and the rest as JSON (`spec`):
 * who set it, when, its note, its route and its action, so later kinds of timers need
 * no new columns.
 */
export const TIMERS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS timers (
    id        TEXT PRIMARY KEY,
    setter    TEXT NOT NULL,     -- whose it is: session:<identity>, code:command|job:<name>
    name      TEXT,              -- unique per setter, when given
    due       INTEGER NOT NULL,  -- ms since epoch: when it fires next
    set_at    INTEGER NOT NULL,
    fired_at  INTEGER,           -- when a recurring one last fired
    spec      TEXT NOT NULL      -- JSON: TimerSpec
  );
  CREATE UNIQUE INDEX IF NOT EXISTS timers_by_name ON timers (setter, name) WHERE name IS NOT NULL;
  CREATE INDEX IF NOT EXISTS timers_by_due ON timers (due);
`;

/** Who set a timer: a session, by its identity, or a program of the owner's. */
export type TimerSetter = SessionTimerSetter | CodeTimerSetter;

export interface SessionTimerSetter {
  kind: "session";
  identity: string;
  /** Its name when it set the timer, for listings and the fired event. */
  name: string;
  /** A sandbox session's profile and creator: its rights are checked again when the timer fires. */
  sandbox?: { profile: string; creator?: number };
}

/**
 * A code command or a scheduled job (docs/timers.md#timers-in-code), by its
 * name: when its timer fires, it runs again (kind timer), in the chat (and
 * topic) of the run that set it, or for the inline card it was set from.
 */
export interface CodeTimerSetter {
  kind: "code";
  program: "command" | "job";
  name: string;
  /** The run's chat (0 for a run of an inline card, which has none). */
  chatId: number;
  threadId?: number;
  /**
   * Set from a run of an inline card (docs/inline.md#timers-on-a-card): the
   * card. Its timer run has no chat; it may edit this card and no other.
   */
  card?: CodeTimerCard;
}

/** The inline card a program's timer was set from, kept with the timer (in its JSON). */
export interface CodeTimerCard {
  inlineMessageId: string;
  /** Who posted it: new buttons the timer run puts on it are theirs. */
  poster: number;
  /** The inline result it was posted from, when known. */
  result?: string;
}

/** Where a timer's event goes, resolved when it was set (unset: its setter). */
export type TimerRoute =
  | { kind: "session"; identity: string; name: string }
  | { kind: "role"; role: string };

export interface TimerSpec {
  by: TimerSetter;
  when: { at: number } | { cron: string; timezone?: string };
  note?: string;
  route?: TimerRoute;
  /** An action timer's action, its chat filled in when it was set. */
  do?: TimerDo;
  /** What a program kept with its timer (JSON). */
  data?: unknown;
  /**
   * Whom its setter (a session) worked for when it set it
   * (docs/design/model-tools.md#whom-a-call-is-for): its fires' work is that.
   */
  for?: WorkAttribution;
}

export interface TimerRecord {
  id: string;
  /** The setter's key ({@link setterKey}): whose timer it is. */
  setter: string;
  name?: string;
  due: number;
  setAt: number;
  firedAt?: number;
  spec: TimerSpec;
}

/** The key a setter's timers are kept under. */
export function setterKey(setter: TimerSetter): string {
  return setter.kind === "session"
    ? `session:${setter.identity}`
    : `code:${setter.program}:${setter.name}`;
}

interface TimerRow {
  id: string;
  setter: string;
  name: string | null;
  due: number;
  set_at: number;
  fired_at: number | null;
  spec: string;
}

function recordOf(row: TimerRow): TimerRecord {
  return {
    id: row.id,
    setter: row.setter,
    ...(row.name !== null && { name: row.name }),
    due: row.due,
    setAt: row.set_at,
    ...(row.fired_at !== null && { firedAt: row.fired_at }),
    spec: JSON.parse(row.spec) as TimerSpec,
  };
}

const COLUMNS = "id, setter, name, due, set_at, fired_at, spec";

export class TimerStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  /**
   * Keeps a timer; one of the same setter with the same name is replaced.
   * Returns the timer it replaced, if any.
   */
  put(timer: TimerRecord): TimerRecord | undefined {
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      const replaced = timer.name === undefined ? undefined : this.named(timer.setter, timer.name);
      if (replaced !== undefined) {
        this.#db.prepare("DELETE FROM timers WHERE id = ?").run(replaced.id);
      }
      this.#db
        .prepare(`INSERT INTO timers (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(
          timer.id,
          timer.setter,
          timer.name ?? null,
          timer.due,
          timer.setAt,
          timer.firedAt ?? null,
          JSON.stringify(timer.spec),
        );
      this.#db.exec("COMMIT");
      return replaced;
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }

  get(id: string): TimerRecord | undefined {
    const row = this.#db.prepare(`SELECT ${COLUMNS} FROM timers WHERE id = ?`).get(id) as
      | TimerRow
      | undefined;
    return row === undefined ? undefined : recordOf(row);
  }

  /** A setter's timer by the name it gave. */
  named(setter: string, name: string): TimerRecord | undefined {
    const row = this.#db
      .prepare(`SELECT ${COLUMNS} FROM timers WHERE setter = ? AND name = ?`)
      .get(setter, name) as TimerRow | undefined;
    return row === undefined ? undefined : recordOf(row);
  }

  /** A setter's timers (no setter: all), the soonest first. */
  list(setter?: string): TimerRecord[] {
    const rows = (setter === undefined
      ? this.#db.prepare(`SELECT ${COLUMNS} FROM timers ORDER BY due, id`).all()
      : this.#db
          .prepare(`SELECT ${COLUMNS} FROM timers WHERE setter = ? ORDER BY due, id`)
          .all(setter)) as unknown as TimerRow[];
    return rows.map(recordOf);
  }

  /** The timers due at `now` or before, the earliest first. */
  due(now: number): TimerRecord[] {
    const rows = this.#db
      .prepare(`SELECT ${COLUMNS} FROM timers WHERE due <= ? ORDER BY due, id`)
      .all(now) as unknown as TimerRow[];
    return rows.map(recordOf);
  }

  /** When the soonest timer fires; undefined with none. */
  next(): number | undefined {
    const row = this.#db.prepare("SELECT MIN(due) AS due FROM timers").get() as {
      due: number | null;
    };
    return row.due ?? undefined;
  }

  count(): number {
    const row = this.#db.prepare("SELECT COUNT(*) AS n FROM timers").get() as { n: number };
    return row.n;
  }

  /** Removes a timer; whether there was one. */
  remove(id: string): boolean {
    return this.#db.prepare("DELETE FROM timers WHERE id = ?").run(id).changes > 0;
  }

  /** A recurring timer fired at `firedAt`: it fires next at `due`. */
  advance(id: string, due: number, firedAt: number): void {
    this.#db.prepare("UPDATE timers SET due = ?, fired_at = ? WHERE id = ?").run(due, firedAt, id);
  }
}
