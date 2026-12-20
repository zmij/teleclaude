import { describe, expect, it } from "vitest";
import {
  BRIEF_IDLE_MS,
  BriefKeeper,
  type BriefState,
  briefCommand,
  briefStateOf,
  type DigestCaps,
  digestText,
  recapTextOf,
} from "./briefs.js";
import { ClaudeConnection, nearLimitOf, needsActionOf, turnEndOf } from "./harness/claude.js";

/** claude's stdout, read as the neutral events the keeper takes. */
const claude = new ClaudeConnection(() => {}, { now: () => 0, log: () => {}, debug: () => {} });

/** One record of claude's stdout, given to the keeper as events. */
function observe(briefs: BriefKeeper, record: Record<string, unknown>): void {
  for (const event of claude.events(record)) {
    briefs.observe(event);
  }
}

/** A turn's `result`, given to the keeper as the turn's end. */
function ended(briefs: BriefKeeper, record: Record<string, unknown>, own: boolean): void {
  briefs.turnEnded(turnEndOf(record), own);
}

/** A keeper with a fake host: the test runs its timers and says whether claude is free. */
function keeper(options: { on?: boolean; state?: Partial<BriefState>; digest?: DigestCaps } = {}) {
  let now = 1_000;
  const timers: { ms: number; run: () => void }[] = [];
  const posts: { text: string; kind: string }[] = [];
  const saved: BriefState[] = [];
  const logs: string[] = [];
  const host = {
    free: true,
    idle: true,
    submitted: 0,
  };
  const briefs = new BriefKeeper(
    {
      submit: () => {
        if (!host.free) {
          return false;
        }
        host.submitted += 1;
        return true;
      },
      idle: () => host.idle,
      post: (text, kind) => posts.push({ text, kind }),
      persist: (state) => saved.push(state),
      now: () => now,
      setTimer: (ms, run) => {
        const timer = { ms, run };
        timers.push(timer);
        return {
          cancel: () => {
            const at = timers.indexOf(timer);
            if (at !== -1) {
              timers.splice(at, 1);
            }
          },
        };
      },
      log: (line) => logs.push(line),
    },
    {
      on: options.on ?? true,
      ...(options.state !== undefined && { state: options.state }),
      ...(options.digest !== undefined && { digest: options.digest }),
    },
  );
  const fire = (): void => {
    const timer = timers.shift();
    expect(timer?.ms).toBe(BRIEF_IDLE_MS);
    timer?.run();
  };
  const work = (): void => {
    now += 10;
    observe(briefs, { type: "assistant", message: { content: [] } });
    now += 10;
    ended(briefs, { type: "result", subtype: "success" }, false);
  };
  return {
    briefs,
    host,
    timers,
    posts,
    saved,
    logs,
    fire,
    work,
    tick: (ms: number) => {
      now += ms;
    },
  };
}

const RECAP = { type: "result", subtype: "success", result: "Porting the parser; next: tests." };

