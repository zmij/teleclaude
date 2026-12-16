import { describe, expect, it } from "vitest";
import { formatDoctor, olderBuildHint, shortAge } from "../hooks/status-format.js";

describe("status formatting in the plugin", () => {
  it("hints at a restart only when the switchboard's build differs", () => {
    expect(olderBuildHint("0.1.41", "0.1.42")).toMatch(
      /runs build 0\.1\.41, older than .*0\.1\.42.*updates itself/,
    );
    expect(olderBuildHint("0.1.43 (abc)", "0.1.42 (def)")).toMatch(/not this plugin's.*restart/);
    expect(olderBuildHint("0.1.42 (abc)", "0.1.42 (def)")).toMatch(/not this plugin's.*restart/);
    expect(olderBuildHint("0.1.42", "0.1.42")).toBeUndefined();
    expect(olderBuildHint(undefined, "0.1.42")).toBeUndefined();
    expect(olderBuildHint("0.1.42", undefined)).toBeUndefined();
  });

  it("formats ages", () => {
    expect([shortAge(1000), shortAge(120_000), shortAge(7_200_000)]).toEqual(["1s", "2m", "2h"]);
  });

  it("formats a doctor report with hints only for what isn't fine", () => {
    const text = formatDoctor({
      status: "fail",
      checks: [
        { name: "node", status: "pass", detail: "Node.js 24.1.0", hint: "unused" },
        {
          name: "switchboard build",
          status: "warn",
          bot: "mybot",
          detail: "runs 0.1.40, not the installed 0.1.42",
          hint: "/teleclaude restart mybot",
        },
        { name: "config", status: "fail", detail: "invalid YAML", hint: "fix it" },
      ],
    });
    expect(text.split("\n")).toEqual([
      "teleclaude doctor: 1 failed, 1 to look at (3 checks)",
      "✓ node: Node.js 24.1.0",
      "! switchboard build (mybot): runs 0.1.40, not the installed 0.1.42",
      "    → /teleclaude restart mybot",
      "✗ config: invalid YAML",
      "    → fix it",
    ]);
    expect(formatDoctor({ status: "pass", checks: [] })).toMatch(/everything checks out/);
  });
});
