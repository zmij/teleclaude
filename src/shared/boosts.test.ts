import { describe, expect, it } from "vitest";
import { boostRules } from "./boosts.js";
import { parseConfig } from "./config.js";

// A fake token in the shape BotFather issues.
const TOKEN = "111111:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

const bot = (extra: string) =>
  parseConfig(`telegram:
  a:
    api-key: "${TOKEN}"
    owner-id: 1
${extra}`).bots.get("a");

describe("boosts config", () => {
  it("has no boost settings unless configured", () => {
    expect(bot("")?.boosts).toBeUndefined();
  });

  it("reads deterministic thanks, ephemeral by default, and group overrides", () => {
    const boosts = bot(
      [
        "    boosts:",
        "      thanks: Thank you, {first_name}! {group} has {count} boosts.",
        "      groups:",
        "        -100123:",
        "          notify-owner: true",
        "        -100456:",
        "          thanks:",
        "            text: '**Thanks**, {username}'",
        "            format: markdown",
        "            visibility: public",
        "            topic: 7",
        "        -100789:",
        "          thanks: off",
      ].join("\n"),
    )?.boosts;
    const thanks = {
      route: "deterministic",
      text: "Thank you, {first_name}! {group} has {count} boosts.",
      visibility: "ephemeral",
    };
    expect(boosts?.default).toEqual({ thanks, notifyOwner: false });
    expect(boosts?.groups.get(-100123)).toEqual({ thanks, notifyOwner: true });
    expect(boosts?.groups.get(-100456)).toEqual({
      thanks: {
        route: "deterministic",
        text: "**Thanks**, {username}",
        format: "markdown",
        visibility: "public",
        topic: 7,
      },
      notifyOwner: false,
    });
    expect(boosts?.groups.get(-100789)).toEqual({ notifyOwner: false });
    expect(boostRules(boosts, -100999)).toEqual({ thanks, notifyOwner: false });
  });

  it("thanks only in the groups listed when there is no default", () => {
    const boosts = bot(
      ["    boosts:", "      groups:", "        -100123:", "          thanks: Hi {name}"].join(
        "\n",
      ),
    )?.boosts;
    expect(boosts?.default).toBeUndefined();
    expect(boostRules(boosts, -100123)?.thanks?.text).toBe("Hi {name}");
    expect(boostRules(boosts, -100999)).toBeUndefined();
  });

  it("refuses thanks through the main session, helpers, and bad settings", () => {
    const thanks = (body: string) => () => bot(`    boosts:\n      thanks:\n${body}`);
    expect(thanks("        route: agent\n        text: Hi")).toThrow(
      /never reach the main session/,
    );
    expect(thanks("        route: triage\n        text: Hi")).toThrow(/not supported yet/);
    expect(thanks("        route: delegate\n        text: Hi")).toThrow(/not supported yet/);
    expect(thanks("        text: Hi {email}")).toThrow(/unknown placeholder \{email\}/);
    expect(thanks("        text: '  '")).toThrow(/non-empty/);
    expect(thanks("        visibility: loud\n        text: Hi")).toThrow(/public or ephemeral/);
    expect(thanks("        topic: 0\n        text: Hi")).toThrow(/topic/);
    expect(thanks("        format: rtf\n        text: Hi")).toThrow(/format/);
    expect(() => bot("    boosts:\n      notify-owner: yes please")).toThrow(/notify-owner/);
    expect(() => bot("    boosts:\n      groups:\n        42:\n          thanks: Hi")).toThrow(
      /negative/,
    );
    expect(
      parseConfig(
        `telegram:\n  a:\n    api-key: "${TOKEN}"\n    owner-id: 1\n    boosts:\n      colour: red\n`,
      ).warnings,
    ).toEqual([expect.stringMatching(/boosts: ignored unknown key "colour"/)]);
  });
});
