import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WelcomeSourceKey } from "../shared/join-source.js";
import type {
  WelcomeAnswer,
  WelcomeConfig,
  WelcomeRequestEvent,
  WelcomeRules,
} from "../shared/welcome.js";
import type { BotMembership } from "./admin-store.js";
import type { MembershipUpdate } from "./telegram.js";
import { isJoin, WELCOME_RIGHT, type WelcomePost, WelcomeService } from "./welcome.js";

const OWNER = 1;
const ALLOWED = 2;
const STRANGER = 3;
const CHAT = -100;

function answer(partial: Partial<WelcomeAnswer>): WelcomeAnswer {
  return { route: "deterministic", photos: [], photoMode: "alternate", ...partial };
}

function rules(levels: Record<string, WelcomeAnswer>, extra: Partial<WelcomeRules> = {}) {
  return {
    levels: new Map(Object.entries(levels)) as WelcomeRules["levels"],
    visibility: "public" as const,
    maxPerMinute: 5,
    ...extra,
  };
}

type MemberChange = Exclude<MembershipUpdate, { kind: "join-request" }>;

function join(
  userId: number,
  user: { is_bot?: boolean; first_name?: string; last_name?: string; username?: string } = {},
  date = 1_000,
): MemberChange {
  const who = { first_name: "Eve", username: "eve", ...user, id: userId };
  return {
    kind: "member",
    chat: { id: CHAT, type: "supergroup", title: "Teleclaude Git" },
    from: who,
    old: { status: "left", user: who },
    new: { status: "member", user: who },
    date,
  };
}

describe("isJoin", () => {
  const user = { id: 1 };
  it("is a move from outside the group to inside it", () => {
    expect(isJoin({ status: "left", user }, { status: "member", user })).toBe(true);
    expect(isJoin({ status: "kicked", user }, { status: "member", user })).toBe(true);
    expect(isJoin({ status: "left", user }, { status: "restricted", user, is_member: true })).toBe(
      true,
    );
    expect(isJoin({ status: "member", user }, { status: "administrator", user })).toBe(false);
    expect(isJoin({ status: "member", user }, { status: "left", user })).toBe(false);
    expect(isJoin({ status: "left", user }, { status: "restricted", user, is_member: false })).toBe(
      false,
    );
  });
});