describe("BriefKeeper", () => {
  it("recaps once the session stayed idle after work, and posts the recap as the brief", () => {
    const k = keeper();
    k.work();
    expect(k.timers).toHaveLength(1);
    k.fire();
    expect(k.host.submitted).toBe(1);
    expect(k.briefs.pending).toBe(true);
    ended(k.briefs, RECAP, true);
    expect(k.posts).toEqual([{ text: "Porting the parser; next: tests.", kind: "brief" }]);
    expect(k.briefs.turns).toBe(0);
    expect(k.saved.at(-1)).toEqual({ turns: 0 });
  });

  it("makes none when nothing happened since the last brief, or the turn was the runner's own", () => {
    const k = keeper();
    ended(k.briefs, { type: "result", subtype: "success" }, true);
    expect(k.timers).toHaveLength(0);
    k.work();
    k.fire();
    ended(k.briefs, RECAP, true);
    // The recap itself is no work: no brief after it.
    expect(k.timers).toHaveLength(0);
  });

  it("is put off while the session works or something waits, and arms again at the next turn's end", () => {
    const k = keeper();
    k.work();
    k.tick(5);
    observe(k.briefs, { type: "stream_event", event: {} });
    k.fire();
    expect(k.host.submitted).toBe(0);
    k.work();
    k.host.idle = false;
    k.fire();
    expect(k.host.submitted).toBe(0);
    k.work();
    k.host.idle = true;
    k.fire();
    expect(k.host.submitted).toBe(1);
  });

  it("skips near the rate limit, and when claude isn't free", () => {
    const k = keeper();
    observe(k.briefs, { type: "rate_limit_event", rate_limit_info: { status: "allowed_warning" } });
    k.work();
    k.fire();
    expect(k.host.submitted).toBe(0);
    expect(k.logs).toContain("near the rate limit: no brief this time");
    observe(k.briefs, { type: "rate_limit_event", rate_limit_info: { status: "allowed" } });
    k.host.free = false;
    k.work();
    k.fire();
    expect(k.briefs.pending).toBe(false);
  });

  it("posts nothing when the recap failed, and doesn't try again until more work", () => {
    const k = keeper();
    k.work();
    k.fire();
    ended(k.briefs, { type: "result", subtype: "error_during_execution" }, true);
    expect(k.posts).toEqual([]);
    expect(k.timers).toHaveLength(0);
    expect(k.briefs.turns).toBe(1);
  });

  it("flags a needs_action at once, once, while briefs are on", () => {
    const k = keeper();
    const summary = {
      type: "system",
      subtype: "post_turn_summary",
      needs_action: "approve the plan",
    };
    observe(k.briefs, summary);
    observe(k.briefs, summary);
    expect(k.posts).toEqual([{ text: "approve the plan", kind: "flag" }]);
    observe(k.briefs, { type: "system", subtype: "post_turn_summary", needs_action: "" });
    observe(k.briefs, summary);
    expect(k.posts).toHaveLength(2);
    const off = keeper({ on: false });
    observe(off.briefs, summary);
    expect(off.posts).toEqual([]);
  });

  it("ignores the recap's own summaries", () => {
    const k = keeper();
    k.work();
    k.fire();
    observe(k.briefs, { type: "system", subtype: "post_turn_summary", needs_action: "x" });
    expect(k.posts).toEqual([]);
  });

  it("is off by the config until the owner turns it on, and the choice is kept", () => {
    const k = keeper({ on: false });
    k.work();
    expect(k.timers).toHaveLength(0);
    k.briefs.set(true);
    expect(k.briefs.on).toBe(true);
    expect(k.saved.at(-1)).toEqual({ on: true, turns: 1 });
    // Turned on with work since the last brief: armed at once.
    expect(k.timers).toHaveLength(1);
    k.briefs.set(false);
    expect(k.timers).toHaveLength(0);
    const restored = keeper({ on: true, state: { on: false, turns: 3 } });
    expect(restored.briefs.on).toBe(false);
    expect(restored.briefs.turns).toBe(3);
  });

  it("follows the config's default until the owner chose", () => {
    const k = keeper({ on: false });
    k.work();
    k.briefs.configure(true);
    expect(k.timers).toHaveLength(1);
    k.briefs.configure(false);
    expect(k.timers).toHaveLength(0);
  });

  it("loses a recap that was out when claude exits", () => {
    const k = keeper();
    k.work();
    k.fire();
    k.briefs.detached();
    expect(k.briefs.pending).toBe(false);
    ended(k.briefs, { type: "result", subtype: "success", result: "late" }, false);
    expect(k.posts).toEqual([]);
  });
});

describe("the signals", () => {
  it("reads needs_action as text, or true with the status's detail", () => {
    expect(
      needsActionOf({ type: "system", subtype: "post_turn_summary", needs_action: " a " }),
    ).toBe("a");
    expect(
      needsActionOf({
        type: "system",
        subtype: "post_turn_summary",
        needs_action: true,
        status_detail: "waits for a review",
      }),
    ).toBe("waits for a review");
    expect(needsActionOf({ type: "system", subtype: "task_summary", needs_action: "a" })).toBe(
      undefined,
    );
    expect(
      needsActionOf({ type: "system", subtype: "post_turn_summary", needs_action: false }),
    ).toBe(undefined);
  });

  it("reads near the limit from claude's own warning", () => {
    expect(nearLimitOf({ type: "rate_limit_event", rate_limit_info: { status: "allowed" } })).toBe(
      false,
    );
    expect(nearLimitOf({ type: "rate_limit_event", rate_limit_info: { status: "rejected" } })).toBe(
      true,
    );
    expect(nearLimitOf({ type: "assistant" })).toBe(undefined);
  });

  it("takes a recap's text only from a turn that went well", () => {
    expect(recapTextOf(turnEndOf(RECAP))).toBe("Porting the parser; next: tests.");
    expect(recapTextOf(turnEndOf({ ...RECAP, is_error: true }))).toBe(undefined);
    expect(recapTextOf(turnEndOf({ type: "result", subtype: "success", result: "  " }))).toBe(
      undefined,
    );
  });

  it("drops what it doesn't know from a state file", () => {
    expect(briefStateOf({ on: true, turns: 2, other: 1 })).toEqual({ on: true, turns: 2 });
    expect(briefStateOf({ on: "yes", turns: -1 })).toEqual({});
    expect(briefStateOf(null)).toEqual({});
  });
});

