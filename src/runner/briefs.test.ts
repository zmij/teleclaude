import { describe, expect, it } from "vitest";
import {
  BRIEF_IDLE_MS,
  BriefKeeper,
  type BriefState,
  briefCommand,
  briefStateOf,
  nearLimitOf,
  needsActionOf,
  recapTextOf,
} from "./briefs.js";

/** A keeper with a fake host: the test runs its timers and says whether claude is free. */
function keeper(options: { on?: boolean; state?: Partial<BriefState> } = {}) {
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
    { on: options.on ?? true, ...(options.state !== undefined && { state: options.state }) },
  );
  const fire = (): void => {
    const timer = timers.shift();
    expect(timer?.ms).toBe(BRIEF_IDLE_MS);
    timer?.run();
  };
  const work = (): void => {
    now += 10;
    briefs.observe({ type: "assistant", message: { content: [] } });
    now += 10;
    briefs.turnEnded({ type: "result", subtype: "success" }, false);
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
    k.briefs.turnEnded(RECAP, true);
    expect(k.posts).toEqual([{ text: "Porting the parser; next: tests.", kind: "brief" }]);
    expect(k.briefs.turns).toBe(0);
    expect(k.saved.at(-1)).toEqual({ turns: 0 });
  });

  it("makes none when nothing happened since the last brief, or the turn was the runner's own", () => {
    const k = keeper();
    k.briefs.turnEnded({ type: "result", subtype: "success" }, true);
    expect(k.timers).toHaveLength(0);
    k.work();
    k.fire();
    k.briefs.turnEnded(RECAP, true);
    // The recap itself is no work: no brief after it.
    expect(k.timers).toHaveLength(0);
  });

  it("is put off while the session works or something waits, and arms again at the next turn's end", () => {
    const k = keeper();
    k.work();
    k.tick(5);
    k.briefs.observe({ type: "stream_event", event: {} });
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
    k.briefs.observe({ type: "rate_limit_event", rate_limit_info: { status: "allowed_warning" } });
    k.work();
    k.fire();
    expect(k.host.submitted).toBe(0);
    expect(k.logs).toContain("near the rate limit: no brief this time");
    k.briefs.observe({ type: "rate_limit_event", rate_limit_info: { status: "allowed" } });
    k.host.free = false;
    k.work();
    k.fire();
    expect(k.briefs.pending).toBe(false);
  });

  it("posts nothing when the recap failed, and doesn't try again until more work", () => {
    const k = keeper();
    k.work();
    k.fire();
    k.briefs.turnEnded({ type: "result", subtype: "error_during_execution" }, true);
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
    k.briefs.observe(summary);
    k.briefs.observe(summary);
    expect(k.posts).toEqual([{ text: "approve the plan", kind: "flag" }]);
    k.briefs.observe({ type: "system", subtype: "post_turn_summary", needs_action: "" });
    k.briefs.observe(summary);
    expect(k.posts).toHaveLength(2);
    const off = keeper({ on: false });
    off.briefs.observe(summary);
    expect(off.posts).toEqual([]);
  });

  it("ignores the recap's own summaries", () => {
    const k = keeper();
    k.work();
    k.fire();
    k.briefs.observe({ type: "system", subtype: "post_turn_summary", needs_action: "x" });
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
    k.briefs.turnEnded({ type: "result", subtype: "success", result: "late" }, false);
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
    expect(recapTextOf(RECAP)).toBe("Porting the parser; next: tests.");
    expect(recapTextOf({ ...RECAP, is_error: true })).toBe(undefined);
    expect(recapTextOf({ type: "result", subtype: "success", result: "  " })).toBe(undefined);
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
