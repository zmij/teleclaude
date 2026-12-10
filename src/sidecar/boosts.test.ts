import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BoostConfig } from "../shared/boosts.js";
import { Logger } from "../shared/telemetry/logger.js";
import type { LogRecord } from "../shared/telemetry/otlp.js";
import { BoostService, type BoostThanksPost, boostValues } from "./boosts.js";
import { route, serviceText, type TgMessage } from "./routing.js";
import { MessageStore } from "./store.js";
import { type BoostUpdate, parseBoostUpdate } from "./telegram.js";

const GROUP = -100123;
const NOW = Date.UTC(2026, 11, 10, 12);
const SECOND = 1000;
const DAY = 24 * 60 * 60 * SECOND;
const at = (ms: number) => Math.floor(ms / SECOND);
const chat = { id: GROUP, type: "supergroup", title: "Team" };
const ann = { id: 7, is_bot: false, first_name: "Ann", last_name: "Lee", username: "ann" };
const bob = { id: 8, is_bot: false, first_name: "Bob" };

/** A raw `chat_boost` update as Telegram sends it. */
function rawAdded(
  id: string,
  user: object | undefined,
  expiresInMs = 30 * DAY,
  source = "premium",
) {
  return {
    chat,
    boost: {
      boost_id: id,
      add_date: at(NOW),
      expiration_date: at(NOW + expiresInMs),
      source: { source, ...(user !== undefined && { user }) },
    },
  };
}

function added(id: string, user: typeof ann | typeof bob | undefined, expiresInMs?: number) {
  const update = parseBoostUpdate("added", rawAdded(id, user, expiresInMs));
  if (update === undefined) {
    throw new Error("unreadable");
  }
  return update;
}

describe("parseBoostUpdate", () => {
  it("reads a chat_boost update", () => {
    expect(parseBoostUpdate("added", rawAdded("b1", ann))).toEqual({
      kind: "added",
      chat: { id: GROUP, type: "supergroup", title: "Team" },
      boostId: "b1",
      source: "premium",
      user: ann,
      addedAt: at(NOW),
      expiresAt: at(NOW + 30 * DAY),
    });
  });

  it("reads a removed_chat_boost update", () => {
    const raw = {
      chat,
      boost_id: "b1",
      remove_date: at(NOW),
      source: { source: "gift_code", user: bob },
    };
    expect(parseBoostUpdate("removed", raw)).toEqual({
      kind: "removed",
      chat: { id: GROUP, type: "supergroup", title: "Team" },
      boostId: "b1",
      source: "gift_code",
      user: bob,
      removedAt: at(NOW),
    });
  });

  it("reads an unclaimed giveaway and an unknown source", () => {
    expect(parseBoostUpdate("added", rawAdded("g", undefined, DAY, "giveaway"))?.user).toBe(
      undefined,
    );
    expect(parseBoostUpdate("added", rawAdded("x", ann, DAY, "lottery"))?.source).toBe("unknown");
  });

  it("refuses what it cannot read", () => {
    expect(parseBoostUpdate("added", null)).toBeUndefined();
    expect(parseBoostUpdate("added", { chat })).toBeUndefined();
    expect(parseBoostUpdate("added", { chat: {}, boost: { boost_id: "b" } })).toBeUndefined();
    expect(
      parseBoostUpdate("added", { chat, boost: { boost_id: "b", add_date: 1 } }),
    ).toBeUndefined();
    expect(parseBoostUpdate("removed", { chat, boost_id: "b" })).toBeUndefined();
  });
});

describe("the boost service message", () => {
  const message: TgMessage = {
    message_id: 5,
    date: at(NOW),
    chat: { id: GROUP, type: "supergroup", title: "Team" },
    from: ann,
    boost_added: { boost_count: 3 },
  };
  const access = { ownerId: 1, dmUsers: new Set<number>(), groupUsers: new Set<number>() };

  it("is ignored as a boost, not as an unrecognised message", () => {
    expect(route(message, { id: 900, username: "Test_Bot" }, access)).toEqual({
      action: "ignore",
      reason: "boost",
    });
  });

  it("has a service text for history", () => {
    expect(serviceText(message)).toBe("[boosted the group ×3]");
    expect(serviceText({ ...message, boost_added: { boost_count: 1 } })).toBe(
      "[boosted the group]",
    );
    expect(serviceText({ ...message, boost_added: undefined })).toBeUndefined();
  });
});