describe("/brief", () => {
  it("shows, switches, and explains", () => {
    const k = keeper({ on: false });
    expect(briefCommand("", k.briefs)).toMatch(/^Briefs are off \(the config's default\)/);
    expect(briefCommand("ON", k.briefs)).toMatch(/^Briefs on/);
    expect(briefCommand("", k.briefs)).toMatch(/^Briefs are on:/);
    expect(briefCommand("off", k.briefs)).toBe("Briefs off.");
    expect(briefCommand("maybe", k.briefs)).toBe("Use /brief, /brief on or /brief off.");
  });
});

describe("BriefKeeper: digests (#409)", () => {
  const CAPS: DigestCaps = { maxAgeMs: 7 * 24 * 60 * 60_000, maxTurns: 50 };

  it("keeps the session's turns with Claude Code's notes, and makes the digest from them", () => {
    const k = keeper({ on: false, digest: CAPS });
    k.work();
    // The note comes after the turn's result: the turn that just ended gets it.
    observe(k.briefs, {
      type: "system",
      subtype: "post_turn_summary",
      recent_action: "Drew a map",
    });
    k.work();
    observe(k.briefs, { type: "system", subtype: "task_summary", detail: "Added  a\nmonster" });
    expect(k.briefs.digestLog.turns.map((turn) => turn.note)).toEqual([
      "Drew a map",
      "Added a monster",
    ]);
    k.briefs.requestDigest("demand");
    expect(k.host.submitted).toBe(1);
    ended(k.briefs, { ...RECAP, result: "A maze game." }, true);
    expect(k.posts).toEqual([
      {
        kind: "digest",
        text: [
          "2 turns since 1970-01-01 00:00 UTC.",
          "A maze game.",
          "• 1970-01-01 00:00: Drew a map",
          "• 1970-01-01 00:00: Added a monster",
        ].join("\n"),
      },
    ]);
    // The next one starts from now; nothing since: a demand says so, a schedule makes none.
    expect(k.briefs.digestLog).toEqual({ since: expect.any(Number), turns: [], dropped: 0 });
    k.briefs.requestDigest("scheduled");
    expect(k.posts).toHaveLength(1);
    k.briefs.requestDigest("demand");
    expect(k.posts.at(-1)).toEqual({
      kind: "digest",
      text: "Nothing happened since 1970-01-01 00:00 UTC.",
    });
  });

  it("covers the last max-turns turns and max-age back, and counts the rest", () => {
    const k = keeper({ on: false, digest: { maxAgeMs: 60 * 60_000, maxTurns: 3 } });
    k.work();
    k.tick(2 * 60 * 60_000);
    for (let turn = 0; turn < 4; turn += 1) {
      k.work();
    }
    expect(k.briefs.digestLog.turns).toHaveLength(3);
    expect(k.briefs.digestLog.dropped).toBe(2);
    k.briefs.requestDigest("scheduled");
    ended(k.briefs, RECAP, true);
    const lines = k.posts.at(-1)?.text.split("\n") ?? [];
    expect(lines[0]).toMatch(/^5 turns since /);
    expect(lines[2]).toBe("… and 2 earlier turns, not covered");
    expect(lines.filter((line) => line.startsWith("• "))).toHaveLength(3);
  });

  it("waits for the session to go idle, and makes one without a recap near the rate limit", () => {
    const k = keeper({ on: false, digest: CAPS });
    k.work();
    k.host.idle = false;
    k.briefs.requestDigest("demand");
    expect(k.host.submitted).toBe(0);
    k.host.idle = true;
    k.work();
    observe(k.briefs, { type: "rate_limit_event", rate_limit_info: { status: "allowed_warning" } });
    k.fire();
    expect(k.host.submitted).toBe(0);
    expect(k.posts.at(-1)?.text.split("\n")[1]).toBe("(No recap: near the rate limit.)");
  });

  it("posts the turns even when the recap fails", () => {
    const k = keeper({ on: false, digest: CAPS });
    k.work();
    k.briefs.requestDigest("demand");
    ended(k.briefs, { type: "result", subtype: "error_during_execution", is_error: true }, true);
    expect(k.posts.at(-1)?.text.split("\n")[1]).toBe("(No recap: the recap failed.)");
  });

  it("keeps no turns for a session without digests", () => {
    const k = keeper({ on: true });
    k.work();
    expect(k.briefs.digestLog.turns).toEqual([]);
    expect(k.saved.at(-1)).toEqual({ turns: 1 });
  });

  it("reads its log back from the state file, dropping what it doesn't know", () => {
    expect(
      briefStateOf({
        turns: 2,
        digest: { since: 5, turns: [{ at: 7, note: "x" }, { at: "no" }, null], dropped: -1 },
      }),
    ).toEqual({ turns: 2, digest: { since: 5, turns: [{ at: 7, note: "x" }], dropped: 0 } });
  });

  it("writes a digest with no turns left in it", () => {
    expect(digestText({ since: undefined, recap: "r", turns: [], uncovered: 3 })).toBe(
      "3 turns.\nr\n… and 3 earlier turns, not covered",
    );
  });
});
