import { chmod, mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  BUNDLES,
  checkInline,
  checkTargets,
  type DoctorDeps,
  type DoctorReport,
  doctorExitCode,
  REQUIRED_NODE_MAJOR,
  redact,
  runDoctor,
  type SwitchboardAnswers,
} from "./doctor.js";

const FAKE_TOKEN = "123456789:AAAAfakeTokenForTestsOnly_xxxxxxxx";
const NOW = Date.parse("2026-12-09T12:00:00Z");

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "teleclaude-doctor-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function writeConfig(text: string, mode = 0o600): Promise<string> {
  const file = path.join(dir, "config.yaml");
  await writeFile(file, text);
  await chmod(file, mode);
  return file;
}

const CONFIG = [
  "telegram:",
  "  mybot:",
  `    api-key: "${FAKE_TOKEN}"`,
  "    owner-id: 42",
  "telegram-test:",
  "  newbot:",
  `    api-key: "${FAKE_TOKEN}"`,
  "",
].join("\n");

async function pluginRoot(release: boolean): Promise<string> {
  const root = path.join(dir, "plugin");
  await mkdir(path.join(root, "dist"), { recursive: true });
  await mkdir(path.join(root, ".claude-plugin"), { recursive: true });
  await writeFile(path.join(root, ".claude-plugin", "plugin.json"), '{"version":"0.1.60"}');
  for (const bundle of BUNDLES) {
    await writeFile(path.join(root, "dist", bundle), "");
  }
  if (release) {
    await writeFile(path.join(root, "RELEASE"), "teleclaude plugin 0.1.60\nbuilt from abc1234\n");
  }
  return root;
}

async function deps(overrides: Partial<DoctorDeps> = {}): Promise<DoctorDeps> {
  const log = path.join(dir, "plugin-start.log");
  await writeFile(
    log,
    `${JSON.stringify({ at: new Date(NOW - 60_000).toISOString(), steps: ["ready"], version: "0.1.60" })}\n`,
  );
  return {
    configFile: overrides.configFile ?? (await writeConfig(CONFIG)),
    nodeVersion: `${REQUIRED_NODE_MAJOR}.1.0`,
    pluginRoot: overrides.pluginRoot ?? (await pluginRoot(true)),
    build: { version: "0.1.60", source: "abc1234" },
    runtimeDir: path.join(dir, "missing-runtime"),
    dataDir: path.join(dir, "missing-data"),
    telemetryDir: () => path.join(dir, "missing-otel"),
    startupLog: log,
    ask: async () => undefined,
    transcription: async () => ({ kind: "not-configured" }),
    now: () => NOW,
    canUseScope: () => false,
    ...overrides,
  };
}

function check(report: DoctorReport, name: string, bot?: string) {
  const found = report.checks.find(
    (entry) => entry.name === name && (bot === undefined || entry.bot === bot),
  );
  if (found === undefined) {
    throw new Error(`no ${name} check in ${JSON.stringify(report.checks)}`);
  }
  return found;
}

