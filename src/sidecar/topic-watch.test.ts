import { describe, expect, it } from "vitest";
import type { TopicWatch } from "../shared/topic-watch.js";
import { matchTopic } from "./topic-watch.js";

const watch = (extra: Partial<TopicWatch>): TopicWatch => ({
  chatId: -100,
  threadId: 7,
  route: "agent",
  from: "all",
  events: ["message", "topic-closed", "topic-reopened", "topic-renamed"],
  ...extra,
});

describe("matchTopic", () => {
  it("carries the watch's session, and the strangers' route inherits it (#225)", () => {
    expect(matchTopic(watch({ session: "coder" }), true, false).dispatch?.session).toBe("coder");
    const strangers = watch({ session: "coder", stranger: { route: "triage" } });
    expect(matchTopic(strangers, false, true).dispatch?.session).toBe("coder");
    const own = watch({ session: "coder", stranger: { route: "triage", session: "support" } });
    expect(matchTopic(own, false, true).dispatch?.session).toBe("support");
  });
});
