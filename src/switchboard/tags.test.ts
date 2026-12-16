import { describe, expect, it } from "vitest";
import {
  applyTagOverrides,
  describeTagWatch,
  hashtagsInText,
  normalizeTag,
  type TagWatch,
  tagsColumn,
} from "../shared/tags.js";
import type { TgEntity, TgMessage } from "./routing.js";
import { hashtagsOf, matchTags, tagDelivery, tagRetention } from "./tags.js";

const GROUP = -100;

/** A group message with a hashtag entity for each #word in it. */
function tagged(text: string, field: "text" | "caption" = "text"): TgMessage {
  const entities: TgEntity[] = [...text.matchAll(/#[\w@]+/g)].map((match) => ({
    type: "hashtag",
    offset: match.index ?? 0,
    length: match[0].length,
  }));
  return {
    message_id: 1,
    date: 1_700_000_000,
    chat: { id: GROUP, type: "supergroup", title: "Team" },
    from: { id: 5, first_name: "Ann" },
    ...(field === "text" ? { text, entities } : { caption: text, caption_entities: entities }),
  };
}

const watch = (tag: string, more: Partial<TagWatch> = {}): TagWatch => ({
  tag,
  from: "all",
  route: "agent",
  ...more,
});

describe("hashtagsOf", () => {
  it("reads hashtag entities of the text, lowercase, each once", () => {
    expect(hashtagsOf(tagged("New #Bug in #ui, still #bug"))).toEqual(["bug", "ui"]);
  });

  it("reads captions, and takes #tag@channel as #tag", () => {
    expect(hashtagsOf(tagged("photo #Release@news", "caption"))).toEqual(["release"]);
  });

  it("ignores # text that Telegram did not mark as a hashtag", () => {
    expect(hashtagsOf({ ...tagged("plain"), text: "issue #bug", entities: [] })).toEqual([]);
  });

  it("counts UTF-16 offsets, as Telegram does", () => {
    expect(hashtagsOf(tagged("😀 #ok"))).toEqual(["ok"]);
  });
});

describe("hashtagsInText (stored messages)", () => {
  it("finds the hashtags in plain text, not anchors or digits alone", () => {
    expect(hashtagsInText("#Bug and a#b, &#39; #123 #v2 #ошибка")).toEqual(["bug", "v2", "ошибка"]);
    expect(tagsColumn(["bug", "ui"])).toBe(" bug ui ");
    expect(tagsColumn([])).toBeNull();
  });

  it("normalizes tags from config and requests", () => {
    expect(normalizeTag("#Bug")).toBe("bug");
    expect(normalizeTag("bad-tag")).toBeUndefined();
    expect(normalizeTag("#")).toBeUndefined();
  });
});

