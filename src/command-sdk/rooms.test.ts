import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { durationMs, RoomError, type Rooms, roomsOf } from "./rooms.js";

/** tc.rooms on an in-memory database, with the relay and the answer faked. */
describe("tc.rooms", () => {
  let db: DatabaseSync;
  let rooms: Rooms;
  let user: number | undefined;
  let body: unknown;
  let now: number;
  const calls: [string, Record<string, unknown>][] = [];
  const answers: [unknown, number][] = [];
  let connections: { group: string; user: number; conn: string; since: number }[] = [];

  beforeEach(() => {
    db = new DatabaseSync(":memory:");
    user = 41;
    body = undefined;
    now = 1_000_000;
    calls.length = 0;
    answers.length = 0;
    connections = [];
    rooms = roomsOf({
      db: () => db,
      user: () => user,
      body: () => body,
      now: () => now,
      relay: async (op, args) => {
        calls.push([op, args]);
        if (op === "admit") {
          return { ticket: "t1", expiresAt: now + 30_000, group: args.group };
        }
        if (op === "connections") {
          return {
            connections: connections.filter(
              (c) => args.group === undefined || c.group === args.group,
            ),
          };
        }
        if (op === "send") {
          return { delivered: 2 };
        }
        return { evicted: 1 };
      },
      answer: async (answer, status) => {
        answers.push([answer, status]);
      },
    });
  });

  afterEach(() => {
    db.close();
  });

  it("creates rooms in the app's database, with members, meta and an expiry", () => {
    const room = rooms.create("duel-1", {
      members: [41, 42, 42],
      meta: { mode: "blitz" },
      expires: "2h",
    });
    expect(room).toEqual({
      name: "duel-1",
      members: [41, 42],
      meta: { mode: "blitz" },
      expires: now + 2 * 3_600_000,
      createdAt: now,
      createdBy: 41,
    });
    expect(() => rooms.create("duel-1")).toThrow(RoomError);
    expect(() => rooms.create("Duel 1")).toThrow(/a room's name/);
    expect(() => rooms.create("x", { members: [-1] })).toThrow(/user ids/);
    expect(db.prepare("SELECT count(*) AS n FROM tc_room_members").get()).toEqual({ n: 2 });
    expect(rooms.update("duel-1", { meta: { mode: "rapid" }, expires: null })).toMatchObject({
      meta: { mode: "rapid" },
      expires: null,
    });
  });

  it("adds members, removes them and evicts their connections", async () => {
    rooms.create("duel-1", { members: [41] });
    expect((await rooms.add("duel-1", [42])).members).toEqual([41, 42]);
    expect((await rooms.remove("duel-1", [42])).members).toEqual([41]);
    expect(calls).toEqual([["evict", { group: "duel-1", user: 42 }]]);
    await expect(rooms.add("nope", [1])).rejects.toMatchObject({ code: "no_room" });
  });

  it("answers the join route: a ticket for members, the refusal for others", async () => {
    rooms.create("duel-1", { members: [41, 42], meta: { mode: "blitz" } });
    expect(await rooms.join("duel-1")).toEqual({
      room: "duel-1",
      members: [41, 42],
      meta: { mode: "blitz" },
      ticket: "t1",
      expiresAt: now + 30_000,
    });
    expect(calls.at(-1)).toEqual(["admit", { group: "duel-1" }]);
    user = 43;
    expect(await rooms.join("duel-1")).toBeUndefined();
    expect(answers.at(-1)).toEqual([
      { error: { code: "not_member", message: "you are not in duel-1" } },
      403,
    ]);
    expect(await rooms.join("nope")).toBeUndefined();
    expect(answers.at(-1)?.[1]).toBe(404);
  });

  it("sweeps expired rooms, refuses joins to them and evicts their connections", async () => {
    rooms.create("duel-1", { members: [41], expires: "1m" });
    now += 60_000;
    expect(await rooms.join("duel-1")).toBeUndefined();
    expect(answers.at(-1)?.[1]).toBe(404);
    expect(calls).toContainEqual(["evict", { group: "duel-1" }]);
    // The name is free again.
    expect(rooms.create("duel-1").name).toBe("duel-1");
  });

  it("lists rooms with who is connected, and the person's own", async () => {
    rooms.create("a", { members: [41, 42] });
    rooms.create("b", { members: [42] });
    connections = [
      { group: "a", user: 41, conn: "c1", since: 5 },
      { group: "a", user: 41, conn: "c2", since: 3 },
      { group: "b", user: 42, conn: "c3", since: 4 },
    ];
    const all = await rooms.list();
    expect(all.map((room) => [room.name, room.connected])).toEqual([
      ["a", [{ user: 41, conns: ["c1", "c2"], since: 3 }]],
      ["b", [{ user: 42, conns: ["c3"], since: 4 }]],
    ]);
    expect((await rooms.mine()).map((room) => room.name)).toEqual(["a"]);
    expect((await rooms.mine(42)).map((room) => room.name)).toEqual(["a", "b"]);
    expect(await rooms.get("b")).toMatchObject({ connected: [{ user: 42 }] });
    expect(await rooms.get("zzz")).toBeUndefined();
  });

  it("sends as the app and closes rooms", async () => {
    rooms.create("a", { members: [41] });
    expect(await rooms.send("a", { round: 2 }, { to: 41 })).toBe(2);
    expect(calls.at(-1)).toEqual(["send", { group: "a", data: { round: 2 }, user: 41 }]);
    expect(await rooms.close("a")).toBe(true);
    expect(calls.at(-1)).toEqual(["evict", { group: "a" }]);
    expect(await rooms.get("a")).toBeUndefined();
  });

  it("serves the page library's rooms route", async () => {
    rooms.create("a", { members: [41] });
    body = { op: "join", room: "a" };
    expect(await rooms.serve()).toMatchObject({ room: "a", ticket: "t1" });
    body = { op: "mine" };
    expect(await rooms.serve()).toMatchObject({ rooms: [{ name: "a" }] });
    body = { op: "dance" };
    expect(await rooms.serve()).toBeUndefined();
    expect(answers.at(-1)?.[1]).toBe(400);
  });

  it("reads durations", () => {
    expect(durationMs("30s")).toBe(30_000);
    expect(durationMs("7d")).toBe(7 * 86_400_000);
    expect(durationMs(500)).toBe(500);
    expect(() => durationMs("soon")).toThrow(/duration/);
    expect(() => durationMs(0)).toThrow(/positive/);
  });
});
