import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { formatImageUsage } from "../shared/image-usage.js";
import { AppFiles } from "./app-files.js";
import { labelImageUsers } from "./image-usage-store.js";
import { MessageStore } from "./store.js";

const PNG_1X2 = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000208060000009977fa1f",
  "hex",
);
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 20, 12);

describe("the image usage roll-up and the apps' result files", () => {
  let dir: string;
  let file: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-model-results-"));
    file = path.join(dir, "bot.sqlite");
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("counts image calls per person, caller and model, with what the provider spent", () => {
    const store = MessageStore.open(file);
    const usage = store.imageUsage;
    const base = {
      provider: "codex",
      model: "gpt-image-2",
      caller: { kind: "session" as const, name: "artist" },
      trigger: { kind: "user" as const, user: 5, chatId: 5 },
    };
    usage.add(
      { ...base, outcome: "done", edit: false, images: 2, spent: { input_tokens: 10 } },
      NOW,
    );
    usage.add(
      { ...base, outcome: "done", edit: true, images: 1, spent: { input_tokens: 5, bad: -1 } },
      NOW,
    );
    usage.add({ ...base, outcome: "denied", edit: false, images: 0 }, NOW);
    usage.add(
      {
        ...base,
        caller: { kind: "app", name: "sketch" },
        trigger: { kind: "app", id: "sketch", user: 7 },
        outcome: "refused",
        edit: false,
        images: 0,
      },
      NOW,
    );
    usage.add({ ...base, outcome: "failed", edit: false, images: 3 }, NOW - 10 * DAY);
    const byUser = usage.report("7d", "user", NOW);
    expect(
      byUser.rows.map((row) => [
        row.key,
        row.calls,
        row.images,
        row.edits,
        row.denials,
        row.refusals,
      ]),
    ).toEqual([
      ["5", 3, 3, 1, 1, 0],
      ["7", 1, 0, 0, 0, 1],
    ]);
    expect(byUser.total).toMatchObject({ calls: 4, images: 3, spent: { input_tokens: 15 } });
    expect(usage.report("30d", "session", NOW).rows.map((row) => [row.key, row.failures])).toEqual([
      ["session artist", 1],
      ["app sketch", 0],
    ]);
    const named = labelImageUsers(byUser, (id) => (id === 5 ? "Ann" : undefined));
    expect(named.rows[0]?.label).toBe("Ann");
    expect(formatImageUsage(named)).toContain("Ann");
    expect(usage.pruneBefore(NOW - 7 * DAY)).toBe(1);
    store.close();
  });

  it("keeps an app's result files until their keep runs out, or the app goes", async () => {
    const store = MessageStore.open(file);
    let now = NOW;
    const files = new AppFiles(store.appFiles, path.join(dir, "apps-files"), () => now);
    const kept = await files.write("sketch", [{ bytes: PNG_1X2, mime: "image/png" }], 7 * DAY);
    const forever = await files.write("sketch", [{ bytes: PNG_1X2, mime: "image/png" }], undefined);
    const other = await files.write("gone", [{ bytes: PNG_1X2, mime: "image/png" }], undefined);
    expect(kept.files).toEqual([{ name: "1.png", mime: "image/png", width: 1, height: 2 }]);
    expect(kept.expiresAt).toBe(NOW + 7 * DAY);
    expect(forever.expiresAt).toBeUndefined();
    const served = files.file("sketch", kept.id, "1.png");
    expect(served?.mime).toBe("image/png");
    expect(await readFile(served?.path ?? "")).toEqual(PNG_1X2);
    expect(((await stat(served?.path ?? "")).mode & 0o777).toString(8)).toBe("600");
    expect(files.file("sketch", kept.id, "../1.png")).toBeUndefined();
    expect(files.file("other", kept.id, "1.png")).toBeUndefined();
    expect((await files.read("sketch", kept.id, 0))?.bytes).toEqual(PNG_1X2);
    now += 7 * DAY;
    // Run out: no longer served, and the sweep deletes it, with the apps no longer known.
    expect(files.get("sketch", kept.id)).toBeUndefined();
    expect(await files.sweep((app) => app === "sketch")).toBe(1);
    expect(store.appFiles.get("sketch", kept.id)).toBeUndefined();
    await expect(stat(served?.path ?? "")).rejects.toThrow();
    expect(files.get("sketch", forever.id)).toBeDefined();
    expect(files.get("gone", other.id)).toBeUndefined();
    expect(await files.delete("sketch", forever.id)).toBe(true);
    expect(await files.delete("sketch", forever.id)).toBe(false);
    store.close();
  });

  it("upgrades a schema 70 store with the image roll-up and the app files", () => {
    MessageStore.open(file).close();
    const db = new DatabaseSync(file);
    db.exec(`DROP TABLE image_usage_daily;
      DROP TABLE app_files;
      PRAGMA user_version = 70`);
    db.close();
    const store = MessageStore.open(file);
    store.imageUsage.add(
      {
        provider: "codex",
        model: "gpt-image-2",
        caller: { kind: "session", name: "a" },
        trigger: { kind: "unknown" },
        outcome: "done",
        edit: false,
        images: 1,
      },
      NOW,
    );
    expect(store.imageUsage.report("today", "model", NOW).total.images).toBe(1);
    expect(store.appFiles.apps()).toEqual([]);
    store.close();
    const check = new DatabaseSync(file);
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 71 });
    check.close();
  });
});
