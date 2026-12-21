import { describe, expect, it } from "vitest";
import { LimitReads } from "./limit-reads.js";

/** Reads the test ends one by one: each started read waits for `finish`. */
function controlledReads() {
  const started: PromiseWithResolvers<string>[] = [];
  const read = (): Promise<string> => {
    const each = Promise.withResolvers<string>();
    started.push(each);
    return each.promise;
  };
  return { started, read };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

describe("LimitReads", () => {
  it("answers requests made during a read with one trailing read, then forgets the plan", async () => {
    const reads = new LimitReads<string>();
    const { started, read } = controlledReads();
    const first = reads.read("pics", read);
    const second = reads.read("pics", read);
    const third = reads.read("pics", read);
    expect(started).toHaveLength(1);
    started[0]?.resolve("one");
    expect(await first).toBe("one");
    await settle();
    // The trailing read, for both requests made while the first ran.
    expect(started).toHaveLength(2);
    const fourth = reads.read("pics", read);
    started[1]?.resolve("two");
    expect(await second).toBe("two");
    expect(await third).toBe("two");
    await settle();
    expect(started).toHaveLength(3);
    started[2]?.resolve("three");
    expect(await fourth).toBe("three");
    await settle();
    expect(started).toHaveLength(3);
    expect(reads.running).toBe(0);
    // Nothing runs: the next request reads at once.
    const fifth = reads.read("pics", read);
    expect(started).toHaveLength(4);
    started[3]?.resolve("four");
    expect(await fifth).toBe("four");
  });

  it("keeps plans apart, and passes a failed read on to the requests it answers", async () => {
    const reads = new LimitReads<string>();
    const { started, read } = controlledReads();
    const pics = reads.read("pics", read);
    const work = reads.read("work", read);
    expect(started).toHaveLength(2);
    const waiting = reads.read("pics", read);
    started[0]?.reject(new Error("app-server ended"));
    await expect(pics).rejects.toThrow("app-server ended");
    started[1]?.resolve("work's");
    expect(await work).toBe("work's");
    await settle();
    // The failed read still made way for the trailing one.
    expect(started).toHaveLength(3);
    started[2]?.resolve("pics'");
    expect(await waiting).toBe("pics'");
  });

  it("takes a read that throws at once as a failed read", async () => {
    const reads = new LimitReads<string>();
    await expect(
      reads.read("pics", () => {
        throw new Error("no such plan");
      }),
    ).rejects.toThrow("no such plan");
    await settle();
    expect(reads.running).toBe(0);
  });
});
