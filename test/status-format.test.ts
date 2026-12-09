import { describe, expect, it } from "vitest";
import { olderBuildHint, shortAge } from "../hooks/status-format.js";

describe("status formatting in the plugin", () => {
  it("hints at a restart only when the sidecar's build differs", () => {
    expect(olderBuildHint("0.1.41", "0.1.42")).toMatch(/runs build 0\.1\.41.*0\.1\.42.*restart/);
    expect(olderBuildHint("0.1.42", "0.1.42")).toBeUndefined();
    expect(olderBuildHint(undefined, "0.1.42")).toBeUndefined();
    expect(olderBuildHint("0.1.42", undefined)).toBeUndefined();
  });

  it("formats ages", () => {
    expect([shortAge(1000), shortAge(120_000), shortAge(7_200_000)]).toEqual(["1s", "2m", "2h"]);
  });
});
