import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  defaultTelemetryDir,
  logFilePath,
  logFiles,
  otlpFileSink,
  RotatingFile,
  resourceAttributes,
} from "./files.js";
import { Logger, textSink } from "./logger.js";
import { decodeLogLine, encodeLogLine, type LogRecord } from "./otlp.js";
import { MAX_PAGE_BYTES, queryLogs } from "./query.js";

const TOKEN = "123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

describe("OTLP/JSON encoding", () => {
  it("writes one export request per line, per the OTLP JSON mapping", () => {
    const record: LogRecord = {
      time: 1_796_000_000_123,
      level: "warn",
      body: "polling stopped",
      event: "polling.stopped",
      attributes: { component: "app", chat_id: -1001234, ratio: 0.5, ok: true, tags: ["a", "b"] },
    };
    const line = encodeLogLine(
      record,
      { "service.name": "teleclaude-switchboard" },
      { name: "teleclaude.switchboard" },
    );
    expect(line).not.toContain("\n");
    const parsed = JSON.parse(line);
    const logRecord = parsed.resourceLogs[0].scopeLogs[0].logRecords[0];
    expect(parsed.resourceLogs[0].resource.attributes).toEqual([
      { key: "service.name", value: { stringValue: "teleclaude-switchboard" } },
    ]);
    expect(parsed.resourceLogs[0].scopeLogs[0].scope).toEqual({ name: "teleclaude.switchboard" });
    // fixed64 timestamps as decimal strings; enums as integers; lowerCamelCase keys.
    expect(logRecord.timeUnixNano).toBe("1796000000123000000");
    expect(logRecord.severityNumber).toBe(13);
    expect(logRecord.severityText).toBe("WARN");
    expect(logRecord.eventName).toBe("polling.stopped");
    expect(logRecord.body).toEqual({ stringValue: "polling stopped" });
    expect(logRecord.attributes).toEqual([
      { key: "component", value: { stringValue: "app" } },
      { key: "chat_id", value: { intValue: "-1001234" } },
      { key: "ratio", value: { doubleValue: 0.5 } },
      { key: "ok", value: { boolValue: true } },
      {
        key: "tags",
        value: { arrayValue: { values: [{ stringValue: "a" }, { stringValue: "b" }] } },
      },
    ]);
    expect(decodeLogLine(line)).toEqual(record);
  });
});

describe("Logger", () => {
  const capture = (options: Partial<ConstructorParameters<typeof Logger>[0]> = {}) => {
    const records: LogRecord[] = [];
    const logger = new Logger({
      level: "info",
      sinks: [(r) => records.push(r)],
      now: () => 1000,
      ...options,
    });
    return { records, logger };
  };

  it("filters by level: debug adds events, it doesn't change what they carry", () => {
    const { records, logger } = capture();
    logger.debug("message.ignored", "ignored", { chat_id: 1 });
    logger.info("store.pruned", "pruned", { count: 2 });
    expect(records.map((r) => r.event)).toEqual(["store.pruned"]);
    const debug = capture({ level: "debug" });
    debug.logger.debug("message.ignored", "ignored", { chat_id: 1 });
    expect(debug.records[0]?.attributes).toEqual({ chat_id: 1 });
  });

  it("adds the component and fixed attributes of a child", () => {
    const { records, logger } = capture();
    logger.child("telegram", { bot_id: 5 }).warn("api.error", "refused", { code: 429 });
    expect(records[0]?.attributes).toEqual({ component: "telegram", bot_id: 5, code: 429 });
  });

  it("removes the token wherever it appears", () => {
    const { records, logger } = capture({ secrets: ["s3cr3t-exact-value"] });
    logger.error("api.error", `request to https://api.telegram.org/bot${TOKEN}/getMe failed`, {
      detail: `token ${TOKEN} and s3cr3t-exact-value`,
      list: [TOKEN],
    });
    logger.line("leaked s3cr3t-exact-value in free text");
    const text = JSON.stringify(records);
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain("s3cr3t-exact-value");
    expect(records[0]?.body).toBe("request to https://api.telegram.org/bot[token]/getMe failed");
    expect(records[0]?.attributes.list).toEqual(["[token]"]);
  });

  it("keeps usernames and group names, and a person's name only with include-names", () => {
    const off = capture();
    off.logger.info("message.refused", "refused", {
      username: "zmij_r",
      chat_title: "super-test-my-bot?",
      user_name: off.logger.personName("Sergei Fedorov"),
    });
    expect(off.records[0]?.attributes).toEqual({
      username: "zmij_r",
      chat_title: "super-test-my-bot?",
    });
    const on = capture({ includeNames: true });
    on.logger.info("message.refused", "refused", {
      user_name: on.logger.personName("Sergei Fedorov"),
    });
    expect(on.records[0]?.attributes).toEqual({ user_name: "Sergei Fedorov" });
  });

  it("writes only warnings and errors to the text sink by default", () => {
    const lines: string[] = [];
    const logger = new Logger({
      level: "debug",
      sinks: [textSink((l) => lines.push(l), "switchboard[x:1]")],
      now: () => 0,
    });
    logger.info("a", "fine");
    logger.warn("polling.stopped", "polling stopped");
    expect(lines).toEqual([
      "1970-01-01T00:00:00.000Z switchboard[x:1] warn polling.stopped: polling stopped\n",
    ]);
  });
});