describe("matchTags", () => {
  it("dispatches by the first watched tag in config order", () => {
    const match = matchTags(["ui", "bug"], [watch("bug"), watch("ui")], GROUP, true);
    expect(match.dispatch?.tag).toBe("bug");
    expect(match.others).toEqual(["ui"]);
  });

  it("lets the highest priority win over config order", () => {
    const match = matchTags(
      ["bug", "urgent"],
      [watch("bug"), watch("urgent", { priority: 5 })],
      GROUP,
      true,
    );
    expect(match.dispatch?.tag).toBe("urgent");
    expect(match.others).toEqual(["bug"]);
  });

  it("skips watches scoped to other chats", () => {
    expect(matchTags(["bug"], [watch("bug", { chats: [-200] })], GROUP, true).matched).toEqual([]);
    expect(matchTags(["bug"], [watch("bug", { chats: [GROUP] })], GROUP, true).dispatch?.tag).toBe(
      "bug",
    );
  });

  it("with from: allowed, matches people without access but does not dispatch them", () => {
    const match = matchTags(["bug"], [watch("bug", { from: "allowed" })], GROUP, false);
    expect(match.matched.map((w) => w.tag)).toEqual(["bug"]);
    expect(match.dispatch).toBeUndefined();
    expect(matchTags(["bug"], [watch("bug")], GROUP, false).dispatch?.tag).toBe("bug");
  });

  it("never dispatches a stranger's message to the session or a helper agent, only to triage", () => {
    const toSession = matchTags(["bug"], [watch("bug", { route: "agent" })], GROUP, false, true);
    expect(toSession.matched.map((w) => w.tag)).toEqual(["bug"]);
    expect(toSession.dispatch).toBeUndefined();
    expect(
      matchTags(["bug"], [watch("bug", { route: "triage" })], GROUP, false, true).dispatch?.route,
    ).toBe("triage");
    // A helper agent can pass a message on to the session, so not for strangers either.
    expect(
      matchTags(["bug"], [watch("bug", { route: "delegate" })], GROUP, false, true).dispatch,
    ).toBeUndefined();
  });

  it("gives the strangers' route the tag's session unless it names its own (#225)", () => {
    const idea = watch("idea", {
      route: "agent",
      session: "design",
      stranger: { route: "triage", instructions: "Thank them." },
    });
    expect(matchTags(["idea"], [idea], GROUP, false, true).dispatch?.session).toBe("design");
    const own = watch("idea", {
      route: "agent",
      session: "design",
      stranger: { route: "triage", instructions: "Thank them.", session: "support" },
    });
    expect(matchTags(["idea"], [own], GROUP, false, true).dispatch?.session).toBe("support");
    expect(tagDelivery(matchTags(["idea"], [own], GROUP, true, false), false)?.session).toBe(
      "design",
    );
  });

  it("uses a tag's strangers' route for strangers, and its own route for everyone else", () => {
    const idea = watch("idea", {
      route: "agent",
      stranger: { route: "triage", instructions: "Thank them.", model: "haiku" },
    });
    const fromStranger = matchTags(["idea"], [idea], GROUP, false, true);
    expect(fromStranger.dispatch).toMatchObject({
      route: "triage",
      instructions: "Thank them.",
      model: "haiku",
    });
    expect(fromStranger.stranger).toBe(true);
    expect(tagDelivery(fromStranger, false)).toMatchObject({ route: "triage", noSession: true });
    expect(matchTags(["idea"], [idea], GROUP, true, false).dispatch?.route).toBe("agent");
    const off = watch("idea", { route: "agent", stranger: {} });
    expect(matchTags(["idea"], [off], GROUP, false, true).dispatch).toBeUndefined();
    // A tag kept only for everyone may still send strangers to triage.
    const strangersOnly: TagWatch = {
      tag: "idea",
      from: "all",
      stranger: { route: "triage", instructions: "Thank them." },
    };
    expect(matchTags(["idea"], [strangersOnly], GROUP, false, true).dispatch?.route).toBe("triage");
    expect(matchTags(["idea"], [strangersOnly], GROUP, true, false).dispatch).toBeUndefined();
  });

  it("dispatches by the first watch with a target; keep-only watches only keep", () => {
    const keepOnly: TagWatch = { tag: "log", from: "all", retention: "forever" };
    const match = matchTags(["log", "bug"], [keepOnly, watch("bug")], GROUP, true);
    expect(match.dispatch?.tag).toBe("bug");
    expect(matchTags(["log"], [keepOnly], GROUP, true).dispatch).toBeUndefined();
  });

  it("tells the session the deciding tag and the others", () => {
    const match = matchTags(["ui", "bug"], [watch("bug"), watch("ui")], GROUP, true);
    expect(tagDelivery(match, false, "Bob")).toEqual({
      name: "bug",
      route: "agent",
      others: ["ui"],
      addressed: false,
      forwardedFrom: "Bob",
    });
    expect(tagDelivery(matchTags([], [watch("bug")], GROUP, true), true)).toBeUndefined();
  });
});

describe("tagRetention", () => {
  it("takes the longest retention of the matched tags, forever above all", () => {
    expect(tagRetention([watch("a")])).toBeUndefined();
    expect(tagRetention([watch("a", { retention: 5 }), watch("b", { retention: 9 })])).toEqual({
      span: 9,
      tag: "b",
    });
    expect(
      tagRetention([watch("a", { retention: "forever" }), watch("b", { retention: 9 })]),
    ).toEqual({ span: "forever", tag: "a" });
  });
});

describe("a session's changes to the watched tags", () => {
  it("replaces, removes and adds watches, keeping config order", () => {
    const config = [watch("bug"), watch("ui"), { tag: "log", from: "all" } as TagWatch];
    const effective = applyTagOverrides(config, [
      { tag: "new", watch: watch("new", { route: "triage" }) },
      { tag: "ui" },
      { tag: "bug", watch: watch("bug", { route: "delegate", model: "haiku" }) },
    ]);
    expect(effective.map((w) => `${w.tag}:${w.route ?? "-"}`)).toEqual([
      "bug:delegate",
      "log:-",
      "new:triage",
    ]);
    expect(applyTagOverrides(config, [])).toEqual(config);
  });

  it("describes a watch on one line", () => {
    expect(
      describeTagWatch(
        watch("bug", {
          route: "delegate",
          model: "haiku",
          from: "allowed",
          chats: [1, 2],
          retention: 3 * 24 * 60 * 60 * 1000,
          priority: 2,
          instructions: "Answer install questions.",
        }),
      ),
    ).toBe("#bug → delegate (haiku), from allowed, 2 chats, kept 3d, priority 2");
    expect(describeTagWatch(watch("question", { route: "triage" }))).toBe(
      "#question → triage, no instructions: passes nearly everything on",
    );
    expect(describeTagWatch({ tag: "log", from: "all", retention: "forever" })).toBe(
      "#log (kept only), kept for ever",
    );
  });
});
