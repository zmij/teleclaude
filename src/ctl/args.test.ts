import { describe, expect, it } from "vitest";
import { normaliseFlags } from "./args.js";

describe("normaliseFlags", () => {
  const flags = new Set(["silent", "pin"]);

  it("turns true values into the bare flag and drops false ones", () => {
    expect(normaliseFlags(["--silent=yes", "--pin=0", "send"], flags)).toEqual([
      "--silent",
      "send",
    ]);
    expect(normaliseFlags(["--silent=TRUE", "--pin=1"], flags)).toEqual(["--silent", "--pin"]);
    expect(normaliseFlags(["--silent=no", "--pin=false"], flags)).toEqual([]);
  });

  it("leaves other options, bare flags and everything after -- alone", () => {
    expect(normaliseFlags(["--chat=-100", "--silent", "--", "--pin=maybe"], flags)).toEqual([
      "--chat=-100",
      "--silent",
      "--",
      "--pin=maybe",
    ]);
  });

  it("refuses any other value", () => {
    expect(() => normaliseFlags(["--silent=maybe"], flags)).toThrow(
      '--silent takes true, false, yes, no, 1 or 0, not "maybe"',
    );
    expect(() => normaliseFlags(["--pin="], flags)).toThrow(/--pin takes/);
  });
});
