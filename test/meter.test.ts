import { describe, expect, it } from "vitest";
import { MeterPool, meterArgs, meterPlan } from "../hooks/meter.js";
import { parseMeter } from "../src/shared/protocol.js";

const usage = (model: string, input: number, output: number, cacheRead = 0, cacheWrite = 0) => ({
  model,
  input_tokens: input,
  output_tokens: output,
  cache_read_input_tokens: cacheRead,
  cache_creation_input_tokens: cacheWrite,
});

describe("MeterPool", () => {
  it("sums a loop's steps per model until drained, then starts over", () => {
    const pool = new MeterPool("agent");
    expect(pool.empty).toBe(true);
    expect(pool.drain()).toBeUndefined();
    pool.add(usage("claude-opus-5-5", 10, 100, 5000, 200));
    pool.add(usage("claude-opus-5-5", 20, 50, 6000, 0));
    pool.add(usage("claude-haiku-5-5", 300, 400));
    pool.add(null);
    pool.add(undefined);
    expect(pool.empty).toBe(false);
    expect(pool.drain()).toEqual({
      route: "agent",
      models: [
        { model: "claude-haiku-5-5", input: 300, output: 400, cacheRead: 0, cacheWrite: 0 },
        { model: "claude-opus-5-5", input: 30, output: 150, cacheRead: 11000, cacheWrite: 200 },
      ],
    });
    // Nothing counts twice.
    expect(pool.drain()).toBeUndefined();
  });

  it("files reports with an unusable model under unknown and ignores bad counts", () => {
    const pool = new MeterPool("triage");
    pool.add(usage("bad model id!", 1, 2));
    pool.add({ ...usage("haiku", 1, 1), output_tokens: -5, input_tokens: 1.5 });
    expect(pool.drain()).toEqual({
      route: "triage",
      models: [{ model: "unknown", input: 1, output: 2, cacheRead: 0, cacheWrite: 0 }],
    });
  });

  it("drops models that spent nothing and keeps at most 16, the busiest", () => {
    const pool = new MeterPool("delegate");
    pool.add(usage("idle", 0, 0));
    for (let i = 0; i < 20; i++) {
      pool.add(usage(`m${i}`, 1, i + 1));
    }
    const meter = pool.drain();
    expect(meter?.models).toHaveLength(16);
    expect(meter?.models[0]?.model).toBe("m19");
    expect(meter?.models.some((model) => model.model === "idle")).toBe(false);
  });

  it("takes a meter back when its request never reached the switchboard", () => {
    const pool = new MeterPool("agent");
    pool.add(usage("claude-opus-5-5", 1, 2, 3, 4));
    const meter = pool.drain();
    pool.add(usage("claude-opus-5-5", 1, 1));
    pool.restore(meter);
    pool.restore(undefined);
    expect(pool.drain()?.models).toEqual([
      { model: "claude-opus-5-5", input: 2, output: 3, cacheRead: 3, cacheWrite: 4 },
    ]);
  });

  it("stamps a meter the switchboard accepts on ctl's arguments", () => {
    expect(meterArgs(undefined)).toEqual([]);
    const pool = new MeterPool("agent");
    pool.add(usage("claude-opus-5-5[1m]", 1, 2, 3, 4));
    const meter = pool.drain();
    const [arg] = meterArgs(meter);
    expect(arg?.startsWith("--meter=")).toBe(true);
    expect(parseMeter(JSON.parse(arg?.slice("--meter=".length) ?? ""))).toEqual(meter);
  });

  it("names the custody plan the session runs on, only a plan's name", () => {
    expect(meterPlan("max1")).toBe("max1");
    expect(meterPlan(undefined)).toBeUndefined();
    expect(meterPlan("")).toBeUndefined();
    expect(meterPlan("../x")).toBeUndefined();
    const pool = new MeterPool("agent");
    pool.add(usage("claude-opus-5-5", 1, 2));
    const meter = pool.drain();
    const [arg] = meterArgs(meter, "max1");
    expect(parseMeter(JSON.parse(arg?.slice("--meter=".length) ?? ""))).toEqual({
      ...meter,
      plan: "max1",
    });
    expect(() => parseMeter({ ...meter, plan: "no such/plan" })).toThrow(/meter.plan/);
  });
});
