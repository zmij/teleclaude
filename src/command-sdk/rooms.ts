/**
 * Rooms for a Mini App's server code (docs/apps.md#rooms,
 * docs/design/app-rooms.md#rooms-the-mini-app-sdk): a set of people the
 * app's code names, kept in the app's own database (`tc.db()`, tables
 * `tc_rooms` and `tc_room_members`), and joined through the switchboard's
 * relay with a ticket the run asks for. The switchboard holds no room: it
 * learns, one admission at a time, that the app's code admitted this person
 * to this group (the room's name).
 */
import type { DatabaseSync } from "node:sqlite";

/** A room's name, also its relay group's: 1-64 of a-z, 0-9 and `-`. */
export const ROOM_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;

export interface Room {
  name: string;
  /** Telegram user ids. */
  members: number[];
  meta: unknown;
  /** When it expires (ms since the epoch), or null: never. */
  expires: number | null;
  createdAt: number;
  createdBy: number | null;
}

/** A person's open pages in a room, as the relay sees them. */
export interface RoomPresence {
  user: number;
  conns: string[];
  since: number;
}

export interface RoomView extends Room {
  connected: RoomPresence[];
}

/** What the join route answers a member: the page library opens the socket with it. */
export interface RoomJoin {
  room: string;
  members: number[];
  meta: unknown;
  ticket: string;
  expiresAt: number;
}

export interface RoomOptions {
  members?: number[];
  meta?: unknown;
  /** A duration ("30m", "2h", "7d") or milliseconds; none: the room never expires. */
  expires?: string | number | null;
}

/** A refusal: `code` and the status the join route answers it with. */
export class RoomError extends Error {
  override name = "RoomError";
  constructor(
    readonly code: "no_room" | "exists" | "not_member" | "bad_request",
    message: string,
  ) {
    super(message);
  }
  get status(): 400 | 403 | 404 | 422 {
    return this.code === "no_room"
      ? 404
      : this.code === "not_member"
        ? 403
        : this.code === "exists"
          ? 422
          : 400;
  }
}

export interface Rooms {
  /** Opens a room naming its members (none: add them later). Refused when the name is taken. */
  create(name: string, options?: RoomOptions): Room;
  /** Adds members. */
  add(name: string, users: number[]): Promise<Room>;
  /** Removes members, and closes their pages' connections to the room. */
  remove(name: string, users: number[]): Promise<Room>;
  /** The room with who is connected, or undefined. */
  get(name: string): Promise<RoomView | undefined>;
  /** Every room, with who is connected: a lobby. */
  list(): Promise<RoomView[]>;
  /** The rooms a person (by default the run's) is a member of. */
  mine(user?: number): Promise<RoomView[]>;
  /** Changes a room's meta or expiry. */
  update(name: string, change: { meta?: unknown; expires?: string | number | null }): Room;
  /** A message to the room's pages as the app (`from: {app: true}`): all, one person's, or one connection. */
  send(name: string, data: unknown, target?: { to?: number; conn?: string }): Promise<number>;
  /** Closes the room: its pages' connections end with `evicted`. */
  close(name: string): Promise<boolean>;
  /**
   * The join route: a ticket for the run's person, when they are a member.
   * Anyone else gets the refusal as the route's answer (403 not_member, 404
   * no_room) and this resolves undefined, so `return tc.rooms.join(name)` answers either way.
   */
  join(name: string): Promise<RoomJoin | undefined>;
  /**
   * A ready-made rooms route for the page library: the page's body
   * `{op: "join", room}` or `{op: "mine"}` (what `app.rooms.join` and `app.rooms.mine` send).
   */
  serve(): Promise<unknown>;
}