describe("doctor", () => {
  it("passes a sound setup with no switchboard running, and warns about a bot in setup mode", async () => {
    const report = await runDoctor(await deps());
    expect(check(report, "config")).toMatchObject({ status: "pass" });
    expect(check(report, "config").detail).toMatch(
      /2 bot\(s\): mybot, test:newbot \(1 on the test server\)/,
    );
    expect(check(report, "owner", "test:newbot")).toMatchObject({ status: "warn" });
    expect(check(report, "node").status).toBe("pass");
    expect(check(report, "build").status).toBe("pass");
    expect(check(report, "plugin start")).toMatchObject({ status: "pass" });
    expect(check(report, "switchboard", "mybot")).toMatchObject({
      status: "pass",
      detail: expect.stringMatching(/not running/),
    });
    expect(report.status).toBe("warn");
    expect(doctorExitCode(report.status)).toBe(1);
  });

  it("fails a missing config, and one others can read, without parsing it", async () => {
    const missing = await runDoctor(await deps({ configFile: path.join(dir, "nope.yaml") }));
    expect(check(missing, "config")).toMatchObject({ status: "fail" });
    expect(missing.checks.some((entry) => entry.name === "switchboard")).toBe(false);

    const open = await runDoctor(await deps({ configFile: await writeConfig(CONFIG, 0o644) }));
    expect(check(open, "config")).toMatchObject({
      status: "fail",
      hint: expect.stringMatching(/^chmod 600 /),
    });
    expect(doctorExitCode(open.status)).toBe(2);
  });

  it("reports an invalid config with its error, never a token", async () => {
    const file = await writeConfig(
      `telegram:\n  mybot:\n    api-key: "${FAKE_TOKEN}"\n    retention: soon\n`,
    );
    const report = await runDoctor(await deps({ configFile: file }));
    expect(check(report, "config").status).toBe("fail");
    expect(JSON.stringify(report)).not.toContain(FAKE_TOKEN);
  });

  it("fails a bot set aside as invalid, for that bot only, never a token", async () => {
    const file = await writeConfig(
      `telegram:\n  mybot:\n    api-key: "${FAKE_TOKEN}"\n    owner-id: 1\n  other:\n    api-key: "${FAKE_TOKEN}"\n    owner-id: 1\n    commands:\n      rename: { description: x }\n`,
    );
    const report = await runDoctor(await deps({ configFile: file }));
    const failed = report.checks.filter(
      (entry) => entry.name === "config" && entry.status === "fail",
    );
    expect(failed).toEqual([
      expect.objectContaining({
        bot: "other",
        detail: expect.stringMatching(/other is set aside.*\/rename is one of/),
      }),
    ]);
    expect(report.checks.some((entry) => entry.name === "config" && entry.status === "pass")).toBe(
      true,
    );
    expect(JSON.stringify(report)).not.toContain(FAKE_TOKEN);
    const only = await runDoctor(await deps({ configFile: file, only: "other" }));
    expect(only.checks.some((entry) => /no bot "other"/.test(entry.detail))).toBe(false);
  });

  it("warns about unknown keys the config had, by path, never a value", async () => {
    const file = await writeConfig(
      `telegram:\n  mybot:\n    api-key: "${FAKE_TOKEN}"\n    owner-id: 1\n    bogus: secret-ish\n`,
    );
    const report = await runDoctor(await deps({ configFile: file }));
    const warned = report.checks.find(
      (entry) => entry.name === "config" && entry.status === "warn",
    );
    expect(warned?.detail).toMatch(/telegram\.mybot: ignored unknown key "bogus"/);
    expect(JSON.stringify(report)).not.toContain("secret-ish");
  });

  it("fails an old Node", async () => {
    const report = await runDoctor(await deps({ nodeVersion: "22.3.0" }));
    expect(check(report, "node")).toMatchObject({ status: "fail" });
  });

  it("fails missing bundles, and warns when a checkout's bundles are older than its sources", async () => {
    const root = await pluginRoot(false);
    await rm(path.join(root, "dist", "ctl.mjs"));
    const missing = await runDoctor(await deps({ pluginRoot: root, build: { version: "0.1.60" } }));
    expect(check(missing, "build")).toMatchObject({
      status: "fail",
      detail: expect.stringMatching(/ctl\.mjs/),
      hint: expect.stringMatching(/pnpm build/),
    });

    await writeFile(path.join(root, "dist", "ctl.mjs"), "");
    const old = new Date(NOW - 3_600_000);
    for (const bundle of BUNDLES) {
      await utimes(path.join(root, "dist", bundle), old, old);
    }
    await mkdir(path.join(root, "src", "shared"), { recursive: true });
    await writeFile(path.join(root, "src", "shared", "x.ts"), "export {};\n");
    const stale = await runDoctor(await deps({ pluginRoot: root, build: { version: "0.1.60" } }));
    expect(check(stale, "build")).toMatchObject({ status: "warn" });
  });

  it("warns about folders open to others", async () => {
    const data = path.join(dir, "data");
    await mkdir(data, { mode: 0o755 });
    await chmod(data, 0o755);
    const report = await runDoctor(await deps({ dataDir: data }));
    expect(check(report, "data folder")).toMatchObject({
      status: "warn",
      hint: `chmod 700 ${data}`,
    });
  });

  it("checks that the telemetry folder is writable", async () => {
    const otel = path.join(dir, "otel");
    await mkdir(otel, { mode: 0o700 });
    const ok = await runDoctor(await deps({ telemetryDir: () => otel }));
    expect(check(ok, "telemetry folder")).toMatchObject({
      status: "pass",
      detail: expect.stringMatching(/writable/),
    });
  });

  it("reports the plugin's last start: missing, failed or long ago", async () => {
    const log = path.join(dir, "start.log");
    const none = await runDoctor(await deps({ startupLog: path.join(dir, "absent.log") }));
    expect(check(none, "plugin start").status).toBe("warn");

    const failed = await deps();
    await writeFile(
      log,
      [
        JSON.stringify({ at: new Date(NOW - 120_000).toISOString(), problems: ["no root"] }),
        JSON.stringify({ at: new Date(NOW - 60_000).toISOString(), refreshed: "delay", ok: true }),
        "",
      ].join("\n"),
    );
    const report = await runDoctor({ ...failed, startupLog: log });
    expect(check(report, "plugin start")).toMatchObject({
      status: "fail",
      detail: expect.stringMatching(/no root/),
    });

    await writeFile(
      log,
      `${JSON.stringify({ at: new Date(NOW - 30 * 86_400_000).toISOString(), steps: ["ready"] })}\n`,
    );
    const stale = await runDoctor({ ...failed, startupLog: log });
    expect(check(stale, "plugin start").status).toBe("warn");
  });

  it("asks running switchboards for health, build and getMe", async () => {
    const answers: SwitchboardAnswers = {
      status: {
        registered: false,
        attached: false,
        polling: true,
        version: "0.1.58",
        source: "def5678",
        lastUpdateAt: NOW - 30_000,
      },
      health: {
        status: "degraded",
        checks: [
          { name: "polling", status: "ok", detail: "receiving Telegram updates" },
          { name: "telegram-errors", status: "degraded", detail: "7 Telegram error(s)" },
        ],
      },
      bot: {
        id: 99,
        username: "my_bot",
        canJoinGroups: true,
        canReadAllGroupMessages: false,
        topicsEnabled: false,
        canManageBots: false,
      },
    };
    const report = await runDoctor(
      await deps({ ask: async (bot) => (bot.name === "mybot" ? answers : undefined) }),
    );
    expect(check(report, "switchboard", "mybot")).toMatchObject({
      status: "warn",
      detail: expect.stringMatching(/telegram-errors: 7 Telegram error/),
    });
    expect(check(report, "switchboard build", "mybot")).toMatchObject({
      status: "warn",
      detail: "runs 0.1.58 (def5678), not the installed 0.1.60 (abc1234)",
      // Older than the installed build: the next session on it replaces the switchboard.
      hint: expect.stringMatching(
        /^fixes itself the next time a session on 0\.1\.60 .*restart mybot/,
      ),
    });
    expect(check(report, "telegram", "mybot")).toMatchObject({
      status: "pass",
      detail: "getMe: @my_bot (id 99)",
    });
  });

  it("says which systemd scope each running switchboard is in, warning about a direct start", async () => {
    const status = (scope?: string): SwitchboardAnswers => ({
      status: {
        registered: false,
        attached: false,
        polling: true,
        ...(scope !== undefined && { scope }),
      },
    });
    const scoped = await runDoctor(
      await deps({ only: "mybot", ask: async () => status("teleclaude-switchboard-mybot.scope") }),
    );
    expect(check(scoped, "switchboard scope", "mybot")).toMatchObject({
      status: "pass",
      detail: "runs in teleclaude-switchboard-mybot.scope",
    });
    const direct = await runDoctor(
      await deps({ only: "mybot", ask: async () => status(), canUseScope: () => true }),
    );
    expect(check(direct, "switchboard scope", "mybot")).toMatchObject({
      status: "warn",
      detail: expect.stringMatching(
        /^started directly, not in teleclaude-switchboard-mybot\.scope/,
      ),
      hint: expect.stringMatching(/\/teleclaude restart mybot/),
    });
    const noSystemd = await runDoctor(await deps({ only: "mybot", ask: async () => status() }));
    expect(check(noSystemd, "switchboard scope", "mybot")).toMatchObject({
      status: "pass",
      detail: "n/a: no systemd user session here",
    });
    const off = await runDoctor(
      await deps({
        only: "mybot",
        configFile: await writeConfig(`${CONFIG}switchboard:\n  scope: false\n`),
        ask: async () => status(),
        canUseScope: () => true,
      }),
    );
    expect(check(off, "switchboard scope", "mybot")).toMatchObject({
      status: "pass",
      detail: "n/a: switchboard.scope is off",
    });
    const asService = await runDoctor(
      await deps({
        only: "mybot",
        ask: async () => ({
          status: { registered: false, attached: false, polling: true, service: true },
        }),
        canUseScope: () => true,
      }),
    );
    expect(check(asService, "switchboard scope", "mybot")).toMatchObject({
      status: "pass",
      detail: expect.stringMatching(/^runs as its service/),
    });
    const idle = await runDoctor(await deps({ only: "mybot" }));
    expect(idle.checks.some((entry) => entry.name === "switchboard scope")).toBe(false);
  });

  it("fails a refused token with a hint, and never prints it", async () => {
    const report = await runDoctor(
      await deps({
        only: "mybot",
        ask: async () => ({
          status: {
            registered: false,
            attached: false,
            polling: false,
            version: "0.1.60",
            source: "abc1234",
          },
          botError: `401: Unauthorized (https://api.telegram.org/bot${FAKE_TOKEN}/getMe)`,
        }),
      }),
    );
    const telegram = check(report, "telegram", "mybot");
    expect(telegram).toMatchObject({
      status: "fail",
      hint: expect.stringMatching(/api-key for mybot/),
    });
    expect(JSON.stringify(report)).not.toContain(FAKE_TOKEN);
    expect(report.checks.some((entry) => entry.bot === "test:newbot")).toBe(false);
  });

  it("shows a tenant's api root, never its key, and names the router in a refusal", async () => {
    const key = `t_acme_${"k".repeat(43)}`;
    const config = [
      "telegram:",
      "  tenant:",
      `    api-key: "${key}"`,
      "    owner-id: 42",
      "    telegram: { api-root: https://router.example.test }",
      "",
    ].join("\n");
    const report = await runDoctor(
      await deps({
        configFile: await writeConfig(config),
        only: "tenant",
        ask: async () => ({
          status: { registered: false, attached: false, polling: false },
          botError: `401: Unauthorized (https://router.example.test/bot${key}/getMe)`,
        }),
      }),
    );
    expect(check(report, "api root", "tenant")).toMatchObject({
      status: "pass",
      detail: "a tenant: Bot API calls go to its router at https://router.example.test",
    });
    expect(check(report, "telegram", "tenant")).toMatchObject({
      status: "fail",
      hint: expect.stringMatching(/the router refused the tenant's key/),
    });
    expect(JSON.stringify(report)).not.toContain(key);
  });

  it("fails an unknown bot name", async () => {
    const report = await runDoctor(await deps({ only: "ghost" }));
    expect(check(report, "bot")).toMatchObject({ status: "fail" });
  });

  it("checks a managed transcription environment once per folder", async () => {
    const config = `${CONFIG}transcribe:\n  model: small\n`;
    let asked = 0;
    const report = await runDoctor(
      await deps({
        configFile: await writeConfig(config),
        transcription: async () => {
          asked++;
          return { kind: "managed", venv: "/x/whisper", state: "missing", installing: false };
        },
      }),
    );
    expect(asked).toBe(1);
    expect(check(report, "transcription")).toMatchObject({
      status: "warn",
      hint: expect.stringMatching(/transcription install/),
    });
  });

  it("redacts token-shaped text", () => {
    expect(redact(`x ${FAKE_TOKEN} y`)).toBe("x <redacted> y");
    expect(redact(`https://api.telegram.org/bot${FAKE_TOKEN}/getMe`)).toBe(
      "https://api.telegram.org/bot<redacted>/getMe",
    );
    const key = `t_acme_${"k".repeat(43)}`;
    expect(redact(`x ${key} y`)).toBe("x <redacted> y");
    expect(redact(`http://127.0.0.1:8481/bot${key}/getMe`)).toBe(
      "http://127.0.0.1:8481/bot<redacted>/getMe",
    );
  });

  it("requires the Node major in .nvmrc", async () => {
    const nvmrc = await readFile(path.join(import.meta.dirname, "..", "..", ".nvmrc"), "utf8");
    expect(Number.parseInt(nvmrc, 10)).toBe(REQUIRED_NODE_MAJOR);
  });
});

describe("checkTargets (#225)", () => {
  const bot = { name: "a" } as Parameters<typeof checkTargets>[0];
  it("warns about session names routes give that no session goes by", () => {
    expect(checkTargets(bot, { registered: false, attached: false }).status).toBe("pass");
    const check = checkTargets(bot, {
      registered: false,
      attached: false,
      unknownTargets: ["design"],
    });
    expect(check).toMatchObject({ status: "warn", bot: "a" });
    expect(check.detail).toContain('"design"');
  });
});

describe("checkInline", () => {
  const bot = {
    name: "a",
    inline: { handlers: new Map([["find", {}]]) },
  } as unknown as Parameters<typeof checkInline>[0];
  const me = { id: 1, username: "a_bot", canJoinGroups: true, canReadAllGroupMessages: false };
  it("states inline mode off with handlers configured, never as a problem", () => {
    const check = checkInline(bot, {
      ...me,
      topicsEnabled: false,
      canManageBots: false,
      supportsInlineQueries: false,
    });
    expect(check).toMatchObject({ name: "inline", status: "pass", bot: "a" });
    expect(check.detail).toBe(
      "off; 1 handler configured; `/inline on` or the inline tool turns it on",
    );
    expect(check.hint).toBeUndefined();
  });
  it("states it on", () => {
    const check = checkInline(bot, {
      ...me,
      topicsEnabled: true,
      canManageBots: false,
      supportsInlineQueries: true,
    });
    expect(check).toMatchObject({ status: "pass", detail: "on; 1 handler configured" });
  });
});
