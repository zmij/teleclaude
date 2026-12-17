import { describe, expect, it } from "vitest";
import type { SettingsReport } from "../shared/settings.js";
import { type SettingsDeps, settings } from "./settings.js";

const REPORT: SettingsReport = {
  overrides: [{ setting: "budget-alert", by: "/budget_alert", config: "false", runtime: "true" }],
  fingerprint: "abc123",
  files: ["/home/me/.config/teleclaude/config.yaml"],
};

const SAVED: SettingsReport = {
  ...REPORT,
  saved: {
    files: ["/home/me/.config/teleclaude/config.yaml"],
    backups: ["/home/me/.config/teleclaude/config.yaml.bak-20261216-102030"],
  },
};

function fakes(options: { report?: SettingsReport; answer?: boolean; tty?: boolean } = {}) {
  const asked: unknown[] = [];
  const out: string[] = [];
  const err: string[] = [];
  const deps: SettingsDeps = {
    request: async (bot, ask) => {
      asked.push({ bot, ...ask });
      return ask.action === "save" ? SAVED : (options.report ?? REPORT);
    },
    ...(options.tty !== false && { ask: async () => options.answer ?? false }),
    out: (line) => out.push(line),
    err: (line) => err.push(line),
  };
  return { deps, asked, out, err };
}

describe("teleclaude settings", () => {
  it("lists the runtime settings next to the config's, and how to save them", async () => {
    const { deps, asked, out } = fakes();
    expect(await settings({ action: "list", bot: "my_bot" }, deps)).toBe(0);
    expect(asked).toEqual([{ bot: "my_bot", action: "list" }]);
    expect(out.join("\n")).toContain("- budget-alert: config false, now true (/budget_alert)");
    expect(out.join("\n")).toContain("teleclaude settings save writes them to");
  });

  it("saves after the owner's yes, with the fingerprint shown", async () => {
    const { deps, asked, out } = fakes({ answer: true });
    expect(await settings({ action: "save" }, deps)).toBe(0);
    expect(asked).toEqual([
      { bot: undefined, action: "list" },
      { bot: undefined, action: "save", expect: "abc123" },
    ]);
    expect(out.at(-1)).toMatch(/^Saved to .*config\.yaml \(backup: .*bak-20261216-102030\)/);
  });

  it("saves nothing on a no, or without a terminal and --yes; --yes saves without asking", async () => {
    const no = fakes({ answer: false });
    expect(await settings({ action: "save" }, no.deps)).toBe(1);
    expect(no.asked).toHaveLength(1);
    expect(no.out.at(-1)).toBe("Not saved.");

    const headless = fakes({ tty: false });
    expect(await settings({ action: "save" }, headless.deps)).toBe(1);
    expect(headless.asked).toHaveLength(1);
    expect(headless.err.join("\n")).toMatch(/add --yes/);

    const yes = fakes({ tty: false });
    expect(await settings({ action: "save", yes: true }, yes.deps)).toBe(0);
    expect(yes.asked).toHaveLength(2);
  });

  it("has nothing to save when the config alone decides", async () => {
    const { deps, asked, out } = fakes({
      report: { overrides: [], fingerprint: "e3b0", files: [] },
    });
    expect(await settings({ action: "save", yes: true }, deps)).toBe(0);
    expect(asked).toHaveLength(1);
    expect(out).toEqual(["No runtime settings override the config: it alone decides."]);
  });

  it("tells the switchboard's refusal", async () => {
    const { deps, err } = fakes();
    deps.request = async () => {
      throw new Error("no switchboard is running for bot my_bot");
    };
    expect(await settings({ action: "list", bot: "my_bot" }, deps)).toBe(1);
    expect(err).toEqual(["teleclaude settings: no switchboard is running for bot my_bot"]);
  });
});
