import { describe, expect, it } from "vitest";
import { delegateTool } from "./delegate.js";
import type { CtlReply } from "./session.js";

function context(setting: unknown, defaults: CtlReply = { ok: true, mode: "triage" }) {
  const calls: { args: string[]; bot?: string; stdin?: string }[] = [];
  return {
    calls,
    context: {
      ctl: async (args: string[], options: { bot?: string; stdin?: string } = {}) => {
        calls.push({ args, ...options });
        if (args[0] === "delegate-settings") {
          return defaults;
        }
        return args[0] === "session-setting" ? { ok: true, setting } : { ok: true };
      },
      latest: async () => ({ bot: "b", chatId: 1 }),
      projectFile: async () => ({ where: "/p/.claude/teleclaude.md", text: "# project" }),
    },
  };
}

describe("delegate", () => {
  it("records the session's choice with the switchboard, as it asked for it", async () => {
    const h = context(null, {
      ok: true,
      mode: "triage",
      delegate: { model: "sonnet" },
      triage: { handoff: [{ role: "ops" }] },
    });
    const result = await delegateTool(h.context).call({
      mode: "delegate+triage",
      instructions: " answer FAQs ",
    });
    expect(result.text).toBe(
      "Delegating b: delegate+triage on sonnet, triage haiku. Routine messages go to the delegate, " +
        "the rest come here. Triage hands what belongs to ops to that role's session (when one is available).",
    );
    expect(h.calls.map((c) => c.args)).toEqual([
      ["delegate-settings", "--project-file=/p/.claude/teleclaude.md"],
      ["delegation", "--mode=delegate+triage", "--model=sonnet"],
      ["session-setting", "--key=delegation", "--set"],
    ]);
    expect(h.calls[0]?.stdin).toBe("# project");
    expect(h.calls.at(-1)?.stdin).toBe(
      JSON.stringify({
        mode: "delegate+triage",
        instructions: "answer FAQs",
        escalation: "message",
      }),
    );
  });

  it("takes the config's mode when none is given", async () => {
    const h = context(null);
    const result = await delegateTool(h.context).call({});
    expect(result.text).toMatch(/^Delegating b: triage on haiku\./);
  });

  it("stops, and says whether it was delegating", async () => {
    const was = context({ mode: "triage", escalation: "message" });
    expect((await delegateTool(was.context).call({ mode: "off" })).text).toBe(
      "Stopped delegating b; its messages come to this session again.",
    );
    expect(was.calls.at(-1)).toEqual({
      args: ["session-setting", "--key=delegation", "--set"],
      bot: "b",
      stdin: "null",
    });
    const wasNot = context(null);
    expect((await delegateTool(wasNot.context).call({ mode: "off" })).text).toBe(
      "b was not delegating; its messages come to this session.",
    );
  });

  it("refuses what it cannot do", async () => {
    const h = context(null);
    const tool = delegateTool(h.context);
    expect((await tool.call({ mode: "agent" })).text).toBe("mode agent is now delegate");
    expect((await tool.call({ mode: "triage", replace_instructions: true })).isError).toBe(true);
    expect(h.calls).toEqual([]);
  });
});
