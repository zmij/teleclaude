import { describe, expect, it } from "vitest";
import type { CapCall } from "../extension-sdk/index.js";
import { checkCaps } from "./caps.js";

const CALL: CapCall = {
  capability: "images.generate",
  attribution: { person: 1 },
  caller: { kind: "session", name: "artist" },
  request: { count: 1 },
};

describe("the cap hook", () => {
  it("allows every call when no check is there", async () => {
    expect(await checkCaps([], CALL)).toEqual({ allowed: true });
  });

  it("asks the checks in order; the first refusal stands", async () => {
    const asked: string[] = [];
    const verdict = await checkCaps(
      [
        (call) => {
          asked.push(`a:${call.capability}`);
          return { allowed: true };
        },
        async () => {
          asked.push("b");
          return { allowed: false, why: "over the cap" };
        },
        () => {
          asked.push("c");
          return { allowed: true };
        },
      ],
      CALL,
    );
    expect(verdict).toEqual({ allowed: false, why: "over the cap" });
    expect(asked).toEqual(["a:images.generate", "b"]);
  });
});
