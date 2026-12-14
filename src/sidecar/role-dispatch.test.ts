import { describe, expect, it } from "vitest";
import { dispatchRole, type RoleHolder } from "./role-dispatch.js";

const holder = (id: string, headroom = true): RoleHolder<string> => ({
  id,
  identity: `id-${id}`,
  session: id,
  headroom,
});

const ids = (to: RoleHolder<string>[]): string[] => to.map((h) => h.id);

describe("dispatchRole", () => {
  it("goes nowhere with no holder attached", () => {
    expect(dispatchRole("one-active", [], { active: "a" })).toEqual({ to: [], state: {} });
    expect(dispatchRole("round-robin", [], { last: "a" })).toEqual({
      to: [],
      state: { last: "a" },
    });
  });

  it("one-active: keeps the active holder while it has headroom", () => {
    const holders = [holder("a"), holder("b")];
    const first = dispatchRole("one-active", holders, {});
    expect(ids(first.to)).toEqual(["a"]);
    expect(first.state).toEqual({ active: "a" });
    expect(ids(dispatchRole("one-active", holders, { active: "b" }).to)).toEqual(["b"]);
  });

  it("one-active: moves to the owner's lead, else the first with headroom, when the active one can't take it", () => {
    const holders = [holder("a"), holder("b", false), holder("c")];
    expect(ids(dispatchRole("one-active", holders, { active: "b" }).to)).toEqual(["a"]);
    expect(ids(dispatchRole("one-active", holders, { active: "gone" }, "id-c").to)).toEqual(["c"]);
    // A lead out of limits is skipped.
    expect(ids(dispatchRole("one-active", holders, {}, "id-b").to)).toEqual(["a"]);
  });

  it("all: every holder", () => {
    expect(ids(dispatchRole("all", [holder("a"), holder("b", false)], {}).to)).toEqual(["a", "b"]);
  });

  it("first-available and pick: the first with headroom, else the first", () => {
    const holders = [holder("a", false), holder("b")];
    expect(ids(dispatchRole("first-available", holders, {}).to)).toEqual(["b"]);
    expect(ids(dispatchRole("pick", holders, {}).to)).toEqual(["b"]);
    expect(ids(dispatchRole("first-available", [holder("a", false)], {}).to)).toEqual(["a"]);
  });

  it("pick: the holder its chooser named, while it has headroom; else the first", () => {
    const holders = [holder("a"), holder("b"), holder("c", false)];
    expect(ids(dispatchRole("pick", holders, {}, undefined, "b").to)).toEqual(["b"]);
    expect(ids(dispatchRole("pick", holders, {}, undefined, "c").to)).toEqual(["a"]);
    expect(ids(dispatchRole("pick", holders, {}, undefined, "gone").to)).toEqual(["a"]);
  });

  it("round-robin: takes turns among those with headroom", () => {
    const holders = [holder("a"), holder("b"), holder("c", false)];
    let state = {};
    const seen: string[] = [];
    for (let i = 0; i < 4; i++) {
      const result = dispatchRole("round-robin", holders, state);
      seen.push(...ids(result.to));
      state = result.state;
    }
    expect(seen).toEqual(["a", "b", "a", "b"]);
  });
});
