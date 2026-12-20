import { describe, expect, it } from "vitest";
import { doctorTool } from "./doctor.js";
import type { CtlReply } from "./session.js";

describe("doctor", () => {
  it("lists the checks with fixes for the ones that aren't fine", async () => {
    const calls: { args: string[]; bot?: string }[] = [];
    const tool = doctorTool({
      ctl: async (args, options = {}): Promise<CtlReply> => {
        calls.push({ args, ...options });
        return {
          ok: true,
          doctor: {
            status: "warn",
            checks: [
              { name: "config", status: "pass", detail: "ok", hint: "unused" },
              {
                name: "switchboard",
                status: "warn",
                detail: "old build",
                hint: "restart",
                bot: "b",
              },
            ],
          },
        };
      },
      latest: async () => undefined,
    });
    expect((await tool.call({ bot: "b" })).text).toBe(
      [
        "teleclaude doctor: 0 failed, 1 to look at (2 checks)",
        "✓ config: ok",
        "! switchboard (b): old build",
        "    → restart",
      ].join("\n"),
    );
    expect(calls).toEqual([{ args: ["doctor"], bot: "b" }]);
    await tool.call({});
    expect(calls.at(-1)).toEqual({ args: ["doctor"] });
  });
});
