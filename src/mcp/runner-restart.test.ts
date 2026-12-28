import { describe, expect, it } from "vitest";
import type { ExtensionsResult, RunnerRestartResult } from "../shared/protocol.js";
import { extensionTools } from "./extensions.js";
import { mcpCall, mcpExtensions, reservedToolNames } from "./main.js";
import { describeRestart } from "./runner-restart.js";
import type { CtlReply, CtlRunner } from "./session.js";

/**
 * A fake ctl: `extensions` answers what each attached bot lists (with `ownerTools` for the
 * owner's own sessions), `runner-restart` records the call and answers `restart`.
 */
function fakeCtl(
  offers: Record<string, ExtensionsResult>,
  restart: (args: string[], bot: string) => CtlReply = (args) => ({
    ok: true,
    runnerRestart: {
      runner: "dev",
      session: args.some((arg) => arg.startsWith("--target=")) ? "ops" : "dev",
      self: !args.some((arg) => arg.startsWith("--target=")),
      outcome: args.includes("--when=now") ? "now" : "later",
    } satisfies RunnerRestartResult,
  }),
) {
  const calls: { args: string[]; bot?: string }[] = [];
  const ctl: CtlRunner = async (args, options = {}) => {
    calls.push({ args, ...(options.bot !== undefined && { bot: options.bot }) });
    if (args[0] === "bots") {
      return { ok: true, bots: Object.keys(offers) };
    }
    if (args[0] === "extensions") {
      const offered = options.bot === undefined ? undefined : offers[options.bot];
      return offered === undefined
        ? { ok: false, error: "not-attached" }
        : { ok: true, extensions: offered };
    }
    if (args[0] === "runner-restart") {
      return restart(args, options.bot ?? "");
    }
    return { ok: false, error: "unexpected" };
  };
  return { ctl, calls };
}

const owners: ExtensionsResult = {
  tools: [],
  skill: "",
  extensions: [],
  ownerTools: ["runner_restart"],
};
const others: ExtensionsResult = { tools: [], skill: "", extensions: [] };

describe("runner_restart", () => {
  const session = { id: "s", project: "/p" };

  it("is served only for the bots that list it to the session", async () => {
    const { ctl } = fakeCtl({});
    expect(
      extensionTools(
        [{ bot: "alpha", extensions: [], skill: "", tools: [] }],
        ctl,
        reservedToolNames(),
      ).tools,
    ).toEqual([]);
    const listed = extensionTools(
      [
        { bot: "alpha", extensions: [], skill: "", tools: [], ownerTools: ["runner_restart"] },
        { bot: "beta", extensions: [], skill: "", tools: [] },
      ],
      ctl,
      reservedToolNames(),
    ).tools;
    expect(listed.map((tool) => tool.name)).toEqual(["runner_restart"]);
    // An extension can't take its name.
    expect(reservedToolNames().has("runner_restart")).toBe(true);
  });

  it("goes to the plugin with mcp extensions, for the owner's sessions only", async () => {
    const { ctl } = fakeCtl({ alpha: owners, beta: others });
    const out: string[] = [];
    await mcpExtensions({ session, bot: "alpha" }, { ctl: () => ctl, write: (l) => out.push(l) });
    expect(JSON.parse(out.at(-1) ?? "").tools.map((t: { name: string }) => t.name)).toEqual([
      "runner_restart",
    ]);
    await mcpExtensions({ session, bot: "beta" }, { ctl: () => ctl, write: (l) => out.push(l) });
    expect(JSON.parse(out.at(-1) ?? "").tools).toEqual([]);
  });

  it("asks the switchboard of the bot that lists it, with when and the session", async () => {
    const { ctl, calls } = fakeCtl({ alpha: owners });
    const out: string[] = [];
    const deps = (input: string) => ({
      ctl: () => ctl,
      readInput: async () => input,
      write: (line: string) => out.push(line),
    });
    expect(
      await mcpCall(
        { tool: "runner_restart", session, bots: ["alpha"] },
        deps('{"session":"ops","when":"now"}'),
      ),
    ).toBe(0);
    expect(calls).toEqual([
      { args: ["runner-restart", "--when=now", "--target=ops"], bot: "alpha" },
    ]);
    expect(JSON.parse(out.at(-1) ?? "").text).toBe(
      "ops's runner (dev) is restarting now; any running turn in it is cut and offered to the owner again once it is back.",
    );
    // Without bots named, the attached bots are asked; idle is the default.
    expect(await mcpCall({ tool: "runner_restart", session }, deps("{}"))).toBe(0);
    expect(calls.at(-1)).toEqual({ args: ["runner-restart", "--when=idle"], bot: "alpha" });
    expect(JSON.parse(out.at(-1) ?? "").text).toBe(
      "This session's runner (dev) restarts at every session's edge: no new turn starts, and each session stops at the end of its turn or at its next tool call, which is made again after the restart. This session too: your next tool call waits for the restart, then runs; or end your turn.",
    );
    // No bot lists it: no tool.
    expect(await mcpCall({ tool: "runner_restart", session, bots: [] }, deps("{}"))).toBe(0);
    expect(JSON.parse(out.at(-1) ?? "")).toMatchObject({ isError: true });
    expect(
      await mcpCall({ tool: "runner_restart", session, bots: ["alpha"] }, deps('{"when":"soon"}')),
    ).toBe(0);
    expect(JSON.parse(out.at(-1) ?? "")).toEqual({
      ok: true,
      text: "teleclaude: when must be idle or now",
      isError: true,
    });
  });

  it("passes on the switchboard's refusal", async () => {
    const { ctl } = fakeCtl({ alpha: owners }, () => ({
      ok: false,
      error: "runner-restart-failed",
      message: 'no session "x" on this bot; known: dev',
    }));
    const out: string[] = [];
    await mcpCall(
      { tool: "runner_restart", session, bots: ["alpha"] },
      { ctl: () => ctl, readInput: async () => '{"session":"x"}', write: (l) => out.push(l) },
    );
    expect(JSON.parse(out.at(-1) ?? "")).toEqual({
      ok: true,
      text: 'teleclaude: no session "x" on this bot; known: dev',
      isError: true,
    });
  });

  it("says that its own turn is cut when it restarts its own runner now", () => {
    expect(
      describeRestart({ runner: "dev", session: "dev", self: true, outcome: "now" }, "now"),
    ).toMatch(/This turn is cut.*Stop here\.$/);
    expect(
      describeRestart({ runner: "dev", session: "dev", self: true, outcome: "now" }, "idle"),
    ).toBe("This session's runner (dev) is restarting now: nothing was running in it.");
    expect(
      describeRestart({ runner: "dev", session: "ops", self: false, outcome: "stopping" }, "now"),
    ).toBe("ops's runner (dev) is already stopping or restarting; nothing more to do.");
  });
});
