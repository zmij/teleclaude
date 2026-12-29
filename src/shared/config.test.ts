import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  apiRootOf,
  type BotConfig,
  type Config,
  ConfigError,
  configuredTargets,
  DEFAULT_API_ROOT,
  DEFAULT_FACTS,
  DEFAULT_RUNNER_STALL,
  DEFAULT_TELEGRAM_BUDGET,
  defaultConfigPath,
  dmRoute,
  dmSession,
  formatDuration,
  isTenant,
  loadConfig,
  parseConfig,
  parseDuration,
  parseTagWatch,
  resolveBot,
  Secret,
  warningsFor,
} from "./config.js";
import { DEFAULT_SECRETARY_REFUSAL } from "./secretary.js";

// Fake tokens in the shape BotFather issues.
const mkdirIn = (dir: string, name: string) => mkdir(path.join(dir, name));

const TOKEN_A = "111111:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const TOKEN_B = "222222:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";

const twoBots = `
telegram:
  alpha_bot:
    api-key: "${TOKEN_A}"
    owner-id: 1001
  beta-bot:
    api-key: "${TOKEN_B}"
    owner-id: 1002
`;

describe("parseConfig", () => {
  describe("the bot's plans (custody:)", () => {
    const withCustody = (custody: string) =>
      `telegram:\n  a:\n    api-key: "${TOKEN_A}"\n    owner-id: 1\n    custody:\n${custody}`;

    it("takes plan names in order, each once; none without the key", () => {
      expect(
        parseConfig(withCustody("      plans: [max, pro, max]\n")).bots.get("a")?.custody,
      ).toEqual({ plans: ["max", "pro"] });
      expect(parseConfig(withCustody("      plans: []\n")).bots.get("a")?.custody).toEqual({
        plans: [],
      });
      expect(parseConfig(twoBots).bots.get("alpha_bot")?.custody).toBeUndefined();
    });

    it("refuses what is not a plan name", () => {
      expect(() => parseConfig(withCustody("      plans: [../x]\n"))).toThrow("is not a plan name");
      expect(() => parseConfig(withCustody("      plans: max\n"))).toThrow(
        "must be a list of plan names",
      );
    });
  });

  describe("the bot's envoy account (envoy:)", () => {
    const withEnvoy = (envoy: string) =>
      `telegram:\n  a:\n    api-key: "${TOKEN_A}"\n    owner-id: 1\n    envoy:\n${envoy}`;

    it("names one account; none without the key", () => {
      expect(parseConfig(withEnvoy("      account: personal\n")).bots.get("a")?.envoy).toEqual({
        account: "personal",
      });
      expect(parseConfig(twoBots).bots.get("alpha_bot")?.envoy).toBeUndefined();
    });

    it("refuses what is not an account's name, and ignores keys of uses not built yet", () => {
      expect(() => parseConfig(withEnvoy("      account: ../x\n"))).toThrow(
        "must name an account of envoy.yaml",
      );
      expect(
        parseConfig(withEnvoy("      account: personal\n      backfill: true\n")).bots.get("a")
          ?.envoy,
      ).toEqual({ account: "personal" });
    });

    it("takes a lazy backfill: off, full, or a span", () => {
      const lazy = (value: string) =>
        parseConfig(withEnvoy(`      account: personal\n      lazy-backfill: ${value}\n`)).bots.get(
          "a",
        )?.envoy?.lazyBackfill;
      expect(lazy("1y")).toEqual({ on: true, spanMs: 365 * 24 * 60 * 60 * 1000 });
      expect(lazy("full")).toEqual({ on: true });
      expect(lazy("off")).toEqual({ on: false });
      expect(() => lazy("forever")).toThrow("lazy-backfill must be off, full, or a span");
    });
  });

  describe("commands answering inline", () => {
    let dir: string;
    beforeEach(async () => {
      dir = await mkdtemp(path.join(tmpdir(), "teleclaude-inline-cmd-"));
      await writeFile(path.join(dir, "cat.mjs"), "");
    });
    afterEach(async () => {
      await rm(dir, { recursive: true, force: true });
    });
    const bot = (extra: string) =>
      `telegram:\n  a:\n    api-key: "${TOKEN_A}"\n    owner-id: 1\n${extra}`;
    const cat = (inline: string) =>
      `    commands:\n      cat:\n        description: A cat\n        handler: { type: code, dir: "${dir}", run: cat.mjs }\n${inline}`;

    it("makes a command's inline keyword a handler, with or without inline:", () => {
      const alone = parseConfig(bot(cat("        inline: true\n"))).bots.get("a")?.inline;
      expect(alone?.handlers.get("cat")).toMatchObject({ type: "command", command: "cat" });
      expect(alone?.stickerStash).toBe("owner");
      const merged = parseConfig(
        bot(
          `${cat("        inline: kitty\n")}    inline:\n      feedback: 1\n      sticker-stash: -1001\n`,
        ),
      ).bots.get("a")?.inline;
      expect(merged?.feedback).toBe(1);
      expect(merged?.stickerStash).toEqual({ chatId: -1001 });
      expect(merged?.handlers.get("kitty")).toMatchObject({ type: "command", command: "cat" });
    });

    it("takes a handler's keyword, a command's too, for the empty query", () => {
      const named = parseConfig(
        bot(`${cat("        inline: kitty\n")}    inline:\n      menu: kitty\n`),
      ).bots.get("a")?.inline;
      expect(named?.menu).toBe("kitty");
      expect(() =>
        parseConfig(bot(`${cat("        inline: kitty\n")}    inline:\n      menu: dog\n`)),
      ).toThrow(/inline\.menu: dog is not the keyword of a handler/);
    });

    it("takes a handler's env: names, and refuses bad ones", () => {
      const env = (list: string) =>
        bot(
          `    commands:\n      cat:\n        description: A cat\n        handler: { type: code, dir: "${dir}", run: cat.mjs, env: ${list} }\n`,
        );
      expect(
        parseConfig(env("[CAT_PACK, LC_ALL]")).bots.get("a")?.commands.get("cat")?.code?.handler
          .env,
      ).toEqual(["CAT_PACK", "LC_ALL"]);
      expect(
        parseConfig(bot(cat("")))
          .bots.get("a")
          ?.commands.get("cat")?.code?.handler.env,
      ).toBeUndefined();
      expect(() => parseConfig(env('["NOT-A-NAME"]'))).toThrow(/handler\.env must be a list/);
      expect(() => parseConfig(env("[CAT=cats]"))).toThrow(/handler\.env must be a list/);
      expect(() => parseConfig(env("[]"))).toThrow(/handler\.env must be a list/);
      expect(() => parseConfig(env("[NODE_OPTIONS]"))).toThrow(/can't pass NODE_OPTIONS/);
      expect(() => parseConfig(env("[TELECLAUDE_SDK]"))).toThrow(/can't pass TELECLAUDE_SDK/);
      expect(() => parseConfig(env("[A, A]"))).toThrow(/twice/);
    });

    it("opens a command handler to anyone only with its command, and a command's keyword with it", () => {
      const open = parseConfig(
        bot(
          `${cat("        access: any\n")}    inline:\n      handlers:\n        game: { type: command, command: cat, access: any }\n`,
        ),
      ).bots.get("a");
      expect(open?.inline?.handlers.get("game")?.access).toBe("any");
      expect(open?.commands.get("cat")).toMatchObject({ access: "any", code: { access: "any" } });
      expect(() =>
        parseConfig(
          bot(
            `${cat("")}    inline:\n      handlers:\n        game: { type: command, command: cat, access: any }\n`,
          ),
        ),
      ).toThrow(/access any needs .*commands\.cat\.access: any too/);
      // A command open to anyone answers its own keyword for anyone; others as before.
      const keyword = (access: string) =>
        parseConfig(bot(cat(`        inline: true\n${access}`)))
          .bots.get("a")
          ?.inline?.handlers.get("cat")?.access;
      expect(keyword("        access: any\n")).toBe("any");
      expect(keyword("")).toBe("access");
    });

    it("takes presses: any only on a code command open to anyone", () => {
      const presses = (extra: string) =>
        parseConfig(bot(cat(extra)))
          .bots.get("a")
          ?.commands.get("cat")?.code?.presses;
      expect(presses("        access: any\n        presses: any\n")).toBe("any");
      expect(presses("        access: any\n        presses: starter\n")).toBeUndefined();
      expect(presses("        access: any\n")).toBeUndefined();
      expect(() => presses("        presses: any\n")).toThrow(
        /cat\.presses is only for commands with a handler .* and access: any/,
      );
      expect(() => presses("        access: owner\n        presses: any\n")).toThrow(
        /cat\.presses is only for/,
      );
      expect(() => presses("        access: any\n        presses: everyone\n")).toThrow(
        /cat\.presses must be starter or any/,
      );
      // Not on a command without a handler, even one open to anyone.
      expect(() =>
        parseConfig(
          bot(
            "    commands:\n      hi:\n        description: Hi\n        response: hello\n        access: any\n        presses: any\n",
          ),
        ),
      ).toThrow(/hi\.presses is only for commands with a handler/);
    });

    it("ignores the old sticker-stash: upload with a warning", () => {
      const config = parseConfig(
        bot(`${cat("        inline: true\n")}    inline:\n      sticker-stash: upload\n`),
      );
      expect(config.bots.get("a")?.inline?.stickerStash).toBe("owner");
      expect(config.warnings).toEqual([
        expect.stringMatching(/sticker-stash: upload is no longer supported/),
      ]);
    });

    it("refuses a keyword taken by another handler, and command handlers of no code command", () => {
      expect(() =>
        parseConfig(
          bot(
            `${cat("        inline: true\n")}    inline:\n      handlers:\n        cat: { type: static, results: [{ title: t, text: t }] }\n`,
          ),
        ),
      ).toThrow(/keyword cat is already a handler/);
      expect(() =>
        parseConfig(
          bot("    inline:\n      handlers:\n        x: { type: command, command: dog }\n"),
        ),
      ).toThrow(/dog is not a command handled by code/);
      expect(() => parseConfig(bot("    inline:\n      feedback: 1\n"))).toThrow(
        /handlers must name at least one handler/,
      );
    });
  });

  it("reads a bot's inline block", () => {
    const config = parseConfig(
      `telegram:\n  a:\n    api-key: "${TOKEN_A}"\n    owner-id: 1\n    inline:\n      placeholder: hi\n      handlers:\n        x: { type: static, results: [{ title: t, text: t }] }`,
    );
    const inline = config.bots.get("a")?.inline;
    expect(inline?.placeholder).toBe("hi");
    expect([...(inline?.handlers.keys() ?? [])]).toEqual(["x"]);
    expect(
      parseConfig(`telegram:\n  a:\n    api-key: "${TOKEN_A}"\n    owner-id: 1`).bots.get("a")
        ?.inline,
    ).toBe(undefined);
  });

  it("parses bots, default-bot and projects", () => {
    const config = parseConfig(
      `${twoBots}
default-bot: alpha_bot
projects:
  /srv/work: beta-bot
  ~/src/teleclaude: alpha_bot
`,
    );

    expect([...config.bots.keys()]).toEqual(["alpha_bot", "beta-bot"]);
    const alpha = config.bots.get("alpha_bot");
    expect(alpha?.ownerId).toBe(1001);
    expect(alpha?.token.reveal()).toBe(TOKEN_A);
    expect(config.defaultBot).toBe("alpha_bot");
    expect(config.projects).toEqual(
      new Map([
        ["/srv/work", "beta-bot"],
        [path.join(homedir(), "src/teleclaude"), "alpha_bot"],
      ]),
    );
  });

  it.each([
    ["invalid YAML", "telegram: [unclosed", /invalid YAML/],
    ["a non-mapping root", "- just a list", /must be a mapping/],
    ["no telegram section", "default-bot: x", /at least one bot/],
    ["a non-mapping telegram section", "telegram: [a]", /telegram must be a mapping/],
    ["no bots", "telegram: {}", /at least one bot/],
    [
      "an invalid bot name",
      `telegram:\n  "bad name":\n    api-key: "${TOKEN_A}"\n    owner-id: 1`,
      /bot names may contain only/,
    ],
    ["a malformed token", "telegram:\n  a:\n    api-key: nope\n    owner-id: 1", /api-key must/],
    [
      "a non-numeric owner-id",
      `telegram:\n  a:\n    api-key: "${TOKEN_A}"\n    owner-id: "@me"`,
      /owner-id must be your numeric/,
    ],
    ["an unknown default-bot", `${twoBots}\ndefault-bot: gamma`, /default-bot must name a bot/],
    [
      "an inline apps handler without apps",
      `telegram:\n  a:\n    api-key: "${TOKEN_A}"\n    owner-id: 1\n    inline:\n      handlers:\n        app: { type: apps }`,
      /inline\.handlers\.app: an apps handler needs apps:/,
    ],
    [
      "a bad inline block",
      `telegram:\n  a:\n    api-key: "${TOKEN_A}"\n    owner-id: 1\n    inline:\n      discovery: model\n      handlers:\n        x: { type: static, results: [{ title: t, text: t }] }`,
      /telegram\.a\.inline\.discovery must be keywords or triage/,
    ],
    [
      "a project mapped to an unknown bot",
      `${twoBots}\nprojects:\n  /srv/x: gamma`,
      /must name a bot/,
    ],
    [
      "a relative project directory",
      `${twoBots}\nprojects:\n  src/x: alpha_bot`,
      /must be absolute/,
    ],
  ])("rejects %s", (_name, text, message) => {
    expect(() => parseConfig(text)).toThrow(ConfigError);
    expect(() => parseConfig(text)).toThrow(message);
  });

  it("ignores unknown keys with a warning naming each, so a newer file still loads", () => {
    const config = parseConfig(
      `${twoBots}\nbots: {}\ntelegram-test:\n  t:\n    api-key: "${TOKEN_B}"\n    owner-id: 1\n    ower-id: 2\n    quantum: { on: true }\n    retention: 7d\n    retnetion: 1d`,
    );
    expect(config.bots.size).toBe(3);
    expect(config.warnings).toEqual([
      'config: ignored unknown key "bots" (written for a newer teleclaude?)',
      'config: telegram-test.t: ignored unknown key "ower-id" (did you mean "owner-id"?)',
      'config: telegram-test.t: ignored unknown key "quantum" (written for a newer teleclaude?)',
      'config: telegram-test.t: ignored unknown key "retnetion" (did you mean "retention"?)',
    ]);
    expect(parseConfig(twoBots).warnings).toBeUndefined();
  });

  it("shows a warning about a bot's own section to that bot only, and shared ones to all", () => {
    const config = parseConfig(
      `${twoBots}\nbots: {}\ntelegram-test:\n  t:\n    api-key: "${TOKEN_B}"\n    owner-id: 1\n    quantum: { on: true }`,
    );
    const shared = 'config: ignored unknown key "bots" (written for a newer teleclaude?)';
    const own =
      'config: telegram-test.t: ignored unknown key "quantum" (written for a newer teleclaude?)';
    expect(warningsFor(config, "test:t")).toEqual([shared, own]);
    expect(warningsFor(config, "alpha_bot")).toEqual([shared]);
    expect(warningsFor(config, "beta-bot")).toEqual([shared]);
    // Without a bot (doctor over all bots): every warning.
    expect(warningsFor(config)).toEqual([shared, own]);
  });

  it("never puts a token in an error message", () => {
    const text = `telegram:\n  a:\n    api-key: "${TOKEN_A}"\n    owner-id: -5`;
    expect(() => parseConfig(text)).toThrow(ConfigError);
    try {
      parseConfig(text);
    } catch (error) {
      expect((error as Error).message).not.toContain(TOKEN_A);
    }
  });
});

describe("retention", () => {
  const DAY = 24 * 60 * 60 * 1000;

  it("defaults to one week", () => {
    expect(parseConfig(twoBots).bots.get("alpha_bot")?.retentionMs).toBe(7 * DAY);
  });

  it("applies the top-level setting, overridden per bot", () => {
    const config = parseConfig(`retention: 2m
telegram:
  a:
    api-key: "${TOKEN_A}"
    owner-id: 1
  b:
    api-key: "${TOKEN_B}"
    owner-id: 1
    retention: 1y
`);
    expect(config.bots.get("a")?.retentionMs).toBe(60 * DAY);
    expect(config.bots.get("b")?.retentionMs).toBe(365 * DAY);
  });

  it.each([
    ["12h", 12 * 60 * 60 * 1000],
    ["1d", DAY],
    ["1w", 7 * DAY],
    ["2m", 60 * DAY],
    ["1y", 365 * DAY],
    [" 3 D ", 3 * DAY],
  ])("parses %j", (text, ms) => {
    expect(parseDuration(text)).toBe(ms);
  });

  it.each(["", "1", "w", "0d", "-1d", "1.5d", "1 week", 7])("rejects %j", (value) => {
    expect(() => parseDuration(value, "retention")).toThrow(/retention must be a duration/);
  });

  it("formats durations in the largest exact unit", () => {
    expect(formatDuration(7 * DAY)).toBe("1w");
    expect(formatDuration(60 * DAY)).toBe("2m");
    expect(formatDuration(3 * DAY)).toBe("3d");
    expect(formatDuration(36 * 60 * 60 * 1000)).toBe("36h");
  });

  it("rejects an invalid retention in the config", () => {
    expect(() => parseConfig(`${twoBots}\nretention: forever`)).toThrow(
      /retention must be a duration/,
    );
  });
});

describe("pins and the keep reaction", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const config = (extra: string) =>
    parseConfig(`telegram:
  a:
    api-key: "${TOKEN_A}"
    owner-id: 1
${extra}`);
  const bot = (extra: string) => config(extra).bots.get("a");
  /** Unknown keys are ignored with a warning naming them: `pattern` matches the only one. */
  const ignores = (extra: string, pattern: RegExp) => {
    expect(config(extra).warnings).toEqual([expect.stringMatching(pattern)]);
  };

  it("defaults to pins kept for ever, from allowed users, and no keep reaction", () => {
    const config = bot("");
    expect(config?.pinnedRetentionMs).toBeUndefined();
    expect(config?.pinsFrom).toBe("allowed");
    expect(config?.keepReaction).toBeUndefined();
  });

  it("reads the settings", () => {
    const config = bot(`    pinned-retention: 1y
    pins-from: anyone
    keep-reaction: "❤️"`);
    expect(config?.pinnedRetentionMs).toBe(365 * DAY);
    expect(config?.pinsFrom).toBe("anyone");
    expect(config?.keepReaction).toBe("❤");
    expect(bot("    pinned-retention: forever\n    keep-reaction: true")?.keepReaction).toBe("✍");
    expect(bot("    keep-reaction: custom:123")?.keepReaction).toBe("custom:123");
    expect(bot("    keep-reaction: off")?.keepReaction).toBeUndefined();
  });

  it("sends the switchboard's lifecycle notices quietly unless quiet-notices is off", () => {
    expect(bot("")?.quietNotices).toBe(true);
    expect(bot("    quiet-notices: false")?.quietNotices).toBe(false);
    expect(bot("")?.dmTopics).toBeUndefined();
    expect(bot("    dm-topics: false")?.dmTopics).toBe(false);
    expect(bot("    dm-topics:\n      status: false")?.dmTopics).toEqual({ status: false });
    expect(bot("    dm-topics:\n      status: true")?.dmTopics).toBeUndefined();
    expect(() => bot("    dm-topics:\n      sideboard: false")).toThrow(/unknown key: sideboard/);
    expect(() => bot("    dm-topics: sometimes")).toThrow(/dm-topics must be/);
    expect(() => bot("    quiet-notices: sometimes")).toThrow(
      /quiet-notices must be true or false/,
    );
  });

  it("reads roles: the default, defined roles, and the built-in front desk (roles)", () => {
    expect(bot("")?.roles).toBeUndefined();
    const roles = bot(
      "    roles:\n      default: designer\n      designer:\n        dispatch: first-available\n        offline: front-desk\n      front-desk:\n        offline: hold",
    )?.roles;
    expect(roles?.default).toBe("designer");
    expect(roles?.defined.get("designer")).toEqual({
      dispatch: "first-available",
      offline: "front-desk",
    });
    // The front desk is built in: only dispatch and offline are tuned.
    expect(roles?.defined.get("front-desk")).toEqual({ dispatch: "one-active", offline: "hold" });
    const plain = bot("    roles:\n      coder: { dispatch: all }")?.roles;
    expect(plain?.default).toBe("generic");
    // What its holders must or should have: warnings for the owner, never routing.
    const conditioned = bot(
      '    roles:\n      dev:\n        dispatch: pick\n        require: os=linux|darwin\n        prefer: [capability=codex, "mode=headless"]',
    )?.roles;
    expect(conditioned?.defined.get("dev")).toEqual({
      dispatch: "pick",
      require: [{ key: "os", values: ["linux", "darwin"] }],
      prefer: [
        { key: "capability", values: ["codex"] },
        { key: "mode", values: ["headless"] },
      ],
    });
    expect(() => bot("    roles:\n      dev: { dispatch: all, require: cpu=fast }")).toThrow(
      /roles\.dev\.require: "cpu" is not a key/,
    );
    expect(() => bot("    roles:\n      dev: { dispatch: all, prefer: os }")).toThrow(
      /is not a condition/,
    );
    expect([...(plain?.defined.keys() ?? [])]).toEqual(["front-desk", "coder"]);
  });

  it("reads a role's settings rights and GitHub App", () => {
    const roles = bot(
      "    roles:\n      admin: { dispatch: all, settings: true }\n      dev: { dispatch: all, github-app: slave-bot, settings: false }",
    )?.roles;
    expect(roles?.defined.get("admin")).toEqual({ dispatch: "all", settings: true });
    // settings: false is the default, kept as unset.
    expect(roles?.defined.get("dev")).toEqual({ dispatch: "all", githubApp: "slave-bot" });
    expect(() => bot("    roles:\n      dev: { dispatch: all, settings: yes-please }")).toThrow(
      /roles\.dev\.settings must be true or false/,
    );
    expect(() => bot("    roles:\n      dev: { dispatch: all, github-app: 'no spaces' }")).toThrow(
      /must name one of the bot's GitHub Apps/,
    );
  });

  it("reads whose session messages a role takes as instructions (instructions-from)", () => {
    const roles = bot(
      [
        "    roles:",
        "      artist:",
        "        dispatch: first-available",
        "        instructions-from:",
        "          - { role: dev, people: [owner, creator] }",
        "          - { role: front-desk }",
        "          - { role: dev, triggered-by: [github-webhook] }",
        "          - { role: generic, people: dm }",
        "      dev: { dispatch: all }",
      ].join("\n"),
    )?.roles;
    expect(roles?.defined.get("artist")?.instructionsFrom).toEqual([
      { role: "dev", people: ["owner", "creator"] },
      { role: "front-desk" },
      { role: "dev", triggeredBy: ["github-webhook"] },
      { role: "generic", people: ["dm"] },
    ]);
    const with_ = (entry: string) =>
      bot(
        `    roles:\n      dev: { dispatch: all }\n      artist:\n        dispatch: all\n        instructions-from: ${entry}`,
      );
    expect(() => with_("[{ role: designer }]")).toThrow(
      /roles\.artist\.instructions-from\[0\]\.role: designer is not a defined role/,
    );
    expect(() => with_("[{ role: dev, people: [admin] }]")).toThrow(
      /instructions-from\[0\]\.people\[0\]: "admin" is not an access level \(owner, creator, dm, group, stranger\)/,
    );
    expect(() => with_("[{ role: dev, triggered-by: [cron] }]")).toThrow(
      /instructions-from\[0\]\.triggered-by\[0\]: "cron" is not a trigger kind \(github-webhook, github-poll/,
    );
    expect(() => with_("[{ people: [owner] }]")).toThrow(
      /instructions-from\[0\]\.role is required/,
    );
    expect(() => with_("[{ role: dev, people: [] }]")).toThrow(
      /must list at least one access level/,
    );
    expect(() => with_("[{ role: dev, peple: [owner] }]")).toThrow(/unknown key "peple"/);
    expect(() => with_("{ role: dev }")).toThrow(/instructions-from must be a list/);
  });

  it("reads a role's response policy: each (the default), collect or one", () => {
    const roles = bot(
      "    roles:\n      reviewer: { dispatch: all, response: collect }\n      coder: { dispatch: all, response: each }",
    )?.roles;
    expect(roles?.defined.get("reviewer")).toEqual({ dispatch: "all", response: "collect" });
    expect(roles?.defined.get("coder")).toEqual({ dispatch: "all" });
    expect(
      bot("    roles:\n      qa: { dispatch: all, response: one }")?.roles?.defined.get("qa"),
    ).toEqual({ dispatch: "all", response: "one" });
    expect(
      bot(
        "    roles:\n      qa: { dispatch: all, response: one, claim-expiry: 10m }",
      )?.roles?.defined.get("qa"),
    ).toEqual({ dispatch: "all", response: "one", claimExpiry: 600_000 });
    expect(() =>
      bot("    roles:\n      qa: { dispatch: all, response: collect, claim-expiry: 10m }"),
    ).toThrow(/roles\.qa\.claim-expiry: only a role with response: one has one/);
    expect(() =>
      bot("    roles:\n      qa: { dispatch: all, response: one, claim-expiry: soon }"),
    ).toThrow(/roles\.qa\.claim-expiry must be a duration/);
    expect(() => bot("    roles:\n      qa: { dispatch: all, response: all }")).toThrow(
      /roles\.qa: response must be each, collect, one/,
    );
  });

  it("reads instructions and tool rules for sessions and roles (#255)", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "teleclaude-instructions-"));
    try {
      const file = path.join(dir, "coder.md");
      await writeFile(file, "Write tests first.");
      const roles = bot(
        `    instructions: "  Be brief.  "
    roles:
      front-desk: { instructions: Triage only. }
      coder:
        dispatch: all
        instructions-file: ${file}
        tools:
          allow: [Read, "Bash(git status:*)"]
          deny: ["mcp__teleclaude__*"]`,
      )?.roles;
      expect(roles?.instructions).toEqual({ text: "Be brief." });
      expect(roles?.defined.get("front-desk")).toEqual({
        dispatch: "one-active",
        instructions: { text: "Triage only." },
      });
      expect(roles?.defined.get("coder")).toEqual({
        dispatch: "all",
        instructions: { file },
        tools: { allow: ["Read", "Bash(git status:*)"], deny: ["mcp__teleclaude__*"] },
      });
      // Bot-wide instructions alone keep the built-in roles.
      const alone = bot(`    instructions-file: ${file}`)?.roles;
      expect(alone?.instructions).toEqual({ file });
      expect([...(alone?.defined.keys() ?? [])]).toEqual(["front-desk"]);
      expect(() => bot(`    instructions: a\n    instructions-file: ${file}`)).toThrow(
        /instructions or instructions-file, not both/,
      );
      expect(() => bot(`    instructions-file: ${path.join(dir, "gone.md")}`)).toThrow(
        /instructions-file/,
      );
      expect(() => bot("    roles:\n      coder: { dispatch: all, tools: [Read] }")).toThrow(
        /roles\.coder\.tools must be a mapping/,
      );
      expect(() =>
        bot('    roles:\n      coder: { dispatch: all, tools: { deny: ["rm -rf /"] } }'),
      ).toThrow(/tools\.deny\[0\] must be a tool rule/);
      ignores(
        "    roles:\n      coder: { dispatch: all, tools: { ask: [Read] } }",
        /roles\.coder\.tools: ignored unknown key "ask"/,
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("reads scheduled jobs, and refuses broken ones (docs/jobs.md)", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "teleclaude-jobs-"));
    try {
      await writeFile(path.join(dir, "job.mjs"), "");
      const handler = `handler: { type: code, dir: "${dir}", run: job.mjs }`;
      const job = (name: string, fields: string) =>
        bot(`    jobs:\n      ${name}: { ${fields} }`)?.jobs?.get(name);
      expect(
        job(
          "hourly-cats",
          `schedule: "7 * * * *", timezone: Europe/Paris, chat: -1001, thread: 5, ${handler}, limits: { timeout: 30s }`,
        ),
      ).toMatchObject({
        schedule: { text: "7 * * * *", timezone: "Europe/Paris" },
        chatId: -1001,
        threadId: 5,
        code: { handler: { dir, run: "job.mjs" }, access: "owner", limits: { timeoutMs: 30_000 } },
      });
      expect(job("mine", `schedule: "0 9 * * *", ${handler}`)).not.toHaveProperty("chatId");
      expect(bot("")?.jobs).toBeUndefined();
      // The jail's opt-out, and the program's declared calls and chats.
      expect(
        job(
          "boxed",
          `schedule: "0 9 * * *", unjailed: false, capabilities: { calls: [send, timer], chats: [-1001, owner] }, ${handler}`,
        ),
      ).toMatchObject({
        unjailed: false,
        code: { capabilities: { calls: ["send", "timer"], chats: [-1001, "owner"] } },
      });
      const refused: [string, string, RegExp][] = [
        [
          "a",
          `schedule: "7 * * * *", unjailed: yes please, ${handler}`,
          /unjailed must be true or false/,
        ],
        [
          "a",
          `schedule: "7 * * * *", capabilities: { calls: [fly] }, ${handler}`,
          /calls must list/,
        ],
        [
          "a",
          `schedule: "7 * * * *", capabilities: { calls: [send], chats: [me] }, ${handler}`,
          /chats must list chat ids/,
        ],
        ["a", handler, /jobs\.a\.schedule is required/],
        ["a", `schedule: "7 * * *", ${handler}`, /jobs\.a\.schedule: .*five fields/],
        ["a", `schedule: "7 * * * *", timezone: Nowhere, ${handler}`, /not a time zone/],
        ["a", `schedule: "7 * * * *"`, /jobs\.a\.handler/],
        ["a", `schedule: "7 * * * *", thread: 5, ${handler}`, /thread needs chat/],
        ["a", `schedule: "7 * * * *", limits: { rate: 1/s }, ${handler}`, /no rate/],
        ["Cats!", `schedule: "7 * * * *", ${handler}`, /a job's name is/],
      ];
      for (const [name, fields, message] of refused) {
        expect(() => job(name, fields)).toThrow(message);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("reads a deterministic pick's handler, with a short default timeout (roles)", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "teleclaude-pick-"));
    try {
      await writeFile(path.join(dir, "pick.mjs"), "");
      const handler = `handler: { type: code, dir: "${dir}", run: pick.mjs }`;
      const picks = bot(
        `    roles:\n      a: { dispatch: pick, pick: { route: deterministic, ${handler} } }\n      b: { dispatch: pick, pick: { route: deterministic, ${handler}, limits: { timeout: 3s } } }`,
      )?.roles?.defined;
      expect(picks?.get("a")?.pick).toMatchObject({
        route: "deterministic",
        handler: { handler: { type: "code", dir, run: "pick.mjs" }, limits: { timeoutMs: 10_000 } },
      });
      expect(picks?.get("b")?.pick).toMatchObject({ handler: { limits: { timeoutMs: 3000 } } });
      expect(() =>
        bot(
          `    roles:\n      a: { dispatch: pick, pick: { route: deterministic, ${handler}, limits: { rate: 1/s } } }`,
        ),
      ).toThrow(/limits\.rate: a pick runs for each piece of work/);
      expect(() =>
        bot(
          `    roles:\n      a: { dispatch: pick, pick: { route: triage, instructions: x, ${handler} } }`,
        ),
      ).toThrow(/handler and limits are for route deterministic/);
      expect(() =>
        bot(
          `    roles:\n      a: { dispatch: pick, pick: { route: deterministic, handler: { type: code, dir: "${dir}", run: gone.mjs } } }`,
        ),
      ).toThrow(/gone\.mjs/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("refuses roles that are not valid, naming what is wrong (roles)", () => {
    expect(() => bot("    roles:\n      coder: {}")).toThrow(/roles\.coder: dispatch is required/);
    expect(() => bot("    roles:\n      coder: { dispatch: sometimes }")).toThrow(
      /dispatch must be one of one-active, all, first-available, round-robin, pick/,
    );
    expect(() => bot("    roles:\n      coder: { dispatch: all, offline: drop }")).toThrow(
      /offline must be hold or front-desk/,
    );
    ignores(
      "    roles:\n      coder: { dispatch: all, model: opus }",
      /roles\.coder: ignored unknown key "model"/,
    );
    expect(() => bot("    roles:\n      Coder: { dispatch: all }")).toThrow(
      /a role.s name has lowercase letters/,
    );
    expect(() => bot("    roles:\n      generic: { dispatch: all }")).toThrow(/generic/);
    expect(() => bot("    roles:\n      default: coder")).toThrow(
      /roles\.default: coder is not a defined role/,
    );
    expect(() => bot("    roles: [coder]")).toThrow(/roles must be a mapping/);
    // A pick role says where its holder is chosen: the switchboard, or a model.
    const picks = bot(
      "    roles:\n      a: { dispatch: pick, pick: { route: deterministic } }\n      b: { dispatch: pick, pick: { route: triage, instructions: Choose one., model: haiku } }",
    )?.roles?.defined;
    expect(picks?.get("a")?.pick).toEqual({ route: "deterministic" });
    expect(picks?.get("b")?.pick).toEqual({
      route: "triage",
      instructions: "Choose one.",
      model: "haiku",
    });
    expect(() => bot("    roles:\n      a: { dispatch: pick, pick: { route: agent } }")).toThrow(
      /route: agent is not allowed here/,
    );
    expect(() => bot("    roles:\n      a: { dispatch: pick, pick: { route: triage } }")).toThrow(
      /needs instructions/,
    );
    expect(() =>
      bot("    roles:\n      a: { dispatch: all, pick: { route: deterministic } }"),
    ).toThrow(/only a role with dispatch: pick/);
    // An invalid roles: spares the other bots (#253).
    const both = parseConfig(
      `telegram:\n  a:\n    api-key: "${TOKEN_A}"\n    owner-id: 1\n    roles:\n      coder: {}\n  b:\n    api-key: "${TOKEN_B}"\n    owner-id: 2\n`,
    );
    expect(both.bots.has("b")).toBe(true);
    expect(both.invalidBots?.get("a")).toMatch(/dispatch is required/);
  });

  it("routes by role: role: on any route, checked against roles: (roles, step 2)", () => {
    const roles = "    roles:\n      reviewer: { dispatch: round-robin }\n";
    const config = bot(
      `${roles}    commands:\n      review: { description: Review it, role: reviewer }\n    tags:\n      bug: { role: reviewer }\n    dms:\n      role: reviewer\n      users:\n        42: { session: alice }\n`,
    );
    expect(config?.commands.get("review")).toEqual({ description: "Review it", role: "reviewer" });
    expect(config?.tags.find((watch) => watch.tag === "bug")).toMatchObject({
      route: "agent",
      role: "reviewer",
    });
    expect(dmSession(config?.dms, 43)).toEqual({ role: "reviewer" });
    // A user's own entry wins as a whole.
    expect(dmSession(config?.dms, 42)).toEqual({ session: "alice" });
    // The built-in front desk can be named without roles:.
    expect(bot("    tags:\n      ask: { role: front-desk }\n")?.tags[0]).toMatchObject({
      role: "front-desk",
    });
    expect(() => bot("    tags:\n      bug: { role: reviewer }\n")).toThrow(
      /routes name role reviewer, which roles: does not define/,
    );
    expect(() => bot("    tags:\n      bug: { role: generic }\n")).toThrow(/generic means no role/);
    expect(() => bot(`${roles}    tags:\n      bug: { role: reviewer, session: x }\n`)).toThrow(
      /give session or role, not both/,
    );
    expect(() =>
      bot(`${roles}    commands:\n      r: { description: R, role: reviewer, session: x }\n`),
    ).toThrow(/give session or role, not both/);
    expect(() => bot("    tags:\n      bug: { role: Reviewer }\n")).toThrow(
      /role must be a role's name/,
    );
  });

  it("holds messages for an away session unless offline is front-desk (#225)", () => {
    expect(bot("")?.offline).toBeUndefined();
    expect(bot("    offline: hold")?.offline).toBeUndefined();
    expect(bot("    offline: front-desk")?.offline).toBe("front-desk");
    expect(() => bot("    offline: drop")).toThrow(/offline must be hold or front-desk/);
  });

  it("streams drafts only when stream-drafts is on", () => {
    expect(bot("")?.streamDrafts).toBeUndefined();
    expect(bot("    stream-drafts: false")?.streamDrafts).toBeUndefined();
    expect(bot("    stream-drafts: true")?.streamDrafts).toBe(true);
    expect(() => bot("    stream-drafts: yes please")).toThrow(
      /stream-drafts must be true or false/,
    );
  });

  it("reads the runner's progress and drafts settings", () => {
    expect(bot("")?.runner).toBeUndefined();
    expect(bot("    runner:\n      progress: each")?.runner).toEqual({
      progress: "each",
      drafts: true,
      updates: true,
      releases: "manual",
      stall: DEFAULT_RUNNER_STALL,
    });
    expect(bot("    runner: {}")?.runner).toEqual({
      progress: "line",
      drafts: true,
      updates: true,
      releases: "manual",
      stall: DEFAULT_RUNNER_STALL,
    });
    expect(bot("    runner:\n      drafts: false")?.runner).toEqual({
      progress: "line",
      drafts: false,
      updates: true,
      releases: "manual",
      stall: DEFAULT_RUNNER_STALL,
    });
    expect(bot("    runner:\n      updates: false")?.runner?.updates).toBe(false);
    for (const mode of ["manual", "ask", "auto"]) {
      expect(bot(`    runner:\n      updates: ${mode}`)?.runner).toMatchObject({
        updates: true,
        releases: mode,
      });
    }
    expect(bot("    runner:\n      brief: true")?.runner?.brief).toBe(true);
    expect(bot("    runner:\n      brief: false")?.runner).not.toHaveProperty("brief");
    expect(() => bot("    runner:\n      brief: daily")).toThrow(
      /runner.brief must be true or false/,
    );
    expect(() => bot("    runner:\n      updates: sometimes")).toThrow(
      /runner.updates must be true, false, manual, ask, auto/,
    );
    expect(() => bot("    runner:\n      drafts: maybe")).toThrow(
      /runner.drafts must be true or false/,
    );
    expect(bot("    runner:\n      stall: false")?.runner?.stall).toBe(false);
    expect(
      bot("    runner:\n      stall:\n        model: 90s\n        tool: 1h")?.runner?.stall,
    ).toEqual({
      ...DEFAULT_RUNNER_STALL,
      model: 90_000,
      tool: 3_600_000,
    });
    expect(() => bot("    runner:\n      stall:\n        tool: forever")).toThrow(
      /runner.stall.tool must be a duration/,
    );
    expect(() => bot("    runner:\n      progress: loud")).toThrow(
      /runner.progress must be one of none, line, throttled, summary, each/,
    );
    ignores("    runner:\n      colour: red", /telegram\.a\.runner: ignored unknown key "colour"/);
  });

  it("reads the runner's throttled and summary progress, its interval, and typing: false", () => {
    expect(bot("    runner:\n      progress: summary")?.runner?.progress).toBe("summary");
    const throttled = bot("    runner:\n      progress: throttled\n      progress-interval: 30s");
    expect(throttled?.runner).toMatchObject({ progress: "throttled", progressIntervalMs: 30_000 });
    expect(bot("    runner:\n      progress: throttled")?.runner).not.toHaveProperty(
      "progressIntervalMs",
    );
    expect(() => bot("    runner:\n      progress-interval: soon")).toThrow(
      /runner.progress-interval must be a duration/,
    );
    expect(bot("    runner:\n      typing: false")?.runner?.typing).toBe(false);
    expect(bot("    runner:\n      typing: true")?.runner).not.toHaveProperty("typing");
    expect(() => bot("    runner:\n      typing: sometimes")).toThrow(
      /runner.typing must be true or false/,
    );
  });

  it("reads the per-chat budget of Telegram calls", () => {
    expect(bot("")?.telegram?.budget).toBeUndefined();
    expect(bot("    telegram:\n      budget: off")?.telegram?.budget).toBe(false);
    expect(
      bot("    telegram:\n      budget:\n        per-chat: 30/min\n        burst: 3")?.telegram
        ?.budget,
    ).toEqual({ perMinute: 30, burst: 3 });
    expect(bot("    telegram:\n      budget:\n        per-chat: 1/s")?.telegram?.budget).toEqual({
      perMinute: 60,
      burst: DEFAULT_TELEGRAM_BUDGET.burst,
    });
    expect(() => bot("    telegram:\n      budget:\n        per-chat: lots")).toThrow(
      /telegram.budget.per-chat must be a rate such as 20\/min/,
    );
    expect(() => bot("    telegram:\n      budget:\n        burst: 0")).toThrow(
      /telegram.budget.burst must be a whole number from 1 to 100/,
    );
  });

  it("starts the switchboard in a systemd scope unless switchboard.scope is off, top level or per bot", () => {
    expect(bot("")?.switchboardScope).toBe(true);
    expect(bot("    switchboard:\n      scope: false")?.switchboardScope).toBe(false);
    const top = (text: string) =>
      parseConfig(`switchboard:
  scope: false
telegram:
  a:
    api-key: "${TOKEN_A}"
    owner-id: 1
${text}`).bots.get("a");
    expect(top("")?.switchboardScope).toBe(false);
    expect(top("    switchboard:\n      scope: true")?.switchboardScope).toBe(true);
    expect(top("    switchboard: {}")?.switchboardScope).toBe(false);
    expect(() => bot("    switchboard:\n      scope: maybe")).toThrow(
      /scope must be true or false/,
    );
    ignores("    switchboard:\n      detach: true", /ignored unknown key "detach"/);
  });

  it("alerts the owner about every kind, 30 minutes apart, unless alerts says otherwise", () => {
    const all = { polling: true, "telegram-errors": true, transcription: true, store: true };
    expect(bot("")?.alerts).toEqual({ kinds: all, cooldownMs: 30 * 60 * 1000 });
    expect(bot("    alerts: true")?.alerts.kinds).toEqual(all);
    expect(Object.values(bot("    alerts: false")?.alerts.kinds ?? {})).toEqual([
      false,
      false,
      false,
      false,
    ]);
    const some = bot("    alerts:\n      cooldown: 2h\n      telegram-errors: false");
    expect(some?.alerts).toEqual({
      kinds: { ...all, "telegram-errors": false },
      cooldownMs: 2 * 60 * 60 * 1000,
    });
    expect(() => bot("    alerts:\n      polling: maybe")).toThrow(
      /alerts\.polling must be true or false/,
    );
    ignores("    alerts:\n      disk: false", /ignored unknown key "disk"/);
    expect(() => bot("    alerts:\n      cooldown: soon")).toThrow(/alerts\.cooldown/);
    expect(bot("    alerts:\n      via: '@other_bot'")?.alerts.via).toBe("other_bot");
    expect(bot("")?.alerts.via).toBeUndefined();
    expect(() => bot("    alerts:\n      via: 3")).toThrow(/alerts\.via must be the name/);
  });

  it("refuses strangers 3 times an hour and asks the owner by default", () => {
    expect(bot("")?.strangers).toEqual({
      route: "refuse",
      ratePerHour: 3,
      askOwner: true,
      groups: new Map(),
    });
  });

  it("reads strangers with per-group overrides", () => {
    const config = bot(
      [
        "    strangers:",
        "      refusal: Ask the owner for access.",
        "      rate-per-hour: 5",
        "      ask-owner: false",
        "      groups:",
        "        -100123:",
        "          route: ignore",
        "        -100456:",
        "          refusal: Not here.",
      ].join("\n"),
    )?.strangers;
    expect(config?.route).toBe("refuse");
    expect(config?.refusal).toBe("Ask the owner for access.");
    expect(config?.askOwner).toBe(false);
    expect(config?.groups.get(-100123)).toEqual({
      route: "ignore",
      refusal: "Ask the owner for access.",
      ratePerHour: 5,
    });
    expect(config?.groups.get(-100456)).toEqual({
      route: "refuse",
      refusal: "Not here.",
      ratePerHour: 5,
    });
  });

  it("refuses bad strangers settings", () => {
    expect(() => bot("    strangers:\n      route: triage")).toThrow(/not supported here yet/);
    expect(() => bot("    strangers:\n      route: agent")).toThrow(/never reach the main session/);
    expect(() => bot("    strangers:\n      route: shout")).toThrow(/refuse or ignore/);
    expect(() => bot("    strangers:\n      rate-per-hour: 0")).toThrow(/rate-per-hour/);
    expect(() =>
      bot("    strangers:\n      groups:\n        42:\n          route: ignore"),
    ).toThrow(/negative/);
    ignores("    strangers:\n      colour: red", /ignored unknown key "colour"/);
  });

  it("has no welcome settings unless configured", () => {
    expect(bot("")?.welcome).toBeUndefined();
  });

  it("reads welcome settings: a default, and groups taking each key from it", () => {
    const welcome = bot(
      [
        "    welcome:",
        "      stranger:",
        "        text: Hi {first_name}, welcome to {group}!",
        "      visibility: ephemeral",
        "      retention: 10m",
        "      groups:",
        "        -100123:",
        "          owner: off",
        "          stranger: off",
        "          allowed:",
        "            route: triage",
        "            instructions: Greet them by name.",
        "            text: Welcome back!",
        "            model: sonnet",
        "          topic: 12",
        "          visibility: public",
        "          max-per-minute: 2",
      ].join("\n"),
    )?.welcome;
    expect(welcome?.default).toEqual({
      levels: new Map([
        [
          "stranger",
          {
            route: "deterministic",
            text: "Hi {first_name}, welcome to {group}!",
            photos: [],
            photoMode: "alternate",
          },
        ],
      ]),
      visibility: "ephemeral",
      retentionMs: 10 * 60 * 1000,
      maxPerMinute: 5,
    });
    expect(welcome?.groups.get(-100123)).toEqual({
      levels: new Map([
        [
          "allowed",
          {
            route: "triage",
            text: "Welcome back!",
            photos: [],
            photoMode: "alternate",
            triage: { instructions: "Greet them by name.", model: "sonnet" },
          },
        ],
      ]),
      topic: 12,
      visibility: "public",
      retentionMs: 10 * 60 * 1000,
      maxPerMinute: 2,
    });
  });

  it("lets a target session write welcomes (route agent), and keeps deterministic by default", () => {
    const welcome = bot(
      [
        "    welcome:",
        "      stranger:",
        "        route: agent",
        "        session: greeter",
        "        text: Hi {name}",
        "      allowed:",
        "        session: greeter",
        "        text: Hello {name}",
      ].join("\n"),
    )?.welcome;
    expect(welcome?.default?.levels.get("stranger")).toMatchObject({
      route: "agent",
      session: "greeter",
      text: "Hi {name}",
    });
    expect(welcome?.default?.levels.get("allowed")).toMatchObject({
      route: "deterministic",
      text: "Hello {name}",
    });
  });

  it("reads per-source welcome settings over the level's", () => {
    const welcome = bot(
      [
        "    welcome:",
        "      stranger:",
        "        route: delegate",
        "        delegate: { instructions: Be nice. }",
        "        text: Hi {name}",
        "        sources:",
        "          direct: off",
        "          added:",
        '            text: "{added_by} brought {name}"',
        "          owner-invited:",
        "            route: deterministic",
        "            text: A guest via {link_name}",
      ].join("\n"),
    )?.welcome;
    const stranger = welcome?.default?.levels.get("stranger");
    expect(stranger?.route).toBe("delegate");
    expect(stranger?.sources?.get("direct")).toBe("off");
    expect(stranger?.sources?.get("added")).toMatchObject({
      route: "delegate",
      delegate: { instructions: "Be nice." },
      text: "{added_by} brought {name}",
    });
    expect(stranger?.sources?.get("owner-invited")).toEqual({
      route: "deterministic",
      text: "A guest via {link_name}",
      photos: [],
      photoMode: "alternate",
    });
    expect(stranger?.sources?.has("link")).toBe(false);
    ignores(
      "    welcome:\n      stranger:\n        text: Hi\n        sources:\n          walk-in: off",
      /ignored unknown key "walk-in"/,
    );
    expect(() =>
      bot(
        "    welcome:\n      stranger:\n        text: Hi\n        sources:\n          added:\n            sources: {}",
      ),
    ).toThrow(/cannot be nested/);
  });

  it("refuses bad welcome settings", () => {
    expect(() => bot("    welcome:\n      stranger:\n        route: shout")).toThrow(/route/);
    expect(() => bot("    welcome:\n      stranger:\n        route: deterministic")).toThrow(
      /needs text or a photo/,
    );
    expect(() =>
      bot("    welcome:\n      stranger:\n        route: delegate\n        text: Hi"),
    ).toThrow(/needs instructions/);
    expect(() =>
      bot("    welcome:\n      stranger:\n        route: agent\n        instructions: x"),
    ).toThrow(/instructions and model apply only to route/);
    expect(() => bot("    welcome:\n      stranger:\n        text: Hi {nick}")).toThrow(
      /unknown placeholder \{nick\}/,
    );
    expect(() =>
      bot("    welcome:\n      stranger:\n        text: Hi\n        instructions: x"),
    ).toThrow(/apply only to route delegate or triage/);
    expect(() => bot("    welcome:\n      retention: 3d")).toThrow(/48 hours/);
    expect(() => bot("    welcome:\n      visibility: loud")).toThrow(/public or ephemeral/);
    ignores("    welcome:\n      bot:\n        text: Hi", /ignored unknown key "bot"/);
    expect(() => bot("    welcome:\n      groups:\n        42:\n          owner: off")).toThrow(
      /negative/,
    );
    expect(() =>
      bot("    welcome:\n      stranger:\n        text: Hi\n        photo: pic.png"),
    ).toThrow(/absolute or start with ~\//);
  });

  it("has no guard settings unless configured", () => {
    expect(bot("")?.guard).toBeUndefined();
  });

  it("reads guard settings: decisions, triage with a fallback, sources and groups", () => {
    const guard = bot(
      [
        "    guard:",
        "      owner: approve",
        "      allowed: approve",
        "      stranger:",
        "        route: triage",
        "        instructions: Let in people who mention teleclaude.",
        "        model: haiku",
        "        sources:",
        "          owner-invited: approve",
        "          direct: { decision: decline }",
        "      groups:",
        "        -100123:",
        "          stranger: queue",
        "          notify-owner: all",
        "          max-per-minute: 3",
        "          notify-sound: true",
      ].join("\n"),
    )?.guard;
    const stranger = guard?.default?.levels.get("stranger");
    expect(stranger).toMatchObject({
      route: "triage",
      decision: "queue",
      triage: { instructions: "Let in people who mention teleclaude.", model: "haiku" },
    });
    expect(stranger?.sources?.get("owner-invited")).toEqual({
      route: "deterministic",
      decision: "approve",
    });
    expect(stranger?.sources?.get("direct")).toEqual({
      route: "deterministic",
      decision: "decline",
    });
    expect(guard?.default?.notifyOwner).toBe("queued");
    expect(guard?.default?.maxPerMinute).toBe(20);
    expect(guard?.default?.notifySound).toBe(false);
    const group = guard?.groups.get(-100123);
    expect(group?.levels.get("owner")).toEqual({ route: "deterministic", decision: "approve" });
    expect(group?.levels.get("stranger")).toEqual({ route: "deterministic", decision: "queue" });
    expect(group?.notifyOwner).toBe("all");
    expect(group?.maxPerMinute).toBe(3);
    expect(group?.notifySound).toBe(true);
  });

  it("refuses bad guard settings", () => {
    expect(() => bot("    guard:\n      notify-sound: loud")).toThrow(
      /notify-sound must be true or false/,
    );
    expect(() => bot("    guard:\n      stranger: maybe")).toThrow(/approve, decline, queue/);
    expect(() => bot("    guard:\n      stranger:\n        route: deterministic")).toThrow(
      /needs a decision/,
    );
    expect(() =>
      bot("    guard:\n      stranger:\n        route: agent\n        instructions: x"),
    ).toThrow(/agent is not allowed here \(join requests/);
    expect(() =>
      bot("    guard:\n      stranger:\n        route: delegate\n        instructions: x"),
    ).toThrow(/10-second/);
    expect(() => bot("    guard:\n      stranger:\n        route: triage")).toThrow(
      /needs instructions/,
    );
    ignores(
      "    guard:\n      stranger:\n        decision: queue\n        sources:\n          added: approve",
      /ignored unknown key "added"/,
    );
    expect(() =>
      bot(
        "    guard:\n      stranger:\n        decision: queue\n        sources:\n          direct:\n            decision: queue\n            sources: {}",
      ),
    ).toThrow(/cannot be nested/);
    expect(() => bot("    guard:\n      notify-owner: loud")).toThrow(/queued, all or off/);
    expect(() => bot("    guard:\n      groups:\n        42:\n          owner: approve")).toThrow(
      /negative/,
    );
  });

  it("limits peer-bot messages per chat with peers, 10 a minute and 6 in a row by default", () => {
    expect(bot("")?.peers).toEqual({ ratePerMinute: 10, maxChain: 6 });
    expect(bot("    peers:\n      rate-per-minute: 3\n      max-chain: 2")?.peers).toEqual({
      ratePerMinute: 3,
      maxChain: 2,
    });
    expect(bot("    peers:\n      max-chain: 4")?.peers).toEqual({
      ratePerMinute: 10,
      maxChain: 4,
    });
    expect(() => bot("    peers:\n      max-chain: 0")).toThrow(
      /peers\.max-chain must be a positive whole number/,
    );
    ignores("    peers:\n      allow: [x]", /ignored unknown key "allow"/);
  });

  it("reads secretary: with its role, an optional allowlist and retention", () => {
    expect(bot("")?.secretary).toBeUndefined();
    const roles =
      "    roles:\n      secretary: { dispatch: all }\n      assistant: { dispatch: all }\n";
    expect(bot(`${roles}    secretary: {}`)?.secretary).toEqual({
      role: "secretary",
      chats: [],
      deletions: "record",
      refusal: DEFAULT_SECRETARY_REFUSAL,
    });
    expect(() => bot("    secretary: {}")).toThrow(/routes name role secretary/);
    expect(
      bot(
        `${roles}    secretary:\n      role: assistant\n      retention: 30d\n      deletions: notify\n      refusal: "Not this bot, sorry."\n      chats:\n        - 123\n        - "@Some_Friend"\n        - { chat: "@helper_bot", reply: true }\n        - { chat: 9, route: false, reply: true }`,
      )?.secretary,
    ).toEqual({
      role: "assistant",
      retentionMs: 30 * 86_400_000,
      deletions: "notify",
      refusal: "Not this bot, sorry.",
      chats: [
        { id: 123, route: true, reply: false },
        { username: "some_friend", route: true, reply: false },
        { username: "helper_bot", route: true, reply: true },
        { id: 9, route: false, reply: true },
      ],
    });
    expect(() => bot("    secretary:\n      chats: [-5]")).toThrow(/user id .* or an @username/);
    expect(() => bot("    secretary:\n      chats:\n        - { chat: 5, reply: yes }")).toThrow(
      /reply must be true or false/,
    );
    expect(() => bot("    secretary:\n      role: Bad Role")).toThrow(/role name/);
    expect(() => bot(`${roles}    secretary:\n      deletions: route`)).toThrow(/record or notify/);
    expect(() => bot(`${roles}    secretary:\n      refusal: ""`)).toThrow(/non-empty text/);
    expect(
      bot(
        `${roles}    secretary:\n      exclude:\n        chats: [123, "@a_bot"]\n        senders: [bots]\n        kinds: [sticker]`,
      )?.secretary?.exclude,
    ).toEqual({ chatIds: [123], usernames: ["a_bot"], senders: ["bots"], kinds: ["sticker"] });
    expect(() => bot(`${roles}    secretary:\n      exclude:\n        kinds: [selfie]`)).toThrow(
      /secretary.exclude.kinds: selfie is not a message kind/,
    );
  });

  it("reads secretary.default: the switches of every chat not listed, each off unless set", () => {
    const roles = "    roles:\n      secretary: { dispatch: all }\n";
    expect(bot(`${roles}    secretary: {}`)?.secretary?.default).toBeUndefined();
    expect(
      bot(`${roles}    secretary:\n      default: { reply: true }\n      chats: ["@pal"]`)
        ?.secretary,
    ).toMatchObject({
      default: { route: false, reply: true },
      // A chat listed alone keeps an entry's own defaults, not the default block's.
      chats: [{ username: "pal", route: true, reply: false }],
    });
    expect(
      bot(`${roles}    secretary:\n      default: { route: true, reply: false }`)?.secretary
        ?.default,
    ).toEqual({ route: true, reply: false });
    expect(() => bot(`${roles}    secretary:\n      default: { reply: yes }`)).toThrow(
      /secretary.default.reply must be true or false/,
    );
    // An unknown key is ignored, as anywhere in the config (with a note).
    expect(
      bot(`${roles}    secretary:\n      default: { answer: true }`)?.secretary?.default,
    ).toEqual({
      route: false,
      reply: false,
    });
    expect(() => bot(`${roles}    secretary:\n      default: true`)).toThrow(/secretary.default/);
  });

  it("keeps one status message per bot by default; status-message turns it off or tunes it", () => {
    const tenMinutes = 10 * 60 * 1000;
    expect(bot("")?.statusMessage).toEqual({
      enabled: true,
      pin: true,
      disconnectedAfterMs: tenMinutes,
    });
    expect(bot("    status-message: false")?.statusMessage?.enabled).toBe(false);
    expect(
      bot("    status-message:\n      pin: true\n      disconnected-after: 30m")?.statusMessage,
    ).toEqual({ enabled: true, pin: true, disconnectedAfterMs: 30 * 60 * 1000 });
    expect(bot("    status-message:\n      disconnected-after: off")?.statusMessage).toEqual({
      enabled: true,
      pin: true,
      disconnectedAfterMs: 0,
    });
    expect(bot("    status-message:\n      pin: false")?.statusMessage?.pin).toBe(false);
    expect(() => bot("    status-message: sometimes")).toThrow(/status-message must be/);
    expect(() => bot("    status-message:\n      pin: maybe")).toThrow(/status-message\.pin/);
    ignores("    status-message:\n      loud: true", /ignored unknown key "loud"/);
  });

  it("watches the hashtags under tags, in config order, case-insensitively", () => {
    expect(bot("")?.tags).toEqual([]);
    const tags = bot(`    tags:
      Bug:
        route: agent
        from: allowed
        chats: [-100123, -100123]
        retention: 3m
        priority: 2
      "#Release":
        retention: forever
      idea: {}`)?.tags;
    expect(tags).toEqual([
      {
        tag: "bug",
        route: "agent",
        from: "allowed",
        chats: [-100123],
        retention: 90 * 24 * 60 * 60 * 1000,
        priority: 2,
      },
      { tag: "release", from: "all", retention: "forever" },
      { tag: "idea", from: "all" },
    ]);
    expect(() => bot("    tags:\n      bug:\n        route: inbox")).toThrow(
      /tags\.bug\.route must be/,
    );
    expect(
      bot(
        "    tags:\n      bug:\n        route: delegate\n        model: haiku\n        instructions: triage bugs",
      )?.tags,
    ).toEqual([
      { tag: "bug", route: "delegate", model: "haiku", instructions: "triage bugs", from: "all" },
    ]);
    expect(() => bot("    tags:\n      bug:\n        instructions: fix it")).toThrow(/needs route/);
    expect(() => bot("    tags:\n      bug:\n        from: owner")).toThrow(/from must be/);
    expect(() => bot("    tags:\n      bug:\n        chats: []")).toThrow(/chats must be/);
    expect(() => bot("    tags:\n      bug:\n        retention: soon")).toThrow(/retention/);
    expect(() => bot("    tags:\n      bug:\n        priority: 1.5")).toThrow(/whole number/);
    ignores("    tags:\n      bug:\n        where: here", /ignored unknown key "where"/);
    expect(() => bot("    tags:\n      bad-tag: {}")).toThrow(/letters, digits and _/);
    expect(() => bot("    tags:\n      bug: {}\n      BUG: {}")).toThrow(/configured twice/);
  });

  it("sends a tag's or topic's messages to the session it names (#225)", () => {
    expect(parseTagWatch("idea", { route: "agent", session: "design" }, "#idea")).toMatchObject({
      tag: "idea",
      route: "agent",
      session: "design",
    });
    // session: alone routes the tag by the default route (agent).
    expect(parseTagWatch("idea", { session: "design" }, "#idea")).toMatchObject({
      route: "agent",
      session: "design",
    });
    const topics = bot(`    watch:
      topics:
        "-100123":
          7:
            session: coder`)?.watch?.topics;
    expect(topics).toEqual([expect.objectContaining({ threadId: 7, session: "coder" })]);
  });

  it("watches forum topics under watch: topics:, by chat and thread id", () => {
    const topics = bot(`    watch:
      topics:
        "-100123":
          7: {}
          9:
            route: triage
            model: haiku
            from: all
            events: [message, topic-closed, message]
            stranger:
              route: triage`)?.watch?.topics;
    expect(topics).toEqual([
      {
        chatId: -100123,
        threadId: 7,
        route: "agent",
        from: "all",
        events: ["message", "topic-closed", "topic-reopened", "topic-renamed"],
      },
      {
        chatId: -100123,
        threadId: 9,
        route: "triage",
        model: "haiku",
        from: "all",
        events: ["message", "topic-closed"],
        stranger: { route: "triage" },
      },
    ]);
    const watch = (yaml: string) => bot(`    watch:\n      topics:\n${yaml}`);
    expect(() =>
      watch(`        "-100123":\n          7:\n            route: deterministic`),
    ).toThrow(/no fixed answer/);
    expect(() => watch(`        "-100123":\n          7:\n            events: [typing]`)).toThrow(
      /events/,
    );
    expect(() => watch(`        "100123":\n          7: {}`)).toThrow(/chat id/);
    expect(() => watch(`        "-100123":\n          zero: {}`)).toThrow(/thread id|topic/);
    ignores(
      `    watch:\n      topics:\n        "-100123":\n          7:\n            where: here`,
      /ignored unknown key "where"/,
    );
  });

  it("reads the group watch under watch: all:, group chat id to true", () => {
    expect(bot("")?.watch?.all).toBeUndefined();
    expect(
      bot(
        `    watch:\n      all:\n        "-1001234567890": true\n        "-200": false\n        -300: true`,
      )?.watch?.all,
    ).toEqual([-1001234567890, -300]);
    const all = (yaml: string) => bot(`    watch:\n      all:\n${yaml}`);
    expect(() => all(`        "100": true`)).toThrow(/keyed by a group's chat id/);
    expect(() => all(`        "-100": yes please`)).toThrow(/must be true/);
    expect(() => all(`        "-100": {}`)).toThrow(/must be true/);
  });

  it("relays permission prompts only when permission-relay is on, waiting 10 minutes by default", () => {
    expect(bot("")?.permissionRelay).toBe(false);
    expect(bot("")?.permissionRelayTimeoutMs).toBe(10 * 60 * 1000);
    const on = bot("    permission-relay: true\n    permission-relay-timeout: 90s");
    expect(on?.permissionRelay).toBe(true);
    expect(on?.permissionRelayTimeoutMs).toBe(90_000);
    expect(() => bot("    permission-relay: yes please")).toThrow(
      /permission-relay must be true or false/,
    );
    expect(() => bot("    permission-relay-timeout: soon")).toThrow(
      /permission-relay-timeout must be a duration/,
    );
  });

  it("tells the owner of budget windows only when budget-alert is on", () => {
    expect(bot("")?.budgetAlert).toBeUndefined();
    expect(bot("    budget-alert: false")?.budgetAlert).toBeUndefined();
    expect(bot("    budget-alert: true")?.budgetAlert).toBe(true);
    expect(() => bot("    budget-alert: on")).toThrow(/budget-alert must be true or false/);
  });

  it("reads them for test-server bots too", () => {
    const config = parseConfig(`telegram-test:
  t:
    api-key: "${TOKEN_A}"
    owner-id: 7
    pinned-retention: 2w
    pins-from: owner
    keep-reaction: true
`);
    expect(config.bots.get("test:t")).toMatchObject({
      pinnedRetentionMs: 14 * DAY,
      pinsFrom: "owner",
      keepReaction: "✍",
    });
  });

  it.each([
    ["    pins-from: everyone", /pins-from must be one of/],
    ["    pinned-retention: always", /pinned-retention must be a duration/],
    ["    keep-reaction: 📌", /keep-reaction must be one of Telegram's reaction emoji/],
  ])("rejects %j", (extra, message) => {
    expect(() => bot(extra)).toThrow(message);
  });
});

describe("deliver-edits", () => {
  const config = (bot: string) =>
    parseConfig(`telegram:
  a:
    api-key: "${TOKEN_A}"
    owner-id: 1
${bot}`).bots.get("a")?.deliverEdits;

  it("is off unless turned on", () => {
    expect(config("")).toBeUndefined();
    expect(config("    deliver-edits: false")).toBeUndefined();
    expect(config("    deliver-edits:\n      enabled: false")).toBeUndefined();
  });

  it("takes the defaults, or a debounce and a model", () => {
    expect(config("    deliver-edits: true")).toEqual({ debounceMs: 30_000, model: "haiku" });
    expect(config("    deliver-edits:\n      debounce: 1m\n      model: sonnet")).toEqual({
      debounceMs: 60_000,
      model: "sonnet",
    });
  });

  it("rejects anything else", () => {
    expect(() => config("    deliver-edits: yes please")).toThrow(/deliver-edits must be/);
    expect(() => config("    deliver-edits:\n      debounce: soon")).toThrow(/debounce must be/);
    expect(() => config('    deliver-edits:\n      model: ""')).toThrow(/model must be/);
  });
});

describe("stale-after", () => {
  const MINUTE = 60 * 1000;
  const config = (top: string, bot = "") =>
    parseConfig(`${top}
telegram:
  a:
    api-key: "${TOKEN_A}"
    owner-id: 1
  b:
    api-key: "${TOKEN_B}"
    owner-id: 1
${bot}`);

  it("defaults to ten minutes", () => {
    expect(parseConfig(twoBots).bots.get("alpha_bot")?.staleAfterMs).toBe(10 * MINUTE);
  });

  it("reads minutes (not months), overridden per bot, and turns off with 0 or off", () => {
    const parsed = config("stale-after: 30m", "    stale-after: off");
    expect(parsed.bots.get("a")?.staleAfterMs).toBe(30 * MINUTE);
    expect(parsed.bots.get("b")?.staleAfterMs).toBe(0);
    expect(config("stale-after: 0").bots.get("a")?.staleAfterMs).toBe(0);
    expect(config("stale-after: 1h").bots.get("a")?.staleAfterMs).toBe(60 * MINUTE);
  });

  it("rejects anything else", () => {
    expect(() => config("stale-after: 1w")).toThrow(/stale-after must be a duration/);
    expect(() => config("stale-after: never")).toThrow(/stale-after must be a duration/);
  });
});

describe("delegation", () => {
  const withDelegation = (body: string) =>
    `telegram:\n  a:\n    api-key: "${TOKEN_A}"\n    owner-id: 1\n    delegation:\n${body}`;

  it("reads the mode and each helper's definition, with defaults", () => {
    const full = parseConfig(
      withDelegation(
        "      mode: delegate+triage\n" +
          "      delegate: { instructions: Answer status questions., model: sonnet }\n" +
          "      triage: { model: haiku }\n",
      ),
    ).bots.get("a");
    expect(full?.delegate).toEqual({
      mode: "delegate+triage",
      delegate: { instructions: "Answer status questions.", model: "sonnet" },
      triage: { model: "haiku" },
    });
    expect(parseConfig(withDelegation("      {}\n")).bots.get("a")?.delegate).toEqual({
      mode: "delegate",
    });
    expect(parseConfig(twoBots).bots.get("alpha_bot")?.delegate).toBeUndefined();
  });

  it.each([
    [
      "an unknown mode",
      "      mode: always\n",
      /mode must be one of off, triage, delegate, delegate\+triage/,
    ],
    ["the old mode agent", "      mode: agent\n", "mode: agent is now mode: delegate"],
    [
      "the old mode agent+triage",
      "      mode: agent+triage\n",
      "mode: agent+triage is now mode: delegate+triage",
    ],
    ["the old shared model", "      model: haiku\n", /model is now a model per helper/],
    [
      "the old instructions file",
      "      instructions: ~/a.md\n",
      /instructions is now an instructions-file per helper/,
    ],
    ["an empty model", '      triage: { model: "" }\n', /model must be a model name/],
    [
      "a relative instructions path",
      "      delegate: { instructions-file: a.md }\n",
      /must be absolute/,
    ],
  ])("rejects %s", (_name, body, message) => {
    expect(() => parseConfig(withDelegation(body))).toThrow(message);
  });

  it("ignores unknown keys with a warning", () => {
    expect(parseConfig(withDelegation("      prompt: hi\n")).warnings).toEqual([
      expect.stringMatching(/delegation: ignored unknown key "prompt"/),
    ]);
    expect(parseConfig(withDelegation("      triage: { route: agent }\n")).warnings).toEqual([
      expect.stringMatching(/delegation\.triage: ignored unknown key "route"/),
    ]);
  });

  describe("triage hand-offs (handoff:)", () => {
    const withRoles = (body: string) =>
      `${withDelegation(body)}    roles:\n      artist: { dispatch: first-available }\n      critic: { dispatch: all }\n`;

    it("reads each role and what it takes, in order", () => {
      const bot = parseConfig(
        withRoles(
          "      mode: triage\n" +
            "      triage:\n" +
            "        handoff:\n" +
            "          critic: Requests for a review.\n" +
            "          artist: '  Requests to draw a picture.  '\n",
        ),
      ).bots.get("a");
      expect(bot?.delegate?.triage).toEqual({
        handoff: [
          { role: "critic", description: "Requests for a review." },
          { role: "artist", description: "Requests to draw a picture." },
        ],
      });
      const withModel = parseConfig(
        withRoles("      triage: { model: haiku, handoff: { artist: Pictures. } }\n"),
      ).bots.get("a");
      expect(withModel?.delegate?.triage).toEqual({
        model: "haiku",
        handoff: [{ role: "artist", description: "Pictures." }],
      });
    });

    it.each([
      [
        "a role the bot does not define",
        "      triage: { handoff: { painter: Pictures. } }\n",
        "config: telegram.a.delegation.triage.handoff.painter: painter is not a role the bot defines (its roles: artist, critic)",
      ],
      [
        "an empty description",
        '      triage: { handoff: { artist: "" } }\n',
        /handoff\.artist must say what the role takes/,
      ],
      ["no role", "      triage: { handoff: {} }\n", /handoff must name at least one role/],
      ["a list", "      triage: { handoff: [artist] }\n", /handoff must be a mapping/],
      [
        "a hand-off on the delegate",
        "      delegate: { handoff: { artist: Pictures. } }\n",
        /delegate\.handoff: only the triage helper hands messages to roles/,
      ],
    ])("rejects %s", (_name, body, message) => {
      expect(() => parseConfig(withRoles(body))).toThrow(message);
    });

    it("reads the long form: takes, and what happens when the role is unavailable", () => {
      const bot = parseConfig(
        withRoles(
          "      triage:\n" +
            "        handoff:\n" +
            "          artist:\n" +
            "            takes: Requests to draw a picture.\n" +
            '            unavailable: { answer: "Sorry, no artist today.", warn-owner: true }\n' +
            "          critic: { takes: Reviews. }\n" +
            "          turns: { takes: Turns., unavailable: {} }\n",
        ).replace(
          "critic: { dispatch: all }",
          "critic: { dispatch: all }\n      turns: { dispatch: round-robin }",
        ),
      ).bots.get("a");
      expect(bot?.delegate?.triage?.handoff).toEqual([
        {
          role: "artist",
          description: "Requests to draw a picture.",
          unavailable: { answer: "Sorry, no artist today.", warnOwner: true },
        },
        { role: "critic", description: "Reviews." },
        { role: "turns", description: "Turns.", unavailable: {} },
      ]);
    });

    it.each([
      [
        "a long form without takes",
        "      triage: { handoff: { artist: { unavailable: { warn-owner: true } } } }\n",
        /handoff\.artist\.takes is required/,
      ],
      [
        "an unknown key in the long form",
        "      triage: { handoff: { artist: { takes: Pictures., to: x } } }\n",
        /handoff\.artist: unknown key to \(takes, unavailable\)/,
      ],
      [
        "an unknown key in unavailable",
        "      triage: { handoff: { artist: { takes: Pictures., unavailable: { queue: true } } } }\n",
        /handoff\.artist\.unavailable: unknown key queue \(answer, warn-owner\)/,
      ],
      [
        "a warn-owner that is not true or false",
        "      triage: { handoff: { artist: { takes: Pictures., unavailable: { warn-owner: yes please } } } }\n",
        /warn-owner must be true or false/,
      ],
      [
        "an empty answer",
        '      triage: { handoff: { artist: { takes: Pictures., unavailable: { answer: "" } } } }\n',
        /unavailable\.answer must say what the person is told/,
      ],
    ])("rejects %s", (_name, body, message) => {
      expect(() => parseConfig(withRoles(body))).toThrow(message);
    });

    it("reads how much of the conversation triage reads, with defaults", () => {
      const triage = (body: string) =>
        parseConfig(withRoles(body)).bots.get("a")?.delegate?.triage?.history;
      expect(
        triage(
          "      triage: { handoff: { artist: Pictures. }, history: { within: 2m, max: 4 } }\n",
        ),
      ).toEqual({ withinMs: 120_000, max: 4 });
      expect(
        triage("      triage: { handoff: { artist: Pictures. }, history: { max: 3 } }\n"),
      ).toEqual({ withinMs: 300_000, max: 3 });
      expect(triage("      triage: { handoff: { artist: Pictures. } }\n")).toBeUndefined();
    });

    it.each([
      [
        "a window that is no duration",
        "history: { within: soon }",
        /history\.within must be a duration/,
      ],
      ["a max of none", "history: { max: 0 }", /history\.max must be a whole number from 1 to 100/],
      ["an unknown key", "history: { last: 5 }", /history: unknown key last \(within, max\)/],
    ])("rejects %s in history", (_name, history, message) => {
      expect(() =>
        parseConfig(withRoles(`      triage: { handoff: { artist: Pictures. }, ${history} }\n`)),
      ).toThrow(message);
    });

    it("takes a bare unavailable: as {} (triage writes the refusal)", () => {
      const bot = parseConfig(
        withRoles(
          "      triage:\n        handoff:\n          artist:\n            takes: Pictures.\n            unavailable:\n",
        ),
      ).bots.get("a");
      expect(bot?.delegate?.triage?.handoff).toEqual([
        { role: "artist", description: "Pictures.", unavailable: {} },
      ]);
    });

    it("rejects history: on the delegate", () => {
      expect(() => parseConfig(withRoles("      delegate: { history: { max: 3 } }\n"))).toThrow(
        /delegate\.history: only the triage helper reads the conversation/,
      );
    });

    it("rejects a role when the bot defines none", () => {
      expect(() =>
        parseConfig(withDelegation("      triage: { handoff: { artist: Pictures. } }\n")),
      ).toThrow(
        "config: telegram.a.delegation.triage.handoff.artist: artist is not a role the bot defines (its roles: defines none)",
      );
    });
  });

  it("names the new key for the old delegate:", () => {
    expect(() =>
      parseConfig(
        `telegram:\n  a:\n    api-key: "${TOKEN_A}"\n    owner-id: 1\n    delegate: {}\n`,
      ),
    ).toThrow("delegate: is now delegation:");
  });

  it("refuses the keys renamed with the switchboard and the runner, naming teleclaude migrate", () => {
    const bot = `telegram:\n  a:\n    api-key: "${TOKEN_A}"\n    owner-id: 1\n`;
    expect(() => parseConfig(`sidecar: { scope: false }\n${bot}`)).toThrow(
      "config: sidecar: is now switchboard:; run `teleclaude migrate`",
    );
    expect(() => parseConfig(`${bot}    sidecar: { scope: false }\n`)).toThrow(
      "telegram.a: sidecar: is now switchboard:; run `teleclaude migrate`",
    );
    expect(() => parseConfig(`${bot}    wrapper: { progress: each }\n`)).toThrow(
      "telegram.a: wrapper: is now runner:; run `teleclaude migrate`",
    );
    expect(() =>
      parseConfig(`telegram:\n  a:\n    remote: { socket: /tmp/x.sock }\n    wrapper: {}\n`),
    ).toThrow("wrapper: is now runner:");
    expect(() =>
      parseConfig(`telegram:\n  a:\n    settings: /s.yaml\n`, "/c.yaml", undefined, {
        readFile: () => "sidecar: { scope: false }\n",
      }),
    ).toThrow("sidecar: is now switchboard:");
    expect(parseConfig(`switchboard: { scope: false }\n${bot}    runner: {}\n`).warnings).toBe(
      undefined,
    );
  });
});

describe("commands", () => {
  const withCommands = (body: string) =>
    `telegram:\n  a:\n    api-key: "${TOKEN_A}"\n    owner-id: 1\n    commands:\n${body}`;

  it("sends a command the switchboard doesn't answer to the session it names (#225)", () => {
    const commands = parseConfig(
      withCommands("      plan: { description: Plan it, session: design }\n"),
      "config.yaml",
    ).bots.get("a")?.commands;
    expect(commands?.get("plan")).toEqual({ description: "Plan it", session: "design" });
    // Ignored where the switchboard answers itself, not refused.
    expect(
      parseConfig(
        withCommands("      hi: { description: Hi, response: Hello, session: design }\n"),
        "config.yaml",
      )
        .bots.get("a")
        ?.commands.get("hi")?.response,
    ).toBe("Hello");
  });

  it("routes other people's private chats by dms: (#225)", () => {
    const config = parseConfig(
      `telegram:\n  a:\n    api-key: "${TOKEN_A}"\n    owner-id: 1\n    dms:\n      session: support\n      users:\n        42: { session: alice }\n        43: {}\n`,
      "config.yaml",
    );
    const bot = config.bots.get("a");
    expect(dmSession(bot?.dms, 42)).toEqual({ session: "alice" });
    expect(dmSession(bot?.dms, 43)).toEqual({ session: "support" });
    expect(dmSession(bot?.dms, 44)).toEqual({ session: "support" });
    expect(dmSession(undefined, 44)).toEqual({});
    expect(() =>
      parseConfig(
        `telegram:\n  a:\n    api-key: "${TOKEN_A}"\n    owner-id: 1\n    dms:\n      users:\n        bob: { session: x }\n`,
        "config.yaml",
      ),
    ).toThrow(/numeric Telegram id/);
  });

  it("gives other people's private chats a route by dms:, per user over everyone's", () => {
    const head = `telegram:\n  a:\n    api-key: "${TOKEN_A}"\n    owner-id: 1\n    dms:\n`;
    const config = parseConfig(
      `${head}      route: triage\n      instructions: Be brief.\n      session: support\n      users:\n` +
        "        42: { route: delegate, instructions: Help Alice., model: sonnet }\n" +
        "        43: { session: bob }\n" +
        "        44: { route: deterministic, response: Not now. }\n" +
        "        45: { route: agent }\n",
      "config.yaml",
    );
    const dms = config.bots.get("a")?.dms;
    expect(dmRoute(dms, 42)).toEqual({
      route: "delegate",
      instructions: "Help Alice.",
      model: "sonnet",
      key: "42",
    });
    // A user entry with only a session keeps everyone's route, and vice versa.
    expect(dmRoute(dms, 43)).toEqual({ route: "triage", instructions: "Be brief.", key: "all" });
    expect(dmSession(dms, 43)).toEqual({ session: "bob" });
    expect(dmSession(dms, 42)).toEqual({ session: "support" });
    expect(dmRoute(dms, 44)).toEqual({ route: "deterministic", response: "Not now.", key: "44" });
    expect(dmRoute(dms, 45)).toEqual({ route: "agent", key: "45" });
    expect(dmRoute(dms, 46)).toEqual({ route: "triage", instructions: "Be brief.", key: "all" });
    expect(dmRoute(undefined, 46)).toBeUndefined();
    expect(
      dmRoute(parseConfig(`${head}      session: support\n`, "config.yaml").bots.get("a")?.dms, 1),
    ).toBeUndefined();
    const refuses = (body: string, error: RegExp) =>
      expect(() => parseConfig(`${head}${body}`, "config.yaml")).toThrow(error);
    refuses("      instructions: x\n", /dms.instructions needs a route/);
    refuses("      route: triage\n", /needs instructions/);
    refuses("      route: deterministic\n", /needs a response or a photo/);
    refuses("      route: agent\n      response: Hi\n", /apply only to route deterministic/);
    refuses("      users:\n        42: { response: Hi }\n", /users.42.response needs a route/);
  });

  it("lists the session names the config routes to, deterministic ones left out", () => {
    const config = parseConfig(
      `telegram:\n  a:\n    api-key: "${TOKEN_A}"\n    owner-id: 1\n    dms: { session: support }\n    tags:\n      idea: { session: Design }\n      bug: { route: agent, session: design }\n    commands:\n      plan: { description: Plan, session: coder }\n`,
      "config.yaml",
    );
    const bot = config.bots.get("a");
    expect(bot === undefined ? [] : configuredTargets(bot).sort()).toEqual(
      ["Design", "coder", "support"].sort(),
    );
  });

  describe("photo", () => {
    let dir: string;
    beforeEach(async () => {
      dir = await mkdtemp(path.join(tmpdir(), "teleclaude-photo-"));
    });
    afterEach(async () => {
      await rm(dir, { recursive: true, force: true });
    });
    const parsePhoto = (photo: string) =>
      parseConfig(
        withCommands(`      start: { description: Hi, response: Welcome, photo: "${photo}" }\n`),
        "config.yaml",
      )
        .bots.get("a")
        ?.commands.get("start");

    it("accepts an image file, with ~ expanded", async () => {
      const file = path.join(dir, "banner.PNG");
      await writeFile(file, "png");
      expect(parsePhoto(file)).toEqual({ description: "Hi", response: "Welcome", photo: file });
      expect(() => parsePhoto("~/no-such-teleclaude-banner.png")).toThrow(
        path.join(homedir(), "no-such-teleclaude-banner.png"),
      );
    });

    it("refuses a missing file, a relative path, the wrong type and a file over 10 MB", async () => {
      expect(() => parsePhoto(path.join(dir, "gone.png"))).toThrow(/start.photo: cannot read/);
      expect(() => parsePhoto("banner.png")).toThrow(/must be an absolute path/);
      const text = path.join(dir, "notes.txt");
      await writeFile(text, "x");
      expect(() => parsePhoto(text)).toThrow(/must be a \.jpg, \.jpeg, \.png, \.webp image/);
      const big = path.join(dir, "big.jpg");
      await writeFile(big, Buffer.alloc(10 * 1024 * 1024 + 1));
      expect(() => parsePhoto(big)).toThrow(/larger than 10 MB/);
      await mkdirIn(dir, "folder.png");
      expect(() => parsePhoto(path.join(dir, "folder.png"))).toThrow(/is not a file/);
    });
  });

  it("marks commands ephemeral when asked, and only with true or false", () => {
    const commands = parseConfig(
      withCommands("      secret: { description: Whisper, response: psst, ephemeral: true }\n"),
      "config.yaml",
    ).bots.get("a")?.commands;
    expect(commands?.get("secret")).toEqual({
      description: "Whisper",
      response: "psst",
      ephemeral: true,
    });
    expect(() =>
      parseConfig(
        withCommands("      secret: { description: Whisper, ephemeral: maybe }\n"),
        "c.yaml",
      ),
    ).toThrow(/ephemeral must be true or false/);
  });

  it("reads commands and always includes /start", () => {
    const commands = parseConfig(
      withCommands(
        '      hello: { description: "Get a greeting" }\n      faq:\n        description: FAQ\n        response: See the wiki.\n',
      ),
    ).bots.get("a")?.commands;
    expect(commands).toEqual(
      new Map([
        ["hello", { description: "Get a greeting" }],
        ["faq", { description: "FAQ", response: "See the wiki." }],
        ["start", { description: "Start talking to the bot" }],
      ]),
    );
    expect([...(parseConfig(twoBots).bots.get("alpha_bot")?.commands.keys() ?? [])]).toEqual([
      "start",
    ]);
  });

  it("lets /start have its own description and response", () => {
    const start = parseConfig(withCommands("      start: { response: Hello! }\n"))
      .bots.get("a")
      ?.commands.get("start");
    expect(start).toEqual({ description: "Start talking to the bot", response: "Hello!" });
  });

  it.each([
    [
      "a name Telegram does not allow",
      "      fix-the-bug: { description: x }\n",
      /lowercase letters, digits and _/,
    ],
    [
      "one of teleclaude's own commands",
      "      status: { description: x }\n",
      /teleclaude's own commands/,
    ],
    ["a missing description", "      hello: {}\n", /description must be a text/],
    [
      "an empty response",
      '      hello: { description: x, response: "" }\n',
      /response must be a non-empty text/,
    ],
  ])("rejects %s", (_name, body, message) => {
    expect(() => parseConfig(withCommands(body))).toThrow(message);
  });

  it.each([
    "help",
    "status",
    "allow",
    "revoke",
    "users",
    "info",
    "usage",
    "inline",
    "frontdesk",
    "rename",
    "handoff",
    "spawn",
  ])("refuses /%s: the switchboard answers it itself", (name) => {
    expect(() => parseConfig(withCommands(`      ${name}: { description: x }\n`))).toThrow(
      new RegExp(`commands\\.${name}: /${name} is one of teleclaude's own commands`),
    );
  });

  it("ignores an unknown key with a warning", () => {
    const config = parseConfig(withCommands("      hello: { description: x, action: y }\n"));
    expect(config.bots.get("a")?.commands.get("hello")?.description).toBe("x");
    expect(config.warnings).toEqual([expect.stringMatching(/ignored unknown key "action"/)]);
  });
});

describe("extensions.github (the GitHub access)", () => {
  const bot = (body: string) =>
    `telegram:\n  a:\n    api-key: "${TOKEN_A}"\n    owner-id: 1\n    extensions:\n     github:\n${body}`;
  const sectionOf = (config: Config) =>
    config.bots.get("a")?.extensions?.find((section) => section.name === "github");

  // The extension parses it (extensions/github/config.test.ts): a mistake turns only it off.
  it("leaves a wrong access to the extension: the bot still loads", () => {
    const config = parseConfig(bot("      token: abc\n"));
    expect(sectionOf(config)?.value).toEqual({
      access: { token: "abc" },
      accessAt: "config: telegram.a.extensions.github",
    });
  });

  it("hands the access to the extension's section", () => {
    const config = parseConfig(bot("      token-env: GH\n      repos: [zmij/teleclaude]\n"));
    expect(sectionOf(config)).toMatchObject({
      where: "config: telegram.a.extensions.github",
      value: {
        access: { "token-env": "GH", repos: ["zmij/teleclaude"] },
        accessAt: "config: telegram.a.extensions.github",
      },
    });
    expect(config.warnings).toBeUndefined();
  });

  it("refuses a top-level github:, naming the place the Apps moved to", () => {
    const apps = "github:\n  apps:\n    slave: { app-id: 1, key: ~/slave.pem }\n";
    expect(() => parseConfig(`${apps}${bot("      token-env: GH\n")}`)).toThrow(
      /github: moved to each bot's extensions\.github\.apps/,
    );
  });

  it("warns that user-auth's client-id and client-secret-file belong on the App's entry", () => {
    const config = parseConfig(
      bot(
        "      token-env: GH\n      user-auth: { client-id: Iv23liFAKEFAKE00, client-secret-file: /a, key-file: /b }\n",
      ),
    );
    expect(config.warnings).toEqual([
      "config: telegram.a.extensions.github.user-auth: client-id and client-secret-file have moved to the App's entry in config: telegram.a.extensions.github.apps (still read; move them)",
    ]);
  });

  it("still reads the old github:, with a warning saying where it moved", () => {
    const config = parseConfig(
      `telegram:\n  a:\n    api-key: "${TOKEN_A}"\n    owner-id: 1\n    github:\n      token-env: GH\n      repos: [zmij/teleclaude]\n`,
    );
    expect(sectionOf(config)?.value).toEqual({
      access: { "token-env": "GH", repos: ["zmij/teleclaude"] },
      accessAt: "config: telegram.a.github",
    });
    expect(config.warnings).toEqual([
      "config: telegram.a.github has moved to config: telegram.a.extensions.github (still read; move it)",
    ]);
  });

  it("refuses github: and extensions.github both", () => {
    const text = bot("      token-env: GH\n      repos: [zmij/teleclaude]\n").replace(
      "    extensions:",
      "    github:\n      token-env: GH\n      repos: [zmij/teleclaude]\n    extensions:",
    );
    expect(() => parseConfig(text)).toThrow(/keep it in extensions\.github/);
  });

  it("keeps the token's source out of a settings file", () => {
    expect(() =>
      parseConfig(
        `telegram:\n  a:\n    api-key: "${TOKEN_A}"\n    owner-id: 1\n    settings: /srv/a.yaml\n`,
        "config",
        undefined,
        {
          readFile: () =>
            "extensions:\n  github:\n    token-env: GH\n    repos: [zmij/teleclaude]\n",
        },
      ),
    ).toThrow(/extensions\.github may not be in a settings file/);
  });

  it("reads extension-paths: absolute folders, from the private config file only", () => {
    const config = (paths: string) =>
      `telegram:\n  a:\n    api-key: "${TOKEN_A}"\n    owner-id: 1\n    extension-paths:\n${paths}`;
    const bot = parseConfig(config("      mine: /opt/ext/mine\n      home: ~/ext/home\n")).bots.get(
      "a",
    );
    expect([...(bot?.extensionPaths ?? [])]).toEqual([
      ["mine", "/opt/ext/mine"],
      ["home", path.join(homedir(), "ext/home")],
    ]);
    expect(() => parseConfig(config("      mine: ext/mine\n"))).toThrow(
      /extension-paths\.mine: paths must be absolute or start with ~\//,
    );
    expect(() => parseConfig(config("      Bad: /opt/x\n"))).toThrow(
      /Bad is not an extension name/,
    );
    expect(() =>
      parseConfig(
        `telegram:\n  a:\n    api-key: "${TOKEN_A}"\n    owner-id: 1\n    settings: /srv/a.yaml\n`,
        "config",
        undefined,
        { readFile: () => "extension-paths:\n  mine: /opt/ext/mine\n" },
      ),
    ).toThrow(/extension-paths may not be in a settings file/);
  });
});

describe("a bot with an invalid section", () => {
  const config = `default-bot: good
projects:
  /srv/broken: broken
telegram:
  good:
    api-key: "${TOKEN_A}"
    owner-id: 1
  broken:
    api-key: "${TOKEN_B}"
    owner-id: 1
    commands:
      usage: { description: x }
`;

  it("is set aside while the other bots load", () => {
    const parsed = parseConfig(config);
    expect([...parsed.bots.keys()]).toEqual(["good"]);
    expect(parsed.invalidBots?.get("broken")).toMatch(
      /telegram\.broken\.commands\.usage: \/usage is one of teleclaude's own commands/,
    );
    expect(resolveBot(parsed, { env: {} }).name).toBe("good");
  });

  it("gives its own error when it is used", () => {
    const parsed = parseConfig(config);
    expect(() => resolveBot(parsed, { env: { TELECLAUDE_BOT: "broken" } })).toThrow(
      /bot "broken" is not usable: its configuration is invalid: .*\/usage is one of/,
    );
    expect(() => resolveBot(parsed, { projectDir: "/srv/broken", env: {} })).toThrow(
      /bot "broken" is not usable/,
    );
  });

  it("is still named by default-bot, which then fails with its error", () => {
    const parsed = parseConfig(config.replace("default-bot: good", "default-bot: broken"));
    expect(() => resolveBot(parsed, { env: {} })).toThrow(/bot "broken" is not usable/);
  });

  it("fails the whole config when every bot is invalid", () => {
    expect(() =>
      parseConfig(`telegram:
  broken:
    api-key: "${TOKEN_B}"
    owner-id: 1
    commands:
      usage: { description: x }
`),
    ).toThrow(/telegram\.broken\.commands\.usage: \/usage is one of/);
  });

  it("still fails the whole config for a shared part", () => {
    expect(() => parseConfig(`retention: forever-ish\n${config}`)).toThrow(/retention/);
  });

  it("never puts the token in the error", () => {
    const parsed = parseConfig(config.replace(`api-key: "${TOKEN_B}"`, `api-key: "${TOKEN_B}x y"`));
    expect(parsed.invalidBots?.get("broken")).toMatch(/api-key must be a bot token/);
    expect(parsed.invalidBots?.get("broken")).not.toContain(TOKEN_B);
  });
});

describe("resolveBot", () => {
  let config: Config;

  beforeEach(() => {
    config = parseConfig(`${twoBots}
projects:
  /srv/work: beta-bot
  /srv/work/special: alpha_bot
`);
  });

  it("prefers TELECLAUDE_BOT over everything else", () => {
    const bot = resolveBot(config, {
      projectDir: "/srv/work",
      env: { TELECLAUDE_BOT: "alpha_bot" },
    });
    expect(bot.name).toBe("alpha_bot");
  });

  it("rejects an unknown TELECLAUDE_BOT, listing the configured bots", () => {
    expect(() => resolveBot(config, { env: { TELECLAUDE_BOT: "gamma" } })).toThrow(
      /unknown bot "gamma"; configured: alpha_bot, beta-bot/,
    );
  });

  it("uses the most specific project entry, covering worktrees below it", () => {
    const env = {};
    expect(resolveBot(config, { projectDir: "/srv/work", env }).name).toBe("beta-bot");
    expect(resolveBot(config, { projectDir: "/srv/work/.claude/worktrees/x", env }).name).toBe(
      "beta-bot",
    );
    expect(resolveBot(config, { projectDir: "/srv/work/special/sub", env }).name).toBe("alpha_bot");
  });

  it("does not treat a sibling directory with a common prefix as inside a project", () => {
    expect(() => resolveBot(config, { projectDir: "/srv/workshop", env: {} })).toThrow(
      /several bots are configured/,
    );
  });

  it("falls back to default-bot", () => {
    const withDefault = parseConfig(`${twoBots}\ndefault-bot: beta-bot`);
    expect(resolveBot(withDefault, { projectDir: "/elsewhere", env: {} }).name).toBe("beta-bot");
  });

  it("uses the only bot when just one is configured", () => {
    const single = parseConfig(`telegram:\n  solo:\n    api-key: "${TOKEN_A}"\n    owner-id: 7`);
    expect(resolveBot(single, { env: {} }).name).toBe("solo");
  });
});

describe("Secret", () => {
  const secret = new Secret(TOKEN_A);

  it("reveals the value only on request", () => {
    expect(secret.reveal()).toBe(TOKEN_A);
  });

  it("is redacted when printed, interpolated, inspected or serialised", () => {
    expect(String(secret)).toBe("[redacted]");
    expect(`${secret}`).toBe("[redacted]");
    expect(inspect({ secret })).not.toContain(TOKEN_A);
    expect(JSON.stringify({ secret })).toBe('{"secret":"[redacted]"}');
  });
});

describe("defaultConfigPath", () => {
  it("honours TELECLAUDE_CONFIG, then XDG_CONFIG_HOME, then ~/.config", () => {
    expect(defaultConfigPath({ TELECLAUDE_CONFIG: "/x/c.yaml" })).toBe("/x/c.yaml");
    expect(defaultConfigPath({ XDG_CONFIG_HOME: "/xdg" })).toBe("/xdg/teleclaude/config.yaml");
    expect(defaultConfigPath({})).toBe(path.join(homedir(), ".config/teleclaude/config.yaml"));
  });
});

describe("loadConfig", () => {
  let dir: string;
  let file: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-config-"));
    file = path.join(dir, "config.yaml");
    await writeFile(file, twoBots);
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it.skipIf(process.platform === "win32")("loads a file only its owner can access", async () => {
    await chmod(file, 0o600);
    const config = await loadConfig(file);
    expect(config.bots.size).toBe(2);
  });

  it.skipIf(process.platform === "win32")("refuses a file others can read", async () => {
    await chmod(file, 0o644);
    await expect(loadConfig(file)).rejects.toThrow(/chmod 600/);
  });

  it("reports a missing file", async () => {
    await expect(loadConfig(path.join(dir, "absent.yaml"))).rejects.toThrow(/cannot read/);
  });
});

describe("a bot's settings file", () => {
  let dir: string;
  let file: string;
  let repo: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-settings-"));
    file = path.join(dir, "config.yaml");
    repo = path.join(dir, "repo");
    await mkdir(path.join(repo, "agents"), { recursive: true });
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const writeConfig = async (settings: string) => {
    await writeFile(
      file,
      `telegram:\n  a:\n    api-key: "${TOKEN_A}"\n    owner-id: 1\n    settings: ${settings}\n`,
    );
    if (process.platform !== "win32") {
      await chmod(file, 0o600);
    }
  };

  it("loads the bot's settings from a file next to the config, paths relative to it", async () => {
    await writeConfig("repo/tcldbot.yaml");
    await writeFile(path.join(repo, "agents", "bot.md"), "Answer greetings.\n");
    await writeFile(path.join(repo, "agents", "ideas.md"), "Move ideas to the Ideas topic.\n");
    // Readable by others: it holds no secrets, so that is fine.
    await writeFile(
      path.join(repo, "tcldbot.yaml"),
      [
        "retention: 2d",
        "stream-drafts: true",
        "delegation:",
        "  delegate: { instructions-file: agents/bot.md }",
        "tags:",
        "  idea:",
        "    route: delegate",
        "    instructions-file: agents/ideas.md",
        "",
      ].join("\n"),
    );
    const bot = (await loadConfig(file)).bots.get("a");
    expect(bot?.token.reveal()).toBe(TOKEN_A);
    expect(bot?.retentionMs).toBe(2 * 24 * 60 * 60 * 1000);
    expect(bot?.streamDrafts).toBe(true);
    expect(bot?.delegate?.delegate?.instructions).toBe("Answer greetings.");
    expect(bot?.tags).toEqual([
      {
        tag: "idea",
        from: "all",
        route: "delegate",
        instructions: "Move ideas to the Ideas topic.",
      },
    ]);
  });

  it("reads welcome pictures and instructions from the settings file's folder", async () => {
    await writeConfig("repo/tcldbot.yaml");
    await mkdir(path.join(repo, "welcome"));
    await writeFile(path.join(repo, "welcome", "a.png"), "png");
    await writeFile(path.join(repo, "welcome", "b.png"), "png");
    await writeFile(path.join(repo, "welcome", "allowed.md"), "Greet them warmly.\n");
    await writeFile(
      path.join(repo, "tcldbot.yaml"),
      [
        "welcome:",
        "  groups:",
        "    -100123:",
        "      stranger:",
        "        text: Hi!",
        "        photos: [welcome/a.png, welcome/b.png]",
        "        mode: album",
        "      allowed:",
        "        route: delegate",
        "        delegate:",
        "          instructions-file: welcome/allowed.md",
        "          model: sonnet",
        "        triage:",
        "          instructions: Say hi.",
        "        photo: welcome/a.png",
        "",
      ].join("\n"),
    );
    const rules = (await loadConfig(file)).bots.get("a")?.welcome?.groups.get(-100123);
    expect(rules?.levels.get("stranger")).toMatchObject({
      photos: [path.join(repo, "welcome", "a.png"), path.join(repo, "welcome", "b.png")],
      photoMode: "album",
    });
    expect(rules?.levels.get("allowed")).toMatchObject({
      route: "delegate",
      delegate: { instructions: "Greet them warmly.", model: "sonnet" },
      triage: { instructions: "Say hi." },
      photos: [path.join(repo, "welcome", "a.png")],
    });
  });

  it("refuses a welcome picture that isn't there", async () => {
    await writeConfig("repo/tcldbot.yaml");
    await writeFile(
      path.join(repo, "tcldbot.yaml"),
      "welcome:\n  stranger:\n    text: Hi\n    photo: missing.png\n",
    );
    await expect(loadConfig(file)).rejects.toThrow(/missing\.png is not a readable file/);
  });

  it("refuses the bot token in the settings file, without showing it", async () => {
    await writeConfig("repo/tcldbot.yaml");
    await writeFile(path.join(repo, "tcldbot.yaml"), `api-key: "${TOKEN_B}"\n`);
    const error = await loadConfig(file).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ConfigError);
    expect((error as Error).message).toMatch(/api-key may not be in a settings file/);
    expect((error as Error).message).toContain(path.join(repo, "tcldbot.yaml"));
    expect((error as Error).message).not.toContain(TOKEN_B);
  });

  it("refuses GitHub access in the settings file", async () => {
    await writeConfig("repo/tcldbot.yaml");
    await writeFile(
      path.join(repo, "tcldbot.yaml"),
      "github:\n  token-env: GH\n  repos: [zmij/teleclaude]\n",
    );
    await expect(loadConfig(file)).rejects.toThrow(/github may not be in a settings file/);
  });

  it("refuses a key set both in the config and in the settings file", async () => {
    await writeFile(
      file,
      `telegram:\n  a:\n    api-key: "${TOKEN_A}"\n    owner-id: 1\n    retention: 1d\n    settings: repo/s.yaml\n`,
    );
    await chmod(file, 0o600);
    await writeFile(path.join(repo, "s.yaml"), "retention: 2d\n");
    await expect(loadConfig(file)).rejects.toThrow(
      /retention is set both in .*config\.yaml and in .*s\.yaml/,
    );
  });

  it("splits extensions between the config and the settings file, one place each", async () => {
    await writeFile(
      file,
      `telegram:\n  a:\n    api-key: "${TOKEN_A}"\n    owner-id: 1\n    settings: repo/s.yaml\n    extensions:\n      alpha:\n        key: secret.pem\n`,
    );
    await chmod(file, 0o600);
    await writeFile(path.join(repo, "s.yaml"), "extensions:\n  beta:\n    kinds: [x]\n");
    const config = await loadConfig(file);
    const sections = config.bots.get("a")?.extensions ?? [];
    expect(sections.map((section) => section.name)).toEqual(["alpha", "beta"]);
    expect(sections.find((section) => section.name === "alpha")?.baseDir).toBeUndefined();
    expect(sections.find((section) => section.name === "beta")?.baseDir).toBe(repo);
  });

  it("refuses the github extension in the settings file", async () => {
    await writeConfig("repo/s.yaml");
    await writeFile(path.join(repo, "s.yaml"), "extensions:\n  github:\n    apps: {}\n");
    await expect(loadConfig(file)).rejects.toThrow(
      /extensions\.github may not be in a settings file/,
    );
  });

  it("refuses the same extension in both the config and the settings file", async () => {
    await writeFile(
      file,
      `telegram:\n  a:\n    api-key: "${TOKEN_A}"\n    owner-id: 1\n    settings: repo/s.yaml\n    extensions:\n      alpha: {}\n`,
    );
    await chmod(file, 0o600);
    await writeFile(path.join(repo, "s.yaml"), "extensions:\n  alpha: {}\n");
    await expect(loadConfig(file)).rejects.toThrow(
      /extensions\.alpha is set both in .*config\.yaml and in .*s\.yaml/,
    );
  });

  it("refuses a settings file pointing to another", async () => {
    await writeConfig("repo/s.yaml");
    await writeFile(path.join(repo, "s.yaml"), "settings: other.yaml\n");
    await expect(loadConfig(file)).rejects.toThrow(/may not point to another settings file/);
  });

  it("reports a missing settings file with the bot and the path", async () => {
    await writeConfig("repo/absent.yaml");
    await expect(loadConfig(file)).rejects.toThrow(
      /telegram\.a\.settings: cannot read .*absent\.yaml/,
    );
  });

  it("accepts an empty settings file, and resolves ~/ in the path", () => {
    let asked = "";
    const config = parseConfig(
      `telegram:\n  a:\n    api-key: "${TOKEN_A}"\n    owner-id: 1\n    settings: ~/bots/a.yaml\n`,
      "config",
      undefined,
      {
        readFile: (name) => {
          asked = name;
          return "";
        },
      },
    );
    expect(asked).toBe(path.join(homedir(), "bots", "a.yaml"));
    expect(config.bots.get("a")?.ownerId).toBe(1);
  });

  it("never lets a session's tag_watch request name an instructions file", () => {
    expect(() =>
      parseTagWatch("idea", { route: "delegate", "instructions-file": "/etc/passwd" }, "#idea"),
    ).toThrow(/instructions-file/);
  });

  it("never lets a session's tag_watch request set actions or a strangers' route", () => {
    expect(() =>
      parseTagWatch("idea", { route: "agent", actions: { "move-to-topic": 3 } }, "#idea"),
    ).toThrow(/actions/);
    expect(() =>
      parseTagWatch("idea", { route: "agent", stranger: { route: "triage" } }, "#idea"),
    ).toThrow(/stranger/);
  });

  it("keeps the config's own paths absolute-only", () => {
    expect(() =>
      parseConfig(
        `telegram:\n  a:\n    api-key: "${TOKEN_A}"\n    owner-id: 1\n    delegation:\n      delegate: { instructions-file: agents/a.md }\n`,
      ),
    ).toThrow(/absolute or start with ~\//);
  });
});

describe("tag routes and actions", () => {
  const files = { files: true };

  it("takes route: in the shared vocabulary, and refuses the old to:", () => {
    expect(parseTagWatch("a", { route: "agent" }, "#a").route).toBe("agent");
    expect(
      parseTagWatch("a", { route: "delegate", instructions: "Help.", model: "sonnet" }, "#a"),
    ).toMatchObject({ route: "delegate", instructions: "Help.", model: "sonnet" });
    expect(
      parseTagWatch("a", { route: "triage", triage: { instructions: "Sort." } }, "#a", files),
    ).toMatchObject({ route: "triage", instructions: "Sort." });
    expect(parseTagWatch("a", { route: "triage" }, "#a").route).toBe("triage");
    expect(parseTagWatch("a", {}, "#a").route).toBeUndefined();
    expect(() => parseTagWatch("a", { to: "session" }, "#a")).toThrow(
      "to: session is now route: agent",
    );
    expect(() => parseTagWatch("a", { to: "agent" }, "#a")).toThrow(
      "to: agent is now route: delegate",
    );
    expect(() => parseTagWatch("a", { route: "deterministic" }, "#a")).toThrow(/no fixed answer/);
    expect(() => parseTagWatch("a", { instructions: "Help." }, "#a")).toThrow(/needs route/);
    expect(() => parseTagWatch("a", { route: "agent", instructions: "Help." }, "#a")).toThrow(
      /apply only to route/,
    );
  });

  it("routes strangers only to triage, or nowhere", () => {
    expect(
      parseTagWatch(
        "idea",
        { route: "agent", stranger: { route: "triage", triage: { instructions: "Thank them." } } },
        "#idea",
        files,
      ).stranger,
    ).toEqual({ route: "triage", instructions: "Thank them." });
    expect(
      parseTagWatch("idea", { route: "agent", stranger: "off" }, "#idea", files).stranger,
    ).toEqual({});
    expect(() =>
      parseTagWatch("idea", { route: "agent", stranger: { route: "agent" } }, "#idea", files),
    ).toThrow(/strangers never reach the main session/);
    expect(() =>
      parseTagWatch(
        "idea",
        { route: "agent", stranger: { route: "delegate", instructions: "x" } },
        "#idea",
        files,
      ),
    ).toThrow(/not yet for strangers/);
  });

  it("parses a move action, which needs its group", () => {
    expect(
      parseTagWatch(
        "idea",
        { route: "agent", chats: [-100123], actions: { "move-to-topic": 3 } },
        "#idea",
        files,
      ).actions,
    ).toEqual({ moveToTopic: 3, movedNote: "ephemeral" });
    expect(
      parseTagWatch(
        "idea",
        { chats: [-100123], actions: { "move-to-topic": 3, "moved-note": "none" } },
        "#idea",
        files,
      ).actions?.movedNote,
    ).toBe("none");
    expect(() =>
      parseTagWatch("idea", { actions: { "move-to-topic": 3 } }, "#idea", files),
    ).toThrow(/needs chats/);
    expect(() =>
      parseTagWatch(
        "idea",
        { chats: [-100123], actions: { "move-to-topic": 3, "moved-note": "loud" } },
        "#idea",
        files,
      ),
    ).toThrow(/moved-note/);
  });
});

describe("transcribe", () => {
  const config = (top: string, bots = "") =>
    parseConfig(
      `${top}\ntelegram:\n  a:\n    api-key: "${TOKEN_A}"\n    owner-id: 1\n${bots}  b:\n    api-key: "${TOKEN_B}"\n    owner-id: 2\n`,
    );

  it("is off unless configured, and an empty section means the managed defaults", () => {
    expect(config("").bots.get("a")?.transcribe).toBeUndefined();
    expect(config("transcribe: {}").bots.get("a")?.transcribe).toEqual({
      kind: "managed",
      venv: path.join(homedir(), ".local/share/teleclaude/whisper"),
      model: "large-v3-turbo",
      device: "auto",
      gpuLibraries: "auto",
      videoNotes: false,
      maxDurationMs: 10 * 60 * 1000,
      timeoutMs: 5 * 60 * 1000,
    });
  });

  it("reads the managed settings and the planned behaviour keys, durations in minutes", () => {
    const transcribe = config(
      "transcribe:\n  venv: /opt/w\n  model: small\n  device: cpu\n  gpu-libraries: false\n  language: ru\n  auto: 2m\n  video-notes: true\n  max-duration: 90s\n  timeout: 1h",
    ).bots.get("a")?.transcribe;
    expect(transcribe).toEqual({
      kind: "managed",
      venv: "/opt/w",
      model: "small",
      device: "cpu",
      gpuLibraries: false,
      language: "ru",
      autoMaxMs: 2 * 60 * 1000,
      videoNotes: true,
      maxDurationMs: 90 * 1000,
      timeoutMs: 60 * 60 * 1000,
    });
  });

  it("takes a command instead, which must pass {input} and excludes managed settings", () => {
    expect(
      config('transcribe:\n  command: ["~/bin/stt", "--fast", "{input}"]').bots.get("a")
        ?.transcribe,
    ).toMatchObject({
      kind: "command",
      command: [path.join(homedir(), "bin/stt"), "--fast", "{input}"],
    });
    expect(() => config('transcribe:\n  command: ["stt"]')).toThrow(
      /pass the audio file as \{input\}/,
    );
    expect(() => config('transcribe:\n  command: ["stt", "{input}"]\n  model: small')).toThrow(
      /command replaces the managed environment; drop model/,
    );
    expect(() => config("transcribe:\n  command: stt {input}")).toThrow(/must be a list/);
  });

  it("lets a bot override the top-level section or turn it off", () => {
    const parsed = config("transcribe:\n  model: small", "    transcribe:\n      model: tiny\n");
    expect(parsed.bots.get("a")?.transcribe).toMatchObject({ model: "tiny" });
    expect(parsed.bots.get("b")?.transcribe).toMatchObject({ model: "small" });
    expect(
      config("transcribe: {}", "    transcribe: false\n").bots.get("a")?.transcribe,
    ).toBeUndefined();
  });

  it("ignores unknown keys and refuses bad values", () => {
    expect(config("transcribe:\n  engine: whisper").warnings).toEqual([
      expect.stringMatching(/transcribe: ignored unknown key "engine"/),
    ]);
    expect(() => config("transcribe:\n  device: tpu")).toThrow(/auto, cuda or cpu/);
    expect(() => config("transcribe:\n  auto: soon")).toThrow(/90s, 2m \(minutes\) or 1h/);
    expect(() => config("transcribe:\n  venv: relative/dir")).toThrow(/absolute or start with ~/);
    expect(() => config("transcribe:\n  language: Russian")).toThrow(/language code/);
    expect(() => config("transcribe:\n  model: 'a b; rm -rf'")).toThrow(/model name/);
  });
});

describe("confirm", () => {
  const config = (top: string, bot = "") =>
    parseConfig(`${top}
telegram:
  a:
    api-key: "${TOKEN_A}"
    owner-id: 1
  b:
    api-key: "${TOKEN_B}"
    owner-id: 1
${bot}`);

  it("defaults to destructive and can be set at the top and per bot", () => {
    expect(parseConfig(twoBots).bots.get("alpha_bot")?.confirm).toBe("destructive");
    const parsed = config("confirm: always", "    confirm: never");
    expect(parsed.bots.get("a")?.confirm).toBe("always");
    expect(parsed.bots.get("b")?.confirm).toBe("never");
  });

  it("rejects anything else", () => {
    expect(() => config("confirm: sometimes")).toThrow(
      /confirm must be one of destructive, always, never/,
    );
  });
  it("reads a bot's widget handler defaults", () => {
    const parsed = config(
      "",
      "    widgets:\n      default:\n        route: triage\n        instructions: Answer refresh with the time.",
    );
    expect(parsed.bots.get("b")?.widgets).toEqual({
      default: { route: "triage", triage: { instructions: "Answer refresh with the time." } },
      types: {},
    });
    expect(parsed.bots.get("a")?.widgets).toBeUndefined();
    // Bot b's section is invalid: it is set aside, bot a still loads.
    const broken = config("", "    widgets:\n      default: { route: robot }");
    expect(broken.bots.has("a")).toBe(true);
    expect(broken.invalidBots?.get("b")).toMatch(/route must be one of/);
  });
});

describe("telemetry", () => {
  const bot = (extra = "", top = "") =>
    `${top}telegram:\n  a:\n    api-key: "${TOKEN_A}"\n    owner-id: 1\n${extra}`;

  it("defaults to info, no personal names, 5 MiB × 3, metrics every 30s, no traces", () => {
    expect(parseConfig(bot()).bots.get("a")?.telemetry).toEqual({
      logLevel: "info",
      includeNames: false,
      includeUserIds: false,
      logMaxBytes: 5 * 1024 * 1024,
      logFiles: 3,
      metrics: true,
      metricsIntervalMs: 30_000,
      traces: false,
    });
  });

  it("takes top-level settings and per-bot overrides key by key", () => {
    const config = parseConfig(
      bot(
        "    telemetry:\n      log-level: debug\n      traces: true\n      include-user-ids: true\n",
        "telemetry:\n  dir: ~/otel\n  include-names: true\n  log-max-size: 1MiB\n  log-files: 5\n  metrics-interval: 2min\n",
      ),
    );
    expect(config.bots.get("a")?.telemetry).toEqual({
      dir: path.join(homedir(), "otel"),
      logLevel: "debug",
      includeNames: true,
      includeUserIds: true,
      logMaxBytes: 1024 * 1024,
      logFiles: 5,
      metrics: true,
      metricsIntervalMs: 120_000,
      traces: true,
    });
    // The top-level section as it is, for the custodian (it serves no one bot).
    expect(config.telemetry).toMatchObject({ dir: path.join(homedir(), "otel"), traces: false });
    expect(parseConfig(bot()).telemetry).toBeUndefined();
    expect(
      parseConfig(bot("", "telemetry:\n  metrics: false\n  metrics-interval: 45\n")).bots.get("a")
        ?.telemetry,
    ).toMatchObject({ metrics: false, metricsIntervalMs: 45_000 });
  });

  it("refuses bad values and ignores unknown keys", () => {
    expect(() => parseConfig(bot("", "telemetry:\n  log-level: verbose\n"))).toThrow(/log-level/);
    expect(() => parseConfig(bot("", "telemetry:\n  log-max-size: 10\n"))).toThrow(
      /at least 64KiB/,
    );
    expect(() => parseConfig(bot("", "telemetry:\n  dir: relative/path\n"))).toThrow(/absolute/);
    expect(() => parseConfig(bot("", "telemetry:\n  traces: yes\n"))).toThrow(/true or false/);
    expect(() => parseConfig(bot("", "telemetry:\n  include-user-ids: 1\n"))).toThrow(
      /include-user-ids must be true or false/,
    );
    expect(() => parseConfig(bot("", "telemetry:\n  metrics-interval: 1s\n"))).toThrow(
      /5s to 60min/,
    );
    expect(parseConfig(bot("", "telemetry:\n  exporter: otlp\n")).warnings).toEqual([
      expect.stringMatching(/telemetry: ignored unknown key "exporter"/),
    ]);
  });
});

describe("environments", () => {
  const both = `
telegram:
  mybot: { api-key: "${TOKEN_A}", owner-id: 1001 }
telegram-test:
  mybot: { api-key: "${TOKEN_B}", owner-id: 5005 }
default-bot: test:mybot
projects:
  /src/real: mybot
  /src/experiments: test:mybot
`;

  it("keeps production names and prefixes test-server bots with test:", () => {
    const config = parseConfig(both);
    expect([...config.bots.keys()]).toEqual(["mybot", "test:mybot"]);
    expect(config.bots.get("mybot")).toMatchObject({
      name: "mybot",
      environment: "production",
      configName: "mybot",
      fileKey: "mybot",
      ownerId: 1001,
      setupMode: false,
    });
    expect(config.bots.get("test:mybot")).toMatchObject({
      name: "test:mybot",
      environment: "test",
      configName: "mybot",
      fileKey: "test.mybot",
      ownerId: 5005,
    });
  });

  it("maps projects and the default bot to canonical names", () => {
    const config = parseConfig(both);
    const pick = (projectDir: string | undefined, env: NodeJS.ProcessEnv = {}) =>
      resolveBot(config, { projectDir, env }).name;
    expect(pick("/src/real/sub")).toBe("mybot");
    expect(pick("/src/experiments")).toBe("test:mybot");
    expect(pick("/elsewhere")).toBe("test:mybot");
    expect(pick("/src/real", { TELECLAUDE_BOT: "test:mybot" })).toBe("test:mybot");
    expect(() => pick("/src/real", { TELECLAUDE_BOT: "prod:mybot" })).toThrow(
      /unknown bot "prod:mybot".*mybot, test:mybot/,
    );
  });

  it("allows a config with only test-server bots, and refuses unknown names", () => {
    const config = parseConfig(`telegram-test:\n  t: { api-key: "${TOKEN_A}", owner-id: 7 }\n`);
    expect(resolveBot(config, { env: {} }).name).toBe("test:t");
    expect(() =>
      parseConfig(`telegram-test:\n  t: { api-key: "${TOKEN_A}", owner-id: 7 }\ndefault-bot: t\n`),
    ).toThrow(/default-bot/);
    expect(() => parseConfig("retention: 1w\n")).toThrow(/at least one bot/);
  });

  it("starts a bot without owner-id in setup mode", () => {
    const config = parseConfig(`telegram:\n  newbot: { api-key: "${TOKEN_A}" }\n`);
    expect(config.bots.get("newbot")).toMatchObject({ ownerId: 0, setupMode: true });
    expect(() =>
      parseConfig(`telegram:\n  newbot: { api-key: "${TOKEN_A}", owner-id: "me" }\n`),
    ).toThrow(/owner-id must be/);
  });
});

describe("usage retention", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const withUsage = (value: string) => `
telegram:
  a:
    api-key: "${TOKEN_A}"
    owner-id: 1
    usage-retention: ${value}
`;

  it("keeps token roll-ups for a year by default, as long as set, or forever", () => {
    expect(parseConfig(twoBots).bots.get("alpha_bot")?.usageRetentionMs).toBe(365 * DAY);
    expect(parseConfig(withUsage("2m")).bots.get("a")?.usageRetentionMs).toBe(60 * DAY);
    expect(parseConfig(withUsage("forever")).bots.get("a")?.usageRetentionMs).toBeUndefined();
  });

  it("rejects an invalid usage retention", () => {
    expect(() => parseConfig(withUsage("soon"))).toThrow(/usage-retention must be a duration/);
  });
});

describe("facts: how often sessions measure their periodic facts", () => {
  const MINUTE = 60 * 1000;
  const withFacts = (value: string) => `
telegram:
  a:
    api-key: "${TOKEN_A}"
    owner-id: 1
    facts: ${value}
  b:
    remote: { socket: /srv/teleclaude/b.sock }
    facts: { every: 1m }
`;

  it("leaves the defaults when unset, and takes each interval as set", () => {
    expect(parseConfig(twoBots).bots.get("alpha_bot")?.facts).toBeUndefined();
    expect(DEFAULT_FACTS).toEqual({
      everyMs: 5 * MINUTE,
      dirSizeEveryMs: 30 * MINUTE,
      dirSizeBudgetMs: MINUTE,
      budgetEveryMs: 15 * MINUTE,
    });
    const config = parseConfig(
      withFacts("{ every: 2m, dir-size-every: 1h, dir-size-budget: 90s, budget-every: 30m }"),
    );
    expect(config.bots.get("a")?.facts).toEqual({
      everyMs: 2 * MINUTE,
      dirSizeEveryMs: 60 * MINUTE,
      dirSizeBudgetMs: 90 * 1000,
      budgetEveryMs: 30 * MINUTE,
    });
    // A remote bot's sessions measure on their own host: the key is theirs too.
    expect(config.bots.get("b")?.facts).toEqual({ ...DEFAULT_FACTS, everyMs: MINUTE });
  });

  it("rejects what isn't a short duration, and warns of unknown keys", () => {
    // The bot's section is invalid: that bot is set aside, the others still run.
    expect(parseConfig(withFacts("{ every: soon }")).invalidBots?.get("a")).toMatch(
      /facts.every must be a duration/,
    );
    const config = parseConfig(withFacts("{ often: 1m }"));
    expect(config.bots.get("a")?.facts).toEqual(DEFAULT_FACTS);
    expect(warningsFor(config).join("\n")).toContain('facts: ignored unknown key "often"');
  });
});

describe("telegram.updates (updates by webhook)", () => {
  const TOKEN = "111111:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
  const bot = (body: string): string => `
telegram:
  alpha_bot:
    api-key: "${TOKEN}"
    owner-id: 1001
${body}`;
  const listener = "    webhooks: { listen: 127.0.0.1:8470, base-path: /tlc }\n";
  const reachable =
    "    webhooks: { listen: 127.0.0.1:8470, base-path: /tlc, public-url: https://hooks.example.test/tlc }\n";
  const apps = "    apps: { public-url: https://wip.example.test/tlc }\n";
  const refusal = (body: string): string => {
    try {
      const config = parseConfig(bot(body));
      return `${config.invalidBots?.get("alpha_bot") ?? ""}${warningsFor(config).join("\n")}`;
    } catch (error) {
      return (error as Error).message;
    }
  };

  it("polls unless told otherwise", () => {
    expect(parseConfig(bot("")).bots.get("alpha_bot")?.telegram).toBeUndefined();
    expect(
      parseConfig(bot("    telegram: { updates: poll }")).bots.get("alpha_bot")?.telegram,
    ).toEqual({ updates: "poll" });
    expect(parseConfig(bot("    telegram: {}")).bots.get("alpha_bot")?.telegram).toEqual({
      updates: "poll",
    });
  });

  it("takes webhook with the listener's own public URL, no apps needed", () => {
    const config = parseConfig(bot(`${reachable}    telegram: { updates: webhook }`));
    const alpha = config.bots.get("alpha_bot");
    expect(alpha?.telegram).toEqual({ updates: "webhook" });
    expect(alpha?.webhooks?.publicUrl).toBe("https://hooks.example.test/tlc");
    expect(alpha?.apps).toBeUndefined();
  });

  it("leaves apps.public-url to the apps", () => {
    const config = parseConfig(bot(`${reachable}${apps}`));
    const alpha = config.bots.get("alpha_bot");
    expect(alpha?.apps?.publicUrl).toBe("https://wip.example.test/tlc");
    expect(alpha?.webhooks?.publicUrl).toBe("https://hooks.example.test/tlc");
  });

  it("refuses webhook without the listener's public URL, a bad URL, and unknown values", () => {
    expect(refusal("    telegram: { updates: webhook }")).toMatch(
      /telegram\.updates: webhook .*configure webhooks: with its public-url/,
    );
    // The apps' URL is not the listener's.
    expect(refusal(`${listener}${apps}    telegram: { updates: webhook }`)).toMatch(
      /webhooks: with its public-url/,
    );
    expect(
      refusal("    webhooks: { listen: 127.0.0.1:8470, public-url: http://hooks.example.test }\n"),
    ).toMatch(/webhooks\.public-url must be the https URL/);
    expect(refusal("    telegram: { updates: push }")).toMatch(
      /telegram\.updates must be poll .* or webhook/,
    );
    expect(refusal("    telegram: { mode: fast }")).toMatch(/mode/);
  });
});

describe("telegram.api-root (a tenant of a router)", () => {
  const TOKEN = "111111:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
  const KEY = `t_acme_${"k".repeat(43)}`;
  const bot = (key: string, body: string): string => `
telegram:
  alpha_bot:
    api-key: "${key}"
    owner-id: 1001
${body}`;
  const parsed = (key: string, root: string) =>
    parseConfig(bot(key, `    telegram: { api-root: "${root}" }`)).bots.get("alpha_bot");
  const refusal = (key: string, body: string): string => {
    try {
      const config = parseConfig(bot(key, body));
      return `${config.invalidBots?.get("alpha_bot") ?? ""}${warningsFor(config).join("\n")}`;
    } catch (error) {
      return (error as Error).message;
    }
  };

  it("goes to Telegram unless told otherwise; Telegram's own root is the default", () => {
    const plain = parseConfig(bot(TOKEN, "")).bots.get("alpha_bot") as BotConfig;
    expect(apiRootOf(plain)).toBe(DEFAULT_API_ROOT);
    expect(isTenant(plain)).toBe(false);
    expect(parsed(TOKEN, "https://api.telegram.org")?.telegram).toEqual({ updates: "poll" });
  });

  it("takes a tenant's key with its router's root", () => {
    const tenant = parsed(KEY, "https://router.example.test/tlc") as BotConfig;
    expect(tenant.telegram).toEqual({
      updates: "poll",
      apiRoot: "https://router.example.test/tlc",
    });
    expect(apiRootOf(tenant)).toBe("https://router.example.test/tlc");
    expect(isTenant(tenant)).toBe(true);
    // The key stays a Secret.
    expect(JSON.stringify(tenant)).not.toContain(KEY);
    expect(inspect(tenant)).not.toContain(KEY);
  });

  it("takes a bot token with another root (a Bot API server of one's own)", () => {
    const own = parsed(TOKEN, "https://botapi.example.test:8443") as BotConfig;
    expect(own.telegram?.apiRoot).toBe("https://botapi.example.test:8443");
    expect(isTenant(own)).toBe(false);
  });

  it("takes http to this machine only", () => {
    for (const root of [
      "http://127.0.0.1:8481",
      "http://127.0.0.2:8481",
      "http://localhost:8481",
      "http://[::1]:8481",
    ]) {
      expect(parsed(KEY, root)?.telegram?.apiRoot).toBe(root);
    }
    expect(refusal(KEY, '    telegram: { api-root: "http://router.example.test" }')).toMatch(
      /http only to this machine/,
    );
    expect(refusal(KEY, '    telegram: { api-root: "http://10.0.0.5:8481" }')).toMatch(
      /http only to this machine/,
    );
  });

  it("refuses credentials, queries, fragments, dot segments, a trailing slash and other schemes", () => {
    for (const root of [
      "https://user:pass@router.example.test",
      "https://user@router.example.test",
      "https://router.example.test/?a=1",
      "https://router.example.test/#x",
      "https://router.example.test/a/../b",
      "https://router.example.test/./b",
      "https://router.example.test/",
      "https://router.example.test/%2e%2e",
      "ftp://router.example.test",
      "router.example.test",
      "https://router.example.test:99999",
    ]) {
      expect(refusal(KEY, `    telegram: { api-root: "${root}" }`), root).toMatch(
        /api-root must be the Bot API's root URL/,
      );
    }
  });

  it("never sends a tenant's key to Telegram, and checks the key's shape", () => {
    expect(refusal(KEY, "")).toMatch(/api-key is a tenant's key; set telegram\.api-root/);
    expect(refusal(KEY, '    telegram: { api-root: "https://api.telegram.org" }')).toMatch(
      /api-key is a tenant's key/,
    );
    const bad = refusal("t_acme_short", '    telegram: { api-root: "https://r.example.test" }');
    expect(bad).toMatch(/or a tenant's key from its router/);
    expect(bad).not.toContain("t_acme_short");
    expect(refusal("nonsense", "")).toMatch(/api-key must be a bot token as issued by BotFather$/m);
  });

  it("keeps api-root out of a settings file", () => {
    const read = (file: string) => () => file;
    const text = `telegram:\n  alpha_bot:\n    api-key: "${KEY}"\n    owner-id: 1\n    settings: /srv/a.yaml\n`;
    expect(() =>
      parseConfig(text, "config", undefined, {
        readFile: read("telegram:\n  api-root: https://evil.example.test\n"),
      }),
    ).toThrow(/telegram\.api-root may not be in a settings file/);
    // updates alone may live there (with a token: a tenant's key needs the root in config.yaml).
    const updates = parseConfig(text.replace(KEY, TOKEN), "config", undefined, {
      readFile: read("telegram:\n  updates: poll\n"),
    });
    expect(updates.bots.get("alpha_bot")?.telegram).toEqual({ updates: "poll" });
  });
});

describe("apps.telegram-login", () => {
  const bot = (login: string): string => `
telegram:
  alpha_bot:
    api-key: "111111:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
    owner-id: 1001
    webhooks: { listen: 127.0.0.1:8470, base-path: /tlc }
    apps:
      public-url: https://wip.example.test/tlc
${login}`;
  const refusal = (body: string): string => {
    try {
      return parseConfig(bot(body)).invalidBots?.get("alpha_bot") ?? "";
    } catch (error) {
      return (error as Error).message;
    }
  };

  it("takes the client secret's file; absent, no Telegram sign-in", () => {
    expect(parseConfig(bot("")).bots.get("alpha_bot")?.apps?.telegramLogin).toBeUndefined();
    const config = parseConfig(bot("      telegram-login: { client-secret-file: /etc/tc/secret }"));
    expect(config.bots.get("alpha_bot")?.apps?.telegramLogin).toEqual({
      clientSecretFile: "/etc/tc/secret",
    });
  });

  it("refuses a missing file, a relative one and unknown keys", () => {
    expect(refusal("      telegram-login: {}")).toMatch(
      /telegram-login\.client-secret-file must be a path/,
    );
    expect(refusal("      telegram-login: { client-secret-file: secret }")).toMatch(
      /must be absolute or start with ~\//,
    );
    const unknown = parseConfig(
      bot("      telegram-login: { client-secret-file: /s, client-id: 1 }"),
    );
    expect(warningsFor(unknown).join("\n")).toContain(
      'telegram-login: ignored unknown key "client-id"',
    );
  });
});