describe("telemetry files", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "teleclaude-otel-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("uses the state folder, or ~/Library/Logs on macOS", () => {
    expect(defaultTelemetryDir({ XDG_STATE_HOME: "/state" }, "linux", "/home/u")).toBe(
      "/state/teleclaude/otel",
    );
    expect(defaultTelemetryDir({}, "linux", "/home/u")).toBe(
      "/home/u/.local/state/teleclaude/otel",
    );
    expect(defaultTelemetryDir({ XDG_STATE_HOME: "/state" }, "darwin", "/Users/u")).toBe(
      "/Users/u/Library/Logs/teleclaude/otel",
    );
  });

  it("keeps files private and rotates them by size", () => {
    const file = logFilePath(path.join(dir, "otel"), "bot");
    const rotating = new RotatingFile({ file, maxBytes: 100, keep: 2 });
    for (let i = 0; i < 10; i++) {
      rotating.append(`line ${i} ${"x".repeat(30)}`);
    }
    expect(statSync(path.join(dir, "otel")).mode & 0o777).toBe(0o700);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const kept = logFiles(file, 2).filter((f) => {
      try {
        statSync(f);
        return true;
      } catch {
        return false;
      }
    });
    expect(kept).toEqual([`${file}.2`, `${file}.1`, file]);
    expect(readFileSync(file, "utf8")).toContain("line 9");
    expect(readFileSync(`${file}.2`, "utf8")).not.toContain("line 0 ");
  });

  it("adds OTEL_SERVICE_NAME and OTEL_RESOURCE_ATTRIBUTES", () => {
    expect(
      resourceAttributes(
        { "service.name": "teleclaude-switchboard", bot: "b" },
        {
          OTEL_SERVICE_NAME: "tc",
          OTEL_RESOURCE_ATTRIBUTES: "deployment.environment=home,team=a%20b",
        },
      ),
    ).toEqual({ "service.name": "tc", bot: "b", "deployment.environment": "home", team: "a b" });
  });
});

