import { describe, expect, it } from "vitest";
import { type BotConfig, parseConfig } from "../shared/config.js";
import {
  type ConfigPart,
  ConfigReloadError,
  ConfigReloader,
  changedKeys,
  configKeyName,
} from "./config-reload.js";

// A fake token in the shape BotFather issues.
const TOKEN = "111111:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

/** The bot `alpha` from a config file's text (through the real parser). */
function botOf(extra: string): BotConfig {
  const config = parseConfig(
    `telegram:\n  alpha:\n    api-key: "${TOKEN}"\n    owner-id: 1001\n${extra}`,
    "config.yaml",
  );
  const bot = config.bots.get("alpha");
  if (bot === undefined) {
    throw new Error(config.invalidBots?.get("alpha") ?? "no bot alpha");
  }
  return bot;
}

const GITHUB = (apps: string) =>
  `    extensions:\n      github:\n        repos: [zmij/one]\n        apps:\n${apps}`;
const SLAVE = "          - { name: slave, app-id: 1, key: /k/slave.pem }\n";
const NEWBIE = "          - { name: newbie, app-id: 2, key: /k/newbie.pem }\n";

describe("changedKeys", () => {
  it("finds the keys that changed, comparing Maps and Secrets by content", () => {
    const before = botOf(`${GITHUB(SLAVE)}    quiet-notices: true\n`);
    expect([...changedKeys(before, botOf(`${GITHUB(SLAVE)}    quiet-notices: true\n`))]).toEqual(
      [],
    );
    expect([
      ...changedKeys(before, botOf(`${GITHUB(SLAVE + NEWBIE)}    quiet-notices: false\n`)),
    ]).toEqual(["quietNotices", "extensions"]);
    const otherToken = parseConfig(
      `telegram:\n  alpha:\n    api-key: "222222:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB"\n    owner-id: 1001\n${GITHUB(SLAVE)}    quiet-notices: true\n`,
      "config.yaml",
    ).bots.get("alpha") as BotConfig;
    expect([...changedKeys(before, otherToken)]).toEqual(["token"]);
  });

  it("takes a change of telegram.updates as one that needs a restart", async () => {
    const before = botOf("");
    const after = { ...before, telegram: { updates: "webhook" as const } };
    expect([...changedKeys(before, after)]).toEqual(["telegram"]);
    let next = before;
    const subject = new ConfigReloader({
      current: before,
      load: async () => next,
      parts: [],
      log: () => {},
    });
    next = after;
    expect(await subject.reload()).toEqual({
      unchanged: false,
      applied: [],
      restart: ["telegram"],
    });
  });

  it("names keys as the config writes them", () => {
    expect(configKeyName("quietNotices")).toBe("quiet-notices");
    expect(configKeyName("extensions")).toBe("extensions");
  });
});

describe("ConfigReloader", () => {
  /** A reloader whose config "file" the test rewrites, with an extensions part. */
  function reloader(first: BotConfig, part: Partial<ConfigPart> = {}) {
    let next: BotConfig | Error = first;
    const applied: BotConfig[] = [];
    const subject = new ConfigReloader({
      current: first,
      load: async () => {
        if (next instanceof Error) {
          throw next;
        }
        return next;
      },
      parts: [
        {
          keys: ["extensions"],
          apply: async (config) => {
            applied.push(config);
            return { applied: ["extensions.github"], restart: [] };
          },
          ...part,
        },
      ],
      log: () => {},
    });
    return {
      subject,
      applied,
      write: (config: BotConfig | Error) => {
        next = config;
      },
    };
  }

  it("applies a changed extension section, and names what needs a restart", async () => {
    const first = botOf(GITHUB(SLAVE));
    const { subject, applied, write } = reloader(first);
    expect(await subject.reload()).toEqual({ unchanged: true, applied: [], restart: [] });
    write(botOf(`${GITHUB(SLAVE + NEWBIE)}    quiet-notices: false\n`));
    expect(await subject.reload()).toEqual({
      unchanged: false,
      applied: ["extensions.github"],
      restart: ["quiet-notices"],
    });
    expect(applied).toHaveLength(1);
    expect(subject.current.extensions?.[0]?.value).toMatchObject({
      access: { apps: [{ name: "slave" }, { name: "newbie" }] },
    });
    // The restart stays pending; the extensions, applied, don't come again.
    expect(await subject.reload()).toEqual({
      unchanged: false,
      applied: [],
      restart: ["quiet-notices"],
    });
    expect(applied).toHaveLength(1);
  });

  it("refuses a config that doesn't load, or that a part refuses, keeping the running one", async () => {
    const first = botOf(GITHUB(SLAVE));
    const { subject, applied, write } = reloader(first, {
      check: (next) => {
        const section = next.extensions?.[0]?.value as
          | { access?: { apps?: unknown[] } }
          | undefined;
        if (section?.access?.apps?.length === 3) {
          throw new Error("extensions.github.apps: too many");
        }
      },
    });
    write(new Error("config.yaml: telegram.alpha.owner-id must be a number"));
    await expect(subject.reload()).rejects.toThrow(ConfigReloadError);
    await expect(subject.reload()).rejects.toThrow(/owner-id must be a number/);
    write(
      botOf(GITHUB(`${SLAVE}${NEWBIE}          - { name: third, app-id: 3, key: /k/3.pem }\n`)),
    );
    await expect(subject.reload()).rejects.toThrow(/too many/);
    expect(applied).toEqual([]);
    expect(subject.current).toBe(first);
  });
});
