import { describe, expect, it } from "vitest";
import { restoreSession, type SessionRestoreSteps } from "../hooks/session-restore.js";

function steps(overrides: Partial<SessionRestoreSteps> = {}): {
  steps: SessionRestoreSteps;
  calls: string[];
} {
  const calls: string[] = [];
  return {
    calls,
    steps: {
      tags: async () => {
        calls.push("tags");
        return overrides.tags ? overrides.tags() : undefined;
      },
      topics: async () => {
        calls.push("topics");
        return overrides.topics ? overrides.topics() : undefined;
      },
      delegation: async () => {
        calls.push("delegation");
        return overrides.delegation ? overrides.delegation() : undefined;
      },
    },
  };
}

describe("restoreSession", () => {
  // Regression: /teleclaude restart used to re-send only the delegation, so a
  // session's own topic watches (and watched-tag changes) were lost, while the
  // automatic re-attach after an update restored them.
  it("re-sends tags, topics and delegation, in that order", async () => {
    const { steps: s, calls } = steps();
    expect(await restoreSession(s)).toEqual({});
    expect(calls).toEqual(["tags", "topics", "delegation"]);
  });

  it("keeps going after a failed step and reports each failure", async () => {
    const { steps: s, calls } = steps({
      tags: async () => "tags refused",
      topics: async () => "topics refused",
      delegation: async () => ({ ok: false, message: "no model" }),
    });
    expect(await restoreSession(s)).toEqual({
      tagsFailed: "tags refused",
      topicsFailed: "topics refused",
      delegation: { ok: false, message: "no model" },
    });
    expect(calls).toEqual(["tags", "topics", "delegation"]);
  });

  it("reports a recorded delegation", async () => {
    const { steps: s } = steps({ delegation: async () => ({ ok: true }) });
    expect(await restoreSession(s)).toEqual({ delegation: { ok: true } });
  });
});
