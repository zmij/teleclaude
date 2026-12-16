import { describe, expect, it } from "vitest";
import {
  CommandTable,
  commandsOf,
  commandsRequestLine,
  differs,
  initCommandsOf,
  menuFor,
  menuName,
  resolveCommand,
  type SessionCommand,
  unresolvedText,
} from "./session-commands.js";

const command = (name: string, description = `${name}'s description`, aliases?: string[]) => ({
  name,
  description,
  ...(aliases !== undefined && { aliases }),
});

describe("menuName", () => {
  it("prefixes h_ and turns what Telegram doesn't take into _", () => {
    expect(menuName("compact")).toBe("h_compact");
    expect(menuName("reload-plugins")).toBe("h_reload_plugins");
    expect(menuName("teleclaude:telegram")).toBe("h_teleclaude_telegram");
    expect(menuName("My.Skill")).toBe("h_my_skill");
    expect(menuName("Ünï")).toBe("h__n_");
  });

  it("leaves out a name longer than Telegram takes", () => {
    expect(menuName("a".repeat(30))).toBe(`h_${"a".repeat(30)}`);
    expect(menuName("a".repeat(31))).toBeUndefined();
    expect(menuName("")).toBeUndefined();
  });
});

describe("CommandTable", () => {
  const COMMANDS = [
    command("compact", "Free up context\nby summarizing"),
    command("teleclaude:telegram", "(teleclaude) Telegram", ["telegram"]),
    command("code-review", "Review", ["review"]),
    command("my-skill"),
    command("my_skill"),
    command("cowork-plugin-management:cowork-plugin-customizer"),
    command("reload-plugins"),
    command("reload-skills"),
    command("usage", "x".repeat(300), ["cost"]),
  ];
  const EVERYTHING = COMMANDS.map((entry) => entry.name);
  const table = new CommandTable(COMMANDS, EVERYTHING);

  it("lists each listed command that maps to a name of its own, in the list's order", () => {
    expect(table.menu.map((entry) => entry.command)).toEqual([
      "h_compact",
      "h_teleclaude_telegram",
      "h_code_review",
      "h_usage",
    ]);
    const picked = new CommandTable(COMMANDS, ["usage", "compact"]);
    expect(picked.menu.map((entry) => entry.command)).toEqual(["h_usage", "h_compact"]);
    expect(picked.leftOut).toEqual([]);
  });

  it("offers nothing without a list, and still resolves every command typed", () => {
    const bare = new CommandTable(COMMANDS);
    expect(bare.menu).toEqual([]);
    expect(new CommandTable(COMMANDS, []).menu).toEqual([]);
    expect(resolveCommand(bare, "h_compact")).toEqual({ kind: "session", name: "compact" });
    expect(resolveCommand(bare, "h_review")).toEqual({ kind: "session", name: "code-review" });
  });

  it("says why a listed name is not in the menu", () => {
    const picked = new CommandTable(COMMANDS, [
      "compact",
      "nothing",
      "review",
      "my-skill",
      "reload-plugins",
      "cowork-plugin-management:cowork-plugin-customizer",
      "compact",
    ]);
    expect(picked.menu.map((entry) => entry.command)).toEqual(["h_compact"]);
    expect(picked.leftOut).toEqual([
      { name: "nothing", why: "the session has no such command or skill" },
      // An alias is not a command's name.
      { name: "review", why: "the session has no such command or skill" },
      { name: "my-skill", why: "/h_my_skill could be /my-skill or /my_skill" },
      { name: "reload-plugins", why: "the wrapper's own /reload_plugins stands for it" },
      {
        name: "cowork-plugin-management:cowork-plugin-customizer",
        why: "its name is too long for Telegram",
      },
    ]);
  });

  it("gives one-line descriptions Telegram takes", () => {
    expect(table.menu[0]?.description).toBe("Free up context by summarizing");
    const usage = table.menu.find((entry) => entry.command === "h_usage");
    expect(usage?.description).toHaveLength(100);
    expect(usage?.description.endsWith("…")).toBe(true);
  });

  it("leaves out names that collide or don't fit, and the wrapper's twins", () => {
    const names = table.menu.map((entry) => entry.command);
    expect(names).not.toContain("h_my_skill");
    expect(names.some((name) => name.startsWith("h_cowork"))).toBe(false);
    expect(names).not.toContain("h_reload_plugins");
    expect(names).not.toContain("h_reload_skills");
  });

  it("resolves through the session's own names, never by reversing the mapping", () => {
    expect(resolveCommand(table, "h_compact")).toEqual({ kind: "session", name: "compact" });
    expect(resolveCommand(table, "h_teleclaude_telegram")).toEqual({
      kind: "session",
      name: "teleclaude:telegram",
    });
    expect(resolveCommand(table, "h_code_review")).toEqual({
      kind: "session",
      name: "code-review",
    });
    // Aliases resolve, though they aren't listed.
    expect(resolveCommand(table, "h_review")).toEqual({ kind: "session", name: "code-review" });
    expect(resolveCommand(table, "h_cost")).toEqual({ kind: "session", name: "usage" });
    expect(resolveCommand(table, "h_my_skill")).toEqual({
      kind: "ambiguous",
      names: ["my-skill", "my_skill"],
    });
    expect(resolveCommand(table, "h_nothing")).toEqual({ kind: "unknown" });
  });

  it("gives the wrapper's twins to the wrapper, whether or not the session lists them", () => {
    for (const current of [table, new CommandTable([]), undefined]) {
      expect(resolveCommand(current, "h_reload_plugins")).toEqual({
        kind: "wrapper",
        command: "reload_plugins",
      });
      expect(resolveCommand(current, "h_reload_skills")).toEqual({
        kind: "wrapper",
        command: "reload_skills",
      });
      expect(resolveCommand(current, "h_plugin")).toEqual({ kind: "wrapper", command: "plugin" });
      expect(resolveCommand(current, "h_plugins")).toEqual({ kind: "wrapper", command: "plugins" });
    }
    // A skill whose name maps onto a twin's is not listed in its place.
    const shadow = new CommandTable(
      [command("plugin"), command("reload_plugins")],
      ["plugin", "reload_plugins"],
    );
    expect(shadow.menu).toEqual([]);
    expect(resolveCommand(shadow, "h_plugin")).toEqual({ kind: "wrapper", command: "plugin" });
  });

  it("keeps an alias out when a command's own name, or another command's alias, takes it", () => {
    const aliases = new CommandTable(
      [
        command("review"),
        command("code-review", "", ["review", "check"]),
        command("doctor", "", ["check"]),
      ],
      ["review", "code-review", "doctor"],
    );
    expect(resolveCommand(aliases, "h_review")).toEqual({ kind: "session", name: "review" });
    expect(resolveCommand(aliases, "h_check")).toEqual({
      kind: "ambiguous",
      names: ["code-review", "doctor"],
    });
    // A command without a description shows its name.
    expect(aliases.menu.find((entry) => entry.command === "h_doctor")?.description).toBe("/doctor");
  });

  it("says nothing resolves before the session listed its commands", () => {
    expect(resolveCommand(undefined, "h_compact")).toEqual({ kind: "pending" });
    expect(unresolvedText("h_compact", { kind: "pending" })).toMatch(/aren't known yet/);
    expect(unresolvedText("h_x", { kind: "unknown" })).toBe("The session has no command /h_x.");
    expect(
      unresolvedText("h_my_skill", { kind: "ambiguous", names: ["my-skill", "my_skill"] }),
    ).toBe("/h_my_skill could be /my-skill or /my_skill: send the one you mean as it is.");
  });
});

describe("menuFor", () => {
  it("gives a session its own list, else the wrapper's, else none", () => {
    const choice = {
      menu: ["compact", "code-review"],
      sessions: new Map([
        ["research", ["usage"]],
        ["quiet", []],
      ]),
    };
    expect(menuFor(choice, "main")).toEqual(["compact", "code-review"]);
    // A session's own list replaces the wrapper's: lists don't merge.
    expect(menuFor(choice, "research")).toEqual(["usage"]);
    expect(menuFor(choice, "quiet")).toEqual([]);
    expect(menuFor(undefined, "main")).toEqual([]);
  });
});

describe("claude's command lists", () => {
  it("asks with the initialize control request", () => {
    expect(JSON.parse(commandsRequestLine("teleclaude-commands-1"))).toEqual({
      type: "control_request",
      request_id: "teleclaude-commands-1",
      request: { subtype: "initialize" },
    });
  });

  it("reads the commands from initialize's answer, and skips what isn't one", () => {
    const record = {
      type: "control_response",
      response: {
        subtype: "success",
        request_id: "teleclaude-commands-1",
        response: {
          commands: [
            { name: "compact", description: "Free up context", argumentHint: "", builtin: true },
            { name: "teleclaude:telegram", description: "Telegram", aliases: ["telegram", 3] },
            { description: "no name" },
            null,
            { name: "bare" },
          ],
          models: [],
        },
      },
    };
    expect(commandsOf(record)).toEqual<SessionCommand[]>([
      { name: "compact", description: "Free up context" },
      { name: "teleclaude:telegram", description: "Telegram", aliases: ["telegram"] },
      { name: "bare", description: "" },
    ]);
    expect(
      commandsOf({ type: "control_response", response: { subtype: "error", error: "no" } }),
    ).toBeUndefined();
    expect(commandsOf({ type: "control_response", response: { subtype: "success" } })).toBe(
      undefined,
    );
  });

  it("reads the names of each turn's init, and tells when they changed", () => {
    expect(
      initCommandsOf({ type: "system", subtype: "init", slash_commands: ["a", 1, "b"] }),
    ).toEqual(["a", "b"]);
    expect(initCommandsOf({ type: "system", subtype: "init" })).toBeUndefined();
    const known = new Set(["a", "b"]);
    expect(differs(known, ["b", "a"])).toBe(false);
    expect(differs(known, ["a"])).toBe(true);
    expect(differs(known, ["a", "c"])).toBe(true);
  });
});
