import { describe, expect, it } from "vitest";
import type { HarnessEvent } from "./harness/events.js";
import { SessionOutput } from "./output.js";

describe("SessionOutput", () => {
  it("hands each event to every consumer in order, past one that fails", () => {
    const seen: string[] = [];
    const logs: string[] = [];
    const output = new SessionOutput((line) => logs.push(line))
      .add("first", (event) => seen.push(`first ${event.type}`))
      .add("broken", () => {
        throw new Error("boom");
      })
      .add("last", (event) => seen.push(`last ${event.type}`));
    const event: HarnessEvent = { type: "keep-alive" };
    output.emit(event);
    expect(seen).toEqual(["first keep-alive", "last keep-alive"]);
    expect(logs).toEqual(["broken failed on the session's keep-alive: boom"]);
  });
});