describe("WelcomeService", () => {
  let config: WelcomeConfig;
  let membership: BotMembership | undefined;
  let posts: WelcomePost[];
  let helpers: WelcomeRequestEvent[];
  let attached: boolean;
  let welcomed: Map<string, number>;
  let deletes: { chatId: number; messageId: number; deleteAt: number }[];
  let deleted: number[];
  let logs: string[];
  let memberBefore: boolean;
  let nextId: number;
  let service: WelcomeService;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    config = { groups: new Map() };
    membership = {
      chatId: CHAT,
      chatType: "supergroup",
      status: "administrator",
      rights: ["can_delete_messages", WELCOME_RIGHT],
      updatedAt: 0,
    };
    posts = [];
    helpers = [];
    attached = true;
    welcomed = new Map();
    deletes = [];
    deleted = [];
    logs = [];
    memberBefore = false;
    nextId = 50;
    service = new WelcomeService({
      config: () => config,
      ownerId: OWNER,
      access: () => ({
        ownerId: OWNER,
        dmUsers: new Set(),
        groupUsers: new Set([ALLOWED]),
        peerBots: new Set(),
      }),
      membership: () => membership,
      store: {
        welcomedBefore: (chatId, userId) => welcomed.get(`${chatId}:${userId}`) ?? 0,
        noteWelcomed: (chatId, userId) => {
          const key = `${chatId}:${userId}`;
          welcomed.set(key, (welcomed.get(key) ?? 0) + 1);
        },
        scheduleDelete: (chatId, messageId, deleteAt) => {
          deletes.push({ chatId, messageId, deleteAt });
        },
        dueDeletes: (now) => deletes.filter((d) => d.deleteAt <= now),
        nextDelete: () =>
          deletes.length === 0 ? undefined : Math.min(...deletes.map((d) => d.deleteAt)),
        dropDelete: (chatId, messageId) => {
          deletes = deletes.filter((d) => !(d.chatId === chatId && d.messageId === messageId));
        },
      },
      wasMemberBefore: () => memberBefore,
      post: async (post) => {
        posts.push(post);
        return [nextId++];
      },
      deleteMessage: async (_chatId, messageId) => {
        deleted.push(messageId);
      },
      toHelpers: (event) => {
        if (!attached) {
          return false;
        }
        helpers.push(event);
        return true;
      },
      log: (line) => logs.push(line),
      helperTimeoutMs: 60_000,
    });
    service.start();
  });

  afterEach(() => {
    service.stop();
    vi.useRealTimers();
  });

  it("welcomes from settings, filling the joiner's details", async () => {
    config = {
      groups: new Map([
        [CHAT, rules({ stranger: answer({ text: "Hi {first_name} in {group}" }) })],
      ]),
    };
    await service.onMembership(join(STRANGER));
    expect(posts).toEqual([
      {
        chatId: CHAT,
        text: { text: "Hi Eve in Teleclaude Git", entities: [] },
        photos: [],
        by: "switchboard",
      },
    ]);
    expect(welcomed.get(`${CHAT}:${STRANGER}`)).toBe(1);
  });

  it("does nothing without Telegram's welcome right, and says so once", async () => {
    config = { groups: new Map([[CHAT, rules({ stranger: answer({ text: "Hi" }) })]]) };
    membership = { ...(membership as BotMembership), rights: ["can_delete_messages"] };
    await service.onMembership(join(STRANGER));
    await service.onMembership(join(STRANGER + 10));
    expect(posts).toEqual([]);
    expect(logs.filter((l) => l.includes(WELCOME_RIGHT))).toHaveLength(1);
    expect(service.describe(CHAT)).toMatch(/configured \(stranger\) but off/);
    membership = undefined;
    await service.onMembership(join(STRANGER + 20));
    expect(posts).toEqual([]);
  });

  it("says when welcomes are active, and nothing when none are set", () => {
    expect(service.describe(CHAT)).toBeUndefined();
    config = { groups: new Map([[CHAT, rules({ owner: answer({ text: "Hi" }) })]]) };
    expect(service.describe(CHAT)).toBe("active (owner)");
  });

  it("picks the answer by the joiner's standing, and never welcomes bots", async () => {
    config = {
      default: rules({ owner: answer({ text: "Boss" }), allowed: answer({ text: "Friend" }) }),
      groups: new Map(),
    };
    await service.onMembership(join(OWNER));
    await service.onMembership(join(ALLOWED));
    await service.onMembership(join(STRANGER));
    await service.onMembership(join(99, { is_bot: true }));
    expect(posts.map((p) => p.text?.text)).toEqual(["Boss", "Friend"]);
  });

  describe("by how they joined", () => {
    const ann = { id: 7, first_name: "Ann <b>", username: "ann" };
    function added(userId: number, by: { id: number; first_name?: string; username?: string }) {
      return { ...join(userId), from: by };
    }
    function viaLink(userId: number, link: NonNullable<MemberChange["link"]>, extra = {}) {
      return { ...join(userId), link, ...extra };
    }

    it("switches a source off, overrides another, and leaves the rest to the level", async () => {
      config = {
        groups: new Map([
          [
            CHAT,
            rules({
              stranger: answer({
                text: "Hi {name}",
                sources: new Map<WelcomeSourceKey, WelcomeAnswer | "off">([
                  ["direct", "off"],
                  ["added", answer({ text: "{added_by} brought {name}" })],
                ]),
              }),
            }),
          ],
        ]),
      };
      await service.onMembership(join(STRANGER));
      await service.onMembership(added(STRANGER + 1, ann));
      await service.onMembership(viaLink(STRANGER + 2, { name: "Friends" }));
      expect(posts.map((p) => p.text?.text)).toEqual(["Ann <b> brought Eve", "Hi Eve"]);
    });

    it("welcomes the owner's guests with their own answer", async () => {
      config = {
        groups: new Map([
          [
            CHAT,
            rules({
              stranger: answer({
                text: "Hi {name}",
                sources: new Map<WelcomeSourceKey, WelcomeAnswer | "off">([
                  ["link", answer({ text: "Joined via {link_name}" })],
                  ["owner-invited", answer({ text: "A guest of the owner: {name}" })],
                ]),
              }),
            }),
          ],
        ]),
      };
      await service.onMembership(added(STRANGER, { id: OWNER, first_name: "Boss" }));
      await service.onMembership(
        viaLink(STRANGER + 1, { link: "https://t.me/+abc…", creator: { id: OWNER } }),
      );
      await service.onMembership(
        viaLink(STRANGER + 2, { name: "*Friends*", creator: { id: 42, username: "mod" } }),
      );
      expect(posts.map((p) => p.text?.text)).toEqual([
        "A guest of the owner: Eve",
        "A guest of the owner: Eve",
        "Joined via *Friends*",
      ]);
    });

    it("fills the new placeholders as plain text, even in markdown", async () => {
      config = {
        groups: new Map([
          [
            CHAT,
            rules({
              stranger: answer({ text: "**Hi** {added_by}{link_name}", format: "markdown" }),
            }),
          ],
        ]),
      };
      await service.onMembership(
        added(STRANGER, { id: 9, first_name: "**x** [y](https://e.com)" }),
      );
      await service.onMembership(viaLink(STRANGER + 1, { name: "_n_" }));
      expect(posts.map((p) => p.text)).toEqual([
        {
          text: "Hi **x** [y](https://e.com)",
          entities: [{ type: "bold", offset: 0, length: 2 }],
        },
        { text: "Hi _n_", entities: [{ type: "bold", offset: 0, length: 2 }] },
      ]);
    });

    it("gives helpers the source and the owner-invited flag", async () => {
      config = {
        groups: new Map([
          [CHAT, rules({ stranger: answer({ route: "triage", triage: { instructions: "x" } }) })],
        ]),
      };
      await service.onMembership(
        viaLink(
          STRANGER,
          { name: "Friends", creator: { id: OWNER, username: "boss" }, approval: true },
          { viaJoinRequest: true, from: { id: 5, username: "mod" } },
        ),
      );
      expect(helpers[0]?.source).toEqual({
        kind: "request",
        by: { id: 5, username: "mod" },
        link: { name: "Friends", creator: { id: OWNER, username: "boss" }, approval: true },
        ownerInvited: true,
      });
    });
  });

  it("welcomes one join once, and only joins", async () => {
    config = { groups: new Map([[CHAT, rules({ stranger: answer({ text: "Hi" }) })]]) };
    await service.onMembership(join(STRANGER));
    await service.onMembership(join(STRANGER));
    const left = join(STRANGER);
    await service.onMembership({ ...left, old: left.new, new: left.old });
    expect(posts).toHaveLength(1);
  });

  it("stops welcoming past the group's limit per minute", async () => {
    config = {
      groups: new Map([[CHAT, rules({ stranger: answer({ text: "Hi" }) }, { maxPerMinute: 2 })]]),
    };
    for (const id of [10, 11, 12]) {
      await service.onMembership(join(id));
    }
    expect(posts).toHaveLength(2);
    vi.advanceTimersByTime(61_000);
    await service.onMembership(join(13));
    expect(posts).toHaveLength(3);
  });

  it("posts in the configured topic, ephemerally when set, and alternates pictures", async () => {
    config = {
      groups: new Map([
        [
          CHAT,
          rules(
            { stranger: answer({ text: "Hi", photos: ["/p/a.png", "/p/b.png"] }) },
            { topic: 7, visibility: "ephemeral" },
          ),
        ],
      ]),
    };
    await service.onMembership(join(10));
    await service.onMembership(join(11));
    expect(posts.map((p) => [p.threadId, p.ephemeralTo, p.photos])).toEqual([
      [7, 10, ["/p/a.png"]],
      [7, 11, ["/p/b.png"]],
    ]);
  });

  it("posts an album when asked, in public", async () => {
    config = {
      groups: new Map([
        [
          CHAT,
          rules({ stranger: answer({ photos: ["/p/a.png", "/p/b.png"], photoMode: "album" }) }),
        ],
      ]),
    };
    await service.onMembership(join(10));
    expect(posts[0]?.photos).toEqual(["/p/a.png", "/p/b.png"]);
    expect(posts[0]?.text).toBeUndefined();
  });

  it("deletes public welcomes when the group's retention ends", async () => {
    config = {
      groups: new Map([
        [CHAT, rules({ stranger: answer({ text: "Hi" }) }, { retentionMs: 600_000 })],
      ]),
    };
    await service.onMembership(join(10));
    expect(deletes).toEqual([{ chatId: CHAT, messageId: 50, deleteAt: 1_600_000 }]);
    await vi.advanceTimersByTimeAsync(599_000);
    expect(deleted).toEqual([]);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(deleted).toEqual([50]);
    expect(deletes).toEqual([]);
  });

  it("deletes welcomes left from before a restart", async () => {
    service.stop();
    deletes = [{ chatId: CHAT, messageId: 9, deleteAt: 1_000_500 }];
    service = new WelcomeService({
      config: () => config,
      ownerId: OWNER,
      access: () => ({
        ownerId: OWNER,
        dmUsers: new Set(),
        groupUsers: new Set(),
        peerBots: new Set(),
      }),
      membership: () => membership,
      store: {
        welcomedBefore: () => 0,
        noteWelcomed: () => {},
        scheduleDelete: () => {},
        dueDeletes: (now) => deletes.filter((d) => d.deleteAt <= now),
        nextDelete: () => deletes[0]?.deleteAt,
        dropDelete: () => {
          deletes = [];
        },
      },
      wasMemberBefore: () => false,
      post: async () => [],
      deleteMessage: async (_c, id) => {
        deleted.push(id);
      },
      toHelpers: () => false,
      log: () => {},
    });
    service.start();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(deleted).toEqual([9]);
  });

  it("never deletes ephemeral welcomes: they expire", async () => {
    config = {
      groups: new Map([
        [
          CHAT,
          rules(
            { stranger: answer({ text: "Hi" }) },
            { retentionMs: 600_000, visibility: "ephemeral" },
          ),
        ],
      ]),
    };
    await service.onMembership(join(10));
    expect(deletes).toEqual([]);
  });

  describe("written by a helper", () => {
    beforeEach(() => {
      config = {
        groups: new Map([
          [
            CHAT,
            rules({
              stranger: answer({
                route: "delegate",
                delegate: { instructions: "Be nice.", model: "sonnet" },
                triage: { instructions: "Be brief." },
                text: "Welcome, {first_name}!",
                photos: ["/p/a.png"],
              }),
            }),
          ],
        ]),
      };
    });

    it("hands the join to the helpers with the joiner's details as data", async () => {
      memberBefore = true;
      await service.onMembership(join(STRANGER, { last_name: "Smith" }));
      expect(posts).toEqual([]);
      expect(helpers).toEqual([
        {
          type: "welcome-request",
          welcomeId: 1,
          chatId: CHAT,
          title: "Teleclaude Git",
          route: "delegate",
          level: "stranger",
          rejoin: true,
          joiner: { id: STRANGER, firstName: "Eve", lastName: "Smith", username: "eve" },
          source: { kind: "direct", ownerInvited: false },
          instructions: "Be nice.",
          model: "sonnet",
          photos: ["a.png"],
          deadline: 1_060_000,
        },
      ]);
    });

    it("tells a returning member apart by earlier welcomes too", async () => {
      welcomed.set(`${CHAT}:${STRANGER}`, 1);
      await service.onMembership(join(STRANGER));
      expect(helpers[0]?.rejoin).toBe(true);
    });

    it("posts the helper's welcome once, with an offered picture only", async () => {
      await service.onMembership(join(STRANGER));
      await expect(service.postFromHelper(1, "Hey", "delegate", "evil.png")).rejects.toThrow(
        /not one of this welcome's pictures/,
      );
      const outcome = await service.postFromHelper(1, "Hey there", "delegate", "a.png");
      expect(outcome.summary).toMatch(/welcomed 3/);
      expect(posts).toEqual([
        {
          chatId: CHAT,
          text: { text: "Hey there", entities: [] },
          photos: ["/p/a.png"],
          by: "delegate",
        },
      ]);
      await expect(service.postFromHelper(1, "Again", "delegate")).rejects.toThrow(/no welcome 1/);
      vi.advanceTimersByTime(120_000);
      expect(posts).toHaveLength(1);
    });

    it("posts the settings' text when the helper writes nothing in time", async () => {
      await service.onMembership(join(STRANGER));
      await vi.advanceTimersByTimeAsync(60_000);
      expect(posts.map((p) => p.text?.text)).toEqual(["Welcome, Eve!"]);
      expect(service.pendingCount).toBe(0);
    });

    it("posts the settings' text at once when no session is attached", async () => {
      attached = false;
      await service.onMembership(join(STRANGER));
      expect(helpers).toEqual([]);
      expect(posts.map((p) => p.text?.text)).toEqual(["Welcome, Eve!"]);
    });

    it("posts nothing without a session when there is no text to fall back on", async () => {
      attached = false;
      config = {
        groups: new Map([
          [
            CHAT,
            rules({ stranger: answer({ route: "triage", triage: { instructions: "Be nice." } }) }),
          ],
        ]),
      };
      await service.onMembership(join(STRANGER));
      expect(posts).toEqual([]);
      expect(logs.some((l) => l.includes("no text is set to fall back on"))).toBe(true);
    });

    it("hands the join to the target session itself on route agent", async () => {
      config = {
        groups: new Map([
          [
            CHAT,
            rules({
              stranger: answer({ route: "agent", session: "greeter", text: "Welcome!" }),
            }),
          ],
        ]),
      };
      await service.onMembership(join(STRANGER));
      expect(helpers).toHaveLength(1);
      expect(helpers[0]).toMatchObject({ route: "agent", instructions: "", session: "greeter" });
      expect(helpers[0]).not.toHaveProperty("model");
      const outcome = await service.postFromHelper(1, "Hi from the session", "agent");
      expect(outcome.summary).toMatch(/welcomed 3/);
      expect(posts).toEqual([
        {
          chatId: CHAT,
          text: { text: "Hi from the session", entities: [] },
          photos: [],
          by: "agent",
        },
      ]);
    });
  });
});
