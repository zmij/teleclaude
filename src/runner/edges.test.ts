import { describe, expect, it } from "vitest";
import { type EdgeSession, Edges } from "./edges.js";

/** A session that ends when the test says: at its edge, or cut. */
class FakeSession implements EdgeSession {
  ended = false;
  drained = 0;
  cuts = 0;
  constructor(readonly name: string) {}
  drain(): void {
    this.drained++;
  }
  cut(): void {
    this.cuts++;
  }
}

function setup(names: string[]) {
  const sessions = new Map(names.map((name) => [name, new FakeSession(name)]));
  const timers: { ms: number; run: () => void; cancelled: boolean }[] = [];
  const logs: string[] = [];
  const edges = new Edges({
    sessions: () => sessions.values(),
    setTimer: (ms, run) => {
      const timer = { ms, run, cancelled: false };
      timers.push(timer);
      return {
        cancel: () => {
          timer.cancelled = true;
        },
      };
    },
    log: (line) => logs.push(line),
  });
  const session = (name: string): FakeSession => sessions.get(name) as FakeSession;
  return { sessions, timers, logs, edges, session };
}

describe("Edges", () => {
  it("drains every session once, and those started later as they start", () => {
    const { sessions, edges, session } = setup(["own", "spawn-a"]);
    expect(edges.allEnded).toBe(false);
    edges.drain();
    edges.drain();
    expect(session("own").drained).toBe(1);
    expect(session("spawn-a").drained).toBe(1);
    const late = new FakeSession("spawn-b");
    sessions.set("spawn-b", late);
    edges.started(late);
    expect(late.drained).toBe(1);
  });

  it("drains nothing that starts while no restart or stop is pending", () => {
    const { edges } = setup([]);
    const session = new FakeSession("own");
    edges.started(session);
    expect(session.drained).toBe(0);
    expect(edges.draining).toBe(false);
  });

  it("stops once every session reached its own edge, cutting none", () => {
    const { timers, logs, edges, session } = setup(["own", "spawn-a"]);
    let stopped = 0;
    edges.stop(60_000, () => stopped++);
    expect(edges.stopping).toBe(true);
    expect(session("own").drained).toBe(1);
    session("own").ended = true;
    edges.check();
    expect(stopped).toBe(0);
    session("spawn-a").ended = true;
    edges.check();
    expect(stopped).toBe(1);
    expect(timers[0]?.cancelled).toBe(true);
    expect(logs).toEqual(["every session stopped at its edge: no turn was cut"]);
    expect(session("own").cuts + session("spawn-a").cuts).toBe(0);
    // Once.
    edges.check();
    expect(stopped).toBe(1);
  });

  it("stops at once when every session is at its edge already", () => {
    const { edges, session } = setup(["own"]);
    session("own").ended = true;
    let stopped = 0;
    edges.stop(60_000, () => stopped++);
    expect(stopped).toBe(1);
  });

  it("cuts the sessions still short of their edge once the stop timeout passes", () => {
    const { timers, logs, edges, session } = setup(["own", "spawn-a"]);
    let stopped = 0;
    edges.stop(60_000, () => stopped++);
    session("own").ended = true;
    edges.check();
    expect(timers[0]?.ms).toBe(60_000);
    timers[0]?.run();
    // Only the one still in its turn (a long tool call) is cut, and said so.
    expect(session("own").cuts).toBe(0);
    expect(session("spawn-a").cuts).toBe(1);
    expect(logs).toEqual([
      "the stop timeout (60 s) passed before session spawn-a reached its edge (its turn still runs: a long tool call, or something waits for the owner): cutting its turn; it is offered at the next start",
    ]);
    expect(stopped).toBe(0);
    session("spawn-a").ended = true;
    edges.check();
    expect(stopped).toBe(1);
    expect(logs).toHaveLength(1);
  });
});