/** What rooms need of the run. */
export interface RoomsHost {
  db: () => DatabaseSync;
  user: () => number | undefined;
  body: () => unknown;
  relay: (op: string, args: Record<string, unknown>) => Promise<unknown>;
  answer: (body: unknown, status: number) => Promise<void>;
  now?: () => number;
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS tc_rooms (
    name        TEXT    PRIMARY KEY,
    meta        TEXT,
    expires_at  INTEGER,
    created_at  INTEGER NOT NULL,
    created_by  INTEGER
  );
  CREATE TABLE IF NOT EXISTS tc_room_members (
    room      TEXT    NOT NULL,
    user      INTEGER NOT NULL,
    added_at  INTEGER NOT NULL,
    PRIMARY KEY (room, user)
  );
`;

const UNITS: Record<string, number> = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };

/** A duration as milliseconds: "30s", "15m", "2h", "7d", or a number of milliseconds. */
export function durationMs(value: string | number): number {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0) {
      throw new RoomError("bad_request", "expires must be a positive duration");
    }
    return value;
  }
  const match = /^(\d+)([smhd])$/.exec(value);
  if (match === null) {
    throw new RoomError("bad_request", 'expires must be a duration such as "30m", "2h" or "7d"');
  }
  return Number(match[1]) * (UNITS[match[2] as string] as number);
}

function checkName(name: unknown): string {
  if (typeof name !== "string" || !ROOM_NAME.test(name)) {
    throw new RoomError(
      "bad_request",
      "a room's name is 1-64 of a-z, 0-9 and -, starting with a letter or digit",
    );
  }
  return name;
}

function checkUsers(users: unknown): number[] {
  if (!Array.isArray(users) || users.some((user) => !Number.isSafeInteger(user) || user <= 0)) {
    throw new RoomError("bad_request", "members are Telegram user ids");
  }
  return [...new Set(users as number[])];
}

interface RoomRow {
  name: string;
  meta: string | null;
  expires_at: number | null;
  created_at: number;
  created_by: number | null;
}

/** Who is connected, per person, from the relay's connections of a group. */
function presenceOf(connections: { group: string; user: number; conn: string; since: number }[]) {
  const byGroup = new Map<string, Map<number, RoomPresence>>();
  for (const connection of connections) {
    let people = byGroup.get(connection.group);
    if (people === undefined) {
      people = new Map();
      byGroup.set(connection.group, people);
    }
    const seen = people.get(connection.user);
    if (seen === undefined) {
      people.set(connection.user, {
        user: connection.user,
        conns: [connection.conn],
        since: connection.since,
      });
    } else {
      seen.conns.push(connection.conn);
      seen.since = Math.min(seen.since, connection.since);
    }
  }
  return (group: string): RoomPresence[] => [...(byGroup.get(group)?.values() ?? [])];
}

export function roomsOf(host: RoomsHost): Rooms {
  const now = host.now ?? Date.now;
  let ready: DatabaseSync | undefined;
  const db = (): DatabaseSync => {
    const database = host.db();
    if (ready !== database) {
      database.exec(SCHEMA);
      ready = database;
    }
    return database;
  };
  /** Drops expired rooms; their names, so their connections can be closed. */
  const sweep = (): string[] => {
    const database = db();
    const expired = (
      database
        .prepare("SELECT name FROM tc_rooms WHERE expires_at IS NOT NULL AND expires_at <= ?")
        .all(now()) as { name: string }[]
    ).map((row) => row.name);
    for (const name of expired) {
      drop(name);
    }
    return expired;
  };
  const drop = (name: string): boolean => {
    const database = db();
    database.prepare("DELETE FROM tc_room_members WHERE room = ?").run(name);
    return Number(database.prepare("DELETE FROM tc_rooms WHERE name = ?").run(name).changes) > 0;
  };
  /** Closes the expired rooms' connections (best effort: the relay may have none). */
  const evictExpired = async (): Promise<void> => {
    for (const name of sweep()) {
      await host.relay("evict", { group: name }).catch(() => undefined);
    }
  };
  const read = (name: string): Room | undefined => {
    const database = db();
    const row = database.prepare("SELECT * FROM tc_rooms WHERE name = ?").get(name) as
      | RoomRow
      | undefined;
    if (row === undefined || (row.expires_at !== null && row.expires_at <= now())) {
      return undefined;
    }
    const members = (
      database
        .prepare("SELECT user FROM tc_room_members WHERE room = ? ORDER BY added_at, user")
        .all(name) as { user: number }[]
    ).map((member) => Number(member.user));
    return {
      name: row.name,
      members,
      meta: row.meta === null ? null : JSON.parse(row.meta),
      expires: row.expires_at === null ? null : Number(row.expires_at),
      createdAt: Number(row.created_at),
      createdBy: row.created_by === null ? null : Number(row.created_by),
    };
  };
  const need = (name: string): Room => {
    const room = read(checkName(name));
    if (room === undefined) {
      throw new RoomError("no_room", `there is no room ${name}`);
    }
    return room;
  };
  const expiryOf = (expires: string | number | null | undefined): number | null =>
    expires === undefined || expires === null ? null : now() + durationMs(expires);
  const connected = async (group?: string) => {
    const answer = (await host.relay("connections", group === undefined ? {} : { group })) as {
      connections: { group: string; user: number; conn: string; since: number }[];
    };
    return presenceOf(answer.connections);
  };
  const inTransaction = <T>(fn: () => T): T => {
    const database = db();
    database.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      database.exec("COMMIT");
      return result;
    } catch (error) {
      database.exec("ROLLBACK");
      throw error;
    }
  };
  const rooms: Rooms = {
    create(name, options = {}) {
      checkName(name);
      const members = checkUsers(options.members ?? []);
      const expires = expiryOf(options.expires);
      const meta = options.meta === undefined ? null : JSON.stringify(options.meta);
      sweep();
      return inTransaction(() => {
        const database = db();
        if (database.prepare("SELECT 1 FROM tc_rooms WHERE name = ?").get(name) !== undefined) {
          throw new RoomError("exists", `there is a room ${name} already`);
        }
        const at = now();
        database
          .prepare(
            "INSERT INTO tc_rooms (name, meta, expires_at, created_at, created_by) VALUES (?, ?, ?, ?, ?)",
          )
          .run(name, meta, expires, at, host.user() ?? null);
        const insert = database.prepare(
          "INSERT OR IGNORE INTO tc_room_members (room, user, added_at) VALUES (?, ?, ?)",
        );
        for (const user of members) {
          insert.run(name, user, at);
        }
        return read(name) as Room;
      });
    },
    async add(name, users) {
      const list = checkUsers(users);
      need(name);
      const insert = db().prepare(
        "INSERT OR IGNORE INTO tc_room_members (room, user, added_at) VALUES (?, ?, ?)",
      );
      for (const user of list) {
        insert.run(name, user, now());
      }
      return need(name);
    },
    async remove(name, users) {
      const list = checkUsers(users);
      need(name);
      const remove = db().prepare("DELETE FROM tc_room_members WHERE room = ? AND user = ?");
      for (const user of list) {
        remove.run(name, user);
      }
      for (const user of list) {
        await host.relay("evict", { group: name, user });
      }
      return need(name);
    },
    async get(name) {
      await evictExpired();
      const room = read(checkName(name));
      if (room === undefined) {
        return undefined;
      }
      return { ...room, connected: (await connected(name))(name) };
    },
    async list() {
      await evictExpired();
      const names = (
        db().prepare("SELECT name FROM tc_rooms ORDER BY created_at, name").all() as {
          name: string;
        }[]
      ).map((row) => row.name);
      const presence = await connected();
      return names
        .map((name) => read(name))
        .filter((room): room is Room => room !== undefined)
        .map((room) => ({ ...room, connected: presence(room.name) }));
    },
    async mine(user) {
      const who = user ?? host.user();
      if (who === undefined) {
        return [];
      }
      await evictExpired();
      const names = (
        db()
          .prepare(
            "SELECT m.room AS name FROM tc_room_members m JOIN tc_rooms r ON r.name = m.room WHERE m.user = ? ORDER BY r.created_at, m.room",
          )
          .all(who) as { name: string }[]
      ).map((row) => row.name);
      if (names.length === 0) {
        return [];
      }
      const presence = await connected();
      return names
        .map((name) => read(name))
        .filter((room): room is Room => room !== undefined)
        .map((room) => ({ ...room, connected: presence(room.name) }));
    },
    update(name, change) {
      need(name);
      const database = db();
      if (change.meta !== undefined) {
        database
          .prepare("UPDATE tc_rooms SET meta = ? WHERE name = ?")
          .run(JSON.stringify(change.meta), name);
      }
      if (change.expires !== undefined) {
        database
          .prepare("UPDATE tc_rooms SET expires_at = ? WHERE name = ?")
          .run(expiryOf(change.expires), name);
      }
      return need(name);
    },
    async send(name, data, target = {}) {
      need(name);
      const answer = (await host.relay("send", {
        group: name,
        data,
        ...(target.to !== undefined && { user: target.to }),
        ...(target.conn !== undefined && { conn: target.conn }),
      })) as { delivered: number };
      return answer.delivered;
    },
    async close(name) {
      checkName(name);
      const dropped = drop(name);
      await host.relay("evict", { group: name });
      return dropped;
    },
    async join(name) {
      try {
        await evictExpired();
        const room = need(name);
        const user = host.user();
        if (user === undefined || !room.members.includes(user)) {
          throw new RoomError("not_member", `you are not in ${name}`);
        }
        const issued = (await host.relay("admit", { group: name })) as {
          ticket: string;
          expiresAt: number;
        };
        return {
          room: name,
          members: room.members,
          meta: room.meta,
          ticket: issued.ticket,
          expiresAt: issued.expiresAt,
        };
      } catch (error) {
        if (error instanceof RoomError) {
          await host.answer({ error: { code: error.code, message: error.message } }, error.status);
          return undefined;
        }
        throw error;
      }
    },
    async serve() {
      const body = host.body() as { op?: unknown; room?: unknown } | null | undefined;
      if (body?.op === "join") {
        return rooms.join(body.room as string);
      }
      if (body?.op === "mine") {
        return { rooms: await rooms.mine() };
      }
      await host.answer(
        { error: { code: "bad_request", message: 'op must be "join" or "mine"' } },
        400,
      );
      return undefined;
    },
  };
  return rooms;
}
