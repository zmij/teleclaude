/**
 * What a session re-sends to a bot's fresh switchboard after attaching again: its
 * own watched-tag changes, its own watched topics and its delegation. A
 * switchboard keeps none of these across a restart, so every path that attaches
 * again after one (the automatic re-attach, and /teleclaude restart, which
 * attaches by itself) must run all of them. Kept apart from the plugin module
 * so the sequence can be unit-tested (the plugin itself runs only inside
 * Claude Code).
 */

/** One step's outcome: undefined when it worked or had nothing to do, else why it failed. */
export type StepFailure = string | undefined;

export interface SessionRestoreSteps {
  /** Re-sends this session's watched-tag changes. */
  tags(): Promise<StepFailure>;
  /** Re-sends this session's watched topics. */
  topics(): Promise<StepFailure>;
  /** Records this session's delegation; undefined when it has none. */
  delegation(): Promise<{ ok: true } | { ok: false; message: string } | undefined>;
}

export interface SessionRestoreResult {
  tagsFailed?: string;
  topicsFailed?: string;
  /** Present when the session has a delegation: whether recording it worked. */
  delegation?: { ok: true } | { ok: false; message: string };
}

/**
 * Runs every step in order, each even when an earlier one failed (a lost tag
 * change is no reason to also lose the watched topics), and reports each.
 */
export async function restoreSession(steps: SessionRestoreSteps): Promise<SessionRestoreResult> {
  const result: SessionRestoreResult = {};
  const tagsFailed = await steps.tags();
  if (tagsFailed !== undefined) {
    result.tagsFailed = tagsFailed;
  }
  const topicsFailed = await steps.topics();
  if (topicsFailed !== undefined) {
    result.topicsFailed = topicsFailed;
  }
  const delegation = await steps.delegation();
  if (delegation !== undefined) {
    result.delegation = delegation;
  }
  return result;
}