describe("boost store and service", () => {
  let dir: string;
  let file: string;
  let store: MessageStore;
  let records: LogRecord[];
  let posts: BoostThanksPost[];
  let notices: string[];
  let config: BoostConfig | undefined;
  let now: number;
  let service: BoostService;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-boosts-"));
    file = path.join(dir, "bot.sqlite");
    store = MessageStore.open(file);
    records = [];
    posts = [];
    notices = [];
    config = undefined;
    now = NOW;
    service = new BoostService({
      config: () => config,
      store: store.boosts,
      events: new Logger({ level: "info", sinks: [(record) => records.push(record)] }),
      post: async (post) => {
        posts.push(post);
      },
      tellOwner: async (text) => {
        notices.push(text);
      },
      now: () => now,
    });
  });

  afterEach(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("records boosts and removals, and logs them", async () => {
    await service.onBoost(added("b1", ann));
    await service.onBoost(added("b2", ann));
    await service.onBoost(added("b3", bob));
    expect(store.boosts.active(GROUP, now)).toHaveLength(3);
    await service.onBoost({
      kind: "removed",
      chat,
      boostId: "b3",
      source: "premium",
      user: bob,
      removedAt: at(NOW),
    });
    expect(store.boosts.active(GROUP, now).map((b) => b.boostId)).toEqual(["b1", "b2"]);
    expect(records.map((r) => [r.event, r.attributes.boosts_active])).toEqual([
      ["chat.boost.added", 1],
      ["chat.boost.added", 2],
      ["chat.boost.added", 3],
      ["chat.boost.removed", 2],
    ]);
    expect(records[0]?.attributes).toMatchObject({
      chat_id: GROUP,
      boost_source: "premium",
      user_id: 7,
      username: "ann",
    });
    // Display names only with include-names.
    expect(records[0]?.attributes.user_name).toBeUndefined();
    // Nothing configured: recorded and logged, nobody thanked or told.
    expect(posts).toEqual([]);
    expect(notices).toEqual([]);
  });

  it("counts a boost as active only until it expires, even without an update", async () => {
    await service.onBoost(added("short", ann, DAY));
    await service.onBoost(added("long", bob, 30 * DAY));
    expect(service.describe(GROUP)).toBe("2 active (@ann, user 8)");
    now = NOW + 2 * DAY;
    expect(store.boosts.active(GROUP, now).map((b) => b.boostId)).toEqual(["long"]);
    expect(service.describe(GROUP)).toBe("1 active (user 8)");
    now = NOW + 31 * DAY;
    expect(service.describe(GROUP)).toBeUndefined();
  });

  it("describes boosters, most boosts first", async () => {
    expect(service.describe(GROUP)).toBeUndefined();
    await service.onBoost(added("b1", bob));
    await service.onBoost(added("b2", ann));
    await service.onBoost(added("b3", ann));
    await service.onBoost(added("g1", undefined));
    expect(service.describe(GROUP)).toBe("4 active (@ann ×2, user 8, unclaimed giveaway)");
  });

  it("renews a boost seen again, and keeps a removal seen before its addition", async () => {
    await service.onBoost({
      kind: "removed",
      chat,
      boostId: "b1",
      source: "premium",
      user: ann,
      removedAt: at(NOW),
    });
    expect(store.boosts.active(GROUP, now)).toEqual([]);
    await service.onBoost(added("b1", ann));
    expect(store.boosts.active(GROUP, now)).toHaveLength(1);
  });

  it("thanks the booster, ephemerally by default, with the placeholders filled", async () => {
    config = {
      groups: new Map([
        [
          GROUP,
          {
            thanks: {
              route: "deterministic",
              text: "Thanks {first_name} ({username}, {name})! {group}: {count} boosts.",
              visibility: "ephemeral",
            },
            notifyOwner: false,
          },
        ],
      ]),
    };
    await service.onBoost(added("b1", bob));
    await service.onBoost(added("b2", ann));
    expect(posts.map((p) => [p.chatId, p.threadId, p.ephemeralTo, p.text.text])).toEqual([
      [GROUP, undefined, 8, "Thanks Bob (Bob, Bob)! Team: 1 boosts."],
      [GROUP, undefined, 7, "Thanks Ann (@ann, Ann Lee)! Team: 2 boosts."],
    ]);
    // Not on removal, not in other groups.
    await service.onBoost({
      kind: "removed",
      chat,
      boostId: "b1",
      source: "premium",
      user: bob,
      removedAt: at(NOW),
    });
    const elsewhere: BoostUpdate = { ...added("o1", ann), chat: { ...chat, id: -1009 } };
    await service.onBoost(elsewhere);
    expect(posts).toHaveLength(2);
  });

  it("posts public thanks in a topic, formatted, without letting a name add markup", async () => {
    config = {
      default: {
        thanks: {
          route: "deterministic",
          text: "**Thanks**, {first_name}!",
          format: "markdown",
          visibility: "public",
          topic: 12,
        },
        notifyOwner: false,
      },
      groups: new Map(),
    };
    await service.onBoost(added("b1", { ...bob, first_name: "**Eve**" }));
    expect(posts).toHaveLength(1);
    const post = posts[0];
    expect(post?.ephemeralTo).toBeUndefined();
    expect(post?.threadId).toBe(12);
    expect(post?.text.text).toBe("Thanks, **Eve**!");
    expect(post?.text.entities).toEqual([{ type: "bold", offset: 0, length: 6 }]);
  });

  it("thanks nobody for an unclaimed giveaway or a bot", async () => {
    config = {
      default: {
        thanks: { route: "deterministic", text: "Thanks {name}", visibility: "ephemeral" },
        notifyOwner: false,
      },
      groups: new Map(),
    };
    await service.onBoost(added("g1", undefined));
    await service.onBoost(added("b1", { ...bob, is_bot: true }));
    expect(posts).toEqual([]);
  });

  it("logs a thanks that fails and goes on", async () => {
    config = {
      default: {
        thanks: { route: "deterministic", text: "Thanks {name}", visibility: "ephemeral" },
        notifyOwner: false,
      },
      groups: new Map(),
    };
    const failing = new BoostService({
      config: () => config,
      store: store.boosts,
      events: new Logger({ level: "info", sinks: [(record) => records.push(record)] }),
      post: async () => {
        throw new Error("Bad Request: not enough rights");
      },
      tellOwner: async () => {},
      now: () => now,
    });
    await failing.onBoost(added("b1", ann));
    expect(records.map((r) => r.event)).toContain("chat.boost.thanks_failed");
    expect(store.boosts.active(GROUP, now)).toHaveLength(1);
  });

  it("tells the owner of boosts and removals where asked", async () => {
    config = { default: { notifyOwner: true }, groups: new Map() };
    await service.onBoost(added("b1", ann));
    await service.onBoost({
      kind: "removed",
      chat,
      boostId: "b1",
      source: "gift_code",
      user: ann,
      removedAt: at(NOW),
    });
    expect(notices).toEqual([
      '🚀 @ann boosted "Team" (premium). Active boosts: 1.',
      `@ann's boost of "Team" was removed (gift code). Active boosts: 0.`,
    ]);
    expect(posts).toEqual([]);
  });

  it("logs the service message", () => {
    service.onServiceMessage({
      message_id: 5,
      date: at(NOW),
      chat: { id: GROUP, type: "supergroup", title: "Team" },
      from: ann,
      boost_added: { boost_count: 2 },
    });
    expect(records.map((r) => [r.event, r.attributes.boost_count])).toEqual([
      ["chat.boost.message", 2],
    ]);
  });

  it("stores the service message with its service text", () => {
    store.record(
      {
        message_id: 5,
        date: at(NOW),
        chat: { id: GROUP, type: "supergroup", title: "Team" },
        from: ann,
        boost_added: { boost_count: 2 },
      },
      { action: "ignore", reason: "boost" },
    );
    const page = store.history({ chatId: GROUP, range: { kind: "last", count: 5 }, limit: 5 });
    expect(page.messages.map((m) => m.text)).toEqual(["[boosted the group ×2]"]);
  });

  it("upgrades a schema 26 store with the boosts table", async () => {
    store.close();
    const db = new DatabaseSync(file);
    db.exec("DROP TABLE boosts; PRAGMA user_version = 26;");
    db.close();
    store = MessageStore.open(file);
    store.boosts.added({
      chatId: GROUP,
      boostId: "b1",
      userId: 7,
      source: "premium",
      addedAt: NOW,
      expiresAt: NOW + DAY,
    });
    expect(store.boosts.active(GROUP, NOW)).toHaveLength(1);
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 27 });
    check.close();
  });
});

describe("boostValues", () => {
  it("falls back to what the booster has", () => {
    expect(boostValues({ id: 9 }, undefined, 1)).toEqual({
      name: "user 9",
      first_name: "user 9",
      username: "user 9",
      group: "the group",
      count: "1",
    });
    expect(boostValues({ id: 9, username: "zed" }, "G", 4)).toEqual({
      name: "@zed",
      first_name: "@zed",
      username: "@zed",
      group: "G",
      count: "4",
    });
  });
});