describe("queryLogs", () => {
  let dir: string;
  let file: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-logs-"));
    file = logFilePath(dir, "bot");
    const rotating = new RotatingFile({ file, maxBytes: 4000, keep: 3 });
    const logger = new Logger({
      level: "debug",
      sinks: [otlpFileSink(rotating, { "service.name": "t" }, { name: "t" })],
      now: (() => {
        let t = Date.parse("2026-12-09T10:00:00Z");
        return () => (t += 60_000);
      })(),
    });
    for (let i = 1; i <= 30; i++) {
      const level = i % 10 === 0 ? "warn" : "info";
      logger
        .child(i % 2 === 0 ? "telegram" : "app")
        [level](i % 10 === 0 ? "polling.stopped" : "message.delivered", `event number ${i}`, {
          chat_id: i % 3 === 0 ? -100 : 41,
        });
    }
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  const files = () => logFiles(file, 3);

  it("reads across rotated files, newest first by default, with paging", async () => {
    const page = await queryLogs(files(), { limit: 5 }, { bot: "bot" });
    expect(page.kind).toBe("records");
    if (page.kind !== "records") return;
    expect(page.total).toBe(30);
    expect(page.records.map((r) => r.body)).toEqual([
      "event number 30",
      "event number 29",
      "event number 28",
      "event number 27",
      "event number 26",
    ]);
    const next = await queryLogs(
      files(),
      { limit: 5, cursor: page.nextCursor ?? "" },
      { bot: "bot" },
    );
    if (next.kind !== "records") return;
    expect(next.records[0]?.body).toBe("event number 25");
    const oldest = await queryLogs(files(), { limit: 2, order: "oldest" }, { bot: "bot" });
    if (oldest.kind !== "records") return;
    expect(oldest.records.map((r) => r.body)).toEqual(["event number 1", "event number 2"]);
  });

  it("filters by level, event, component, ids, text and time, and selects fields", async () => {
    const warn = await queryLogs(
      files(),
      { level: "warn", fields: ["event", "chat_id"] },
      { bot: "bot" },
    );
    if (warn.kind !== "records") return;
    expect(warn.records).toEqual([
      { event: "polling.stopped", chat_id: -100 },
      { event: "polling.stopped", chat_id: 41 },
      { event: "polling.stopped", chat_id: 41 },
    ]);
    const filtered = await queryLogs(
      files(),
      { events: ["message."], components: ["app"], ids: { chatId: -100 }, text: "NUMBER 2" },
      { bot: "bot" },
    );
    if (filtered.kind !== "records") return;
    expect(filtered.records.map((r) => r.body)).toEqual(["event number 27", "event number 21"]);
    const windowed = await queryLogs(
      files(),
      {
        since: Date.parse("2026-12-09T10:05:00Z"),
        until: Date.parse("2026-12-09T10:07:00Z"),
        order: "oldest",
      },
      { bot: "bot" },
    );
    if (windowed.kind !== "records") return;
    expect(windowed.records.map((r) => r.body)).toEqual([
      "event number 5",
      "event number 6",
      "event number 7",
    ]);
  });

  it("caps pages at 50 records and 8 KB", async () => {
    const big = await queryLogs(
      files(),
      { limit: 500, fields: ["body", "attributes", "time", "event"] },
      { bot: "bot" },
    );
    if (big.kind !== "records") return;
    expect(big.records.length).toBeLessThanOrEqual(50);
    expect(Buffer.byteLength(JSON.stringify(big.records))).toBeLessThanOrEqual(
      MAX_PAGE_BYTES + 200,
    );
  });

  it("summarises, and writes the selection to a file the session owns", async () => {
    const summary = await queryLogs(files(), { mode: "summary" }, { bot: "bot" });
    expect(summary).toMatchObject({
      kind: "summary",
      total: 30,
      byLevel: { info: 27, warn: 3 },
      byComponent: { app: 15, telegram: 15 },
      byEvent: { "message.delivered": 27, "polling.stopped": 3 },
    });
    const out = await mkdtemp(path.join(tmpdir(), "teleclaude-out-"));
    const written = await queryLogs(
      files(),
      { mode: "file", toDir: out, level: "warn" },
      { bot: "bot", now: () => 0 },
    );
    expect(written).toMatchObject({ kind: "file", total: 3 });
    if (written.kind !== "file") return;
    expect(path.dirname(written.path)).toBe(out);
    expect((await readFile(written.path, "utf8")).trim().split("\n")).toHaveLength(3);
    await expect(
      queryLogs(files(), { mode: "file", toDir: path.join(out, "missing") }, { bot: "bot" }),
    ).rejects.toThrow(/does not exist/);
    rmSync(out, { recursive: true, force: true });
  });

  it("refuses a cursor it did not make", async () => {
    await expect(queryLogs(files(), { cursor: "nonsense!" }, { bot: "bot" })).rejects.toThrow(
      /cursor/,
    );
    writeFileSync(file, "not json\n", { flag: "a" });
    const page = await queryLogs(files(), { limit: 1 }, { bot: "bot" });
    if (page.kind !== "records") return;
    expect(page.total).toBe(30);
  });
});
