import { appendFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { WebhookUpdate } from "./telegram.js";
import { COMPACT_BYTES, UpdateLog, updateLogPath } from "./update-log.js";

const update = (id: number, text = `message ${id}`): WebhookUpdate => ({
  update_id: id,
  message: { message_id: id, date: 1_700_000_000, chat: { id: 42, type: "private" }, text },
});

describe("UpdateLog", () => {
  let dir: string;
  let file: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "update-log-"));
    file = updateLogPath(path.join(dir, "data"), "bot");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("starts empty, in a file only its owner reads", () => {
    const { log, undone } = UpdateLog.open(file);
    expect(undone).toEqual([]);
    expect(file).toBe(path.join(dir, "data", "bot.updates.ndjson"));
    expect(statSync(file).mode & 0o777).toBe(0o600);
    log.close();
  });

  it("replays what was taken and not done when a stop came in between", () => {
    const first = UpdateLog.open(file);
    first.log.take(update(1));
    first.log.take(update(2));
    first.log.done(1);
    expect(first.log.holds(2)).toBe(true);
    expect(first.log.undone).toBe(1);
    // A crash: never closed, update 2 never handled.
    const again = UpdateLog.open(file);
    expect(again.undone).toEqual([update(2)]);
    again.log.close();
  });

  it("doesn't replay what was handled, and empties the file once nothing is undone", () => {
    const { log } = UpdateLog.open(file);
    log.take(update(1));
    log.take(update(2));
    log.done(2);
    log.done(1);
    expect(readFileSync(file, "utf8")).toBe("");
    log.take(update(3));
    log.done(3);
    log.close();
    expect(UpdateLog.open(file).undone).toEqual([]);
  });

  it("skips a torn last line, and other unreadable ones, with a warning", () => {
    const { log } = UpdateLog.open(file);
    log.take(update(1));
    log.take(update(2));
    log.close();
    appendFileSync(file, '{"u":{"update_id":3,"message":{"te');
    const warnings: string[] = [];
    const again = UpdateLog.open(file, { warn: (text) => warnings.push(text) });
    expect(again.undone.map((u) => u.update_id)).toEqual([1, 2]);
    expect(warnings).toEqual([expect.stringMatching(/skipped 1 unreadable line/)]);
    // The warning never quotes the line.
    expect(warnings.join("")).not.toContain("update_id");
    // Rewritten without the torn line, and appending goes on after it.
    again.log.take(update(4));
    again.log.close();
    expect(UpdateLog.open(file).undone.map((u) => u.update_id)).toEqual([1, 2, 4]);
  });

  it("compacts a long file to what is undone", () => {
    const { log } = UpdateLog.open(file, { sync: false });
    log.take(update(0));
    const big = "x".repeat(64 * 1024);
    // Past the size, a done rewrites the file with only update 0 in it.
    let largest = 0;
    for (let id = 1; id <= COMPACT_BYTES / big.length + 2; id++) {
      log.take(update(id, big));
      largest = Math.max(largest, statSync(file).size);
      log.done(id);
    }
    expect(largest).toBeGreaterThan(COMPACT_BYTES);
    expect(statSync(file).size).toBeLessThan(COMPACT_BYTES);
    log.close();
    expect(UpdateLog.open(file).undone).toEqual([update(0)]);
  });

  it("narrows a file left readable by others to 0600 when it opens it", () => {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify({ u: update(9) })}\n`, { mode: 0o644 });
    const { log, undone } = UpdateLog.open(file);
    expect(undone).toEqual([update(9)]);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    log.close();
  });
});
