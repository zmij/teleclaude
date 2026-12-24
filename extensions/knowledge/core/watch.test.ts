import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { ConcernError, type Party } from "./model.js";
import { Registry } from "./registry.js";
import { checkWatchQuery, type WatchQuery, watchMatch } from "./watch.js";

/** The extension's default `watch-min-score` (config.ts `DEFAULT_WATCH_MIN_SCORE`); the core imports none of it. */
const MIN = 0.75;

/** A registry of representative concerns (teleclaude's own kind of work, and a family's). */
const CORPUS: [string, string][] = [
  ["subject", "Cancellation propagation across nested pipeline executions"],
  ["decision", "Move GitHub watches from polling to webhooks"],
  ["intent", "Add concern watches to the knowledge extension"],
  ["risk", "Webhook deliveries may arrive out of order"],
  ["question", "Should the switchboard store keep reply chains per topic"],
  ["subject", "Spam filter thresholds for the family group"],
  ["decision", "Release notes are posted by the front desk"],
  ["intent", "Rename sidecar to switchboard across the docs"],
  ["subject", "Voice note transcription queue for live messages"],
  ["risk", "Backfill of years of history may exhaust model usage"],
  ["question", "How should the envoy handle flood wait errors"],
  ["subject", "Inline mode menu handler for the empty query"],
  ["decision", "Tenants get their own switchboards behind a router"],
  ["intent", "Fix the reconnect loop in the bridge after a restart"],
  ["subject", "Codex proxy model selection for sessions"],
  ["risk", "Credential custody plan may leak a token into logs"],
  ["subject", "Dinner plans for Saturday with the kids"],
  ["question", "When is the dentist appointment"],
  ["subject", "Mini App upload limits and one-shot links"],
  ["decision", "Use SQLite FTS5 for the concern text index"],
  ["intent", "Add a /concerns dialogue with filters by kind and party"],
  ["subject", "GitHub App installation token refresh"],
  ["risk", "Telegram webhook secret must be checked on every delivery"],
  ["subject", "Pipeline execution retries after a cancelled step"],
];

function corpus(): { registry: Registry; byText: Map<string, number> } {
  const registry = new Registry(new DatabaseSync(":memory:"));
  const byText = new Map<string, number>();
  CORPUS.forEach(([kind, text], index) => {
    const record = registry.add({
      project: "p",
      conversation: `c${index}`,
      origin: "extracted",
      concern: { kind, text },
      at: 1,
    });
    byText.set(text, record.id);
  });
  return { registry, byText };
}

/** The score a watch gives a corpus concern, matched or not. */
function scoreOf(
  registry: Registry,
  id: number,
  query: WatchQuery,
  minScore = 0,
): number | undefined {
  const record = registry.get(id);
  if (record === undefined) {
    return undefined;
  }
  return watchMatch(
    query,
    {
      kind: record.concern.kind,
      text: record.concern.text,
      references: record.concern.references ?? [],
      parties: record.parties,
    },
    query.text === undefined ? undefined : registry.textRank(id, [query.text]),
    minScore,
  )?.score;
}

describe("a watch's query", () => {
  it("takes the shape concern_find takes, and needs text, references or parties", () => {
    expect(
      checkWatchQuery({
        text: "  release   process ",
        kinds: ["decision", "decision"],
        references: [{ kind: "file", uri: "./src/switchboard/inline.ts" }],
        parties: [{ kind: "session", id: "s1", name: "dev" }],
      }),
    ).toEqual({
      text: "release process",
      kinds: ["decision"],
      references: [{ kind: "file", uri: "src/switchboard/inline.ts" }],
      parties: [{ kind: "session", id: "s1" }],
    });
    expect(checkWatchQuery({ kind: "risk", text: "token" }).kinds).toEqual(["risk"]);
    expect(() => checkWatchQuery({ kinds: ["decision"] })).toThrow(/needs text, references/);
    expect(() => checkWatchQuery({ text: "x", kinds: ["Not A Kind"] })).toThrow(ConcernError);
    expect(() => checkWatchQuery({ references: [{ kind: "file", uri: "../x" }] })).toThrow(
      ConcernError,
    );
    expect(() => checkWatchQuery({ text: "x".repeat(400) })).toThrow(/at most 300/);
  });
});

describe("matching a concern against a watch", () => {
  const candidate = (
    text: string,
    references: { kind: "file" | "directory" | "issue"; uri: string }[] = [],
    parties: Party[] = [],
    kind = "subject",
  ) => ({ kind, text, references, parties });

  it("matches on a shared reference alone, exact or under a directory", () => {
    const query = checkWatchQuery({
      references: [
        { kind: "file", uri: "src/switchboard/inline.ts" },
        { kind: "issue", uri: "zmij/teleclaude#607" },
        { kind: "directory", uri: "src/runner" },
      ],
    });
    const unrelated = "Something with no words in common";
    expect(
      watchMatch(
        query,
        candidate(unrelated, [{ kind: "issue", uri: "zmij/teleclaude#607" }]),
        undefined,
        MIN,
      )?.evidence.references,
    ).toEqual([
      expect.objectContaining({
        how: "exact",
        match: { kind: "issue", uri: "zmij/teleclaude#607" },
      }),
    ]);
    expect(
      watchMatch(
        query,
        candidate(unrelated, [{ kind: "file", uri: "src/runner/custody.ts" }]),
        undefined,
        MIN,
      )?.evidence.references[0]?.how,
    ).toBe("under");
    expect(
      watchMatch(
        query,
        candidate(unrelated, [{ kind: "file", uri: "src/other.ts" }]),
        undefined,
        MIN,
      ),
    ).toBeUndefined();
    // Even a minimum no text could reach: a reference needs none.
    expect(
      watchMatch(
        query,
        candidate(unrelated, [{ kind: "file", uri: "src/switchboard/inline.ts" }]),
        undefined,
        100,
      ),
    ).toBeDefined();
  });

  it("matches text only above the minimum, and only with a shared word", () => {
    const { registry, byText } = corpus();
    const id = (text: string) => byText.get(text) as number;
    const full = checkWatchQuery({ text: "webhooks for GitHub watches" });
    expect(
      scoreOf(registry, id("Move GitHub watches from polling to webhooks"), full, MIN),
    ).toBeGreaterThan(MIN);
    // One word of several shared, of another kind: below it.
    expect(
      scoreOf(registry, id("Add concern watches to the knowledge extension"), full, MIN),
    ).toBeUndefined();
    // A stemmed form alone (webhook, not webhooks) shares no word: never.
    expect(
      scoreOf(registry, id("Webhook deliveries may arrive out of order"), full, 0),
    ).toBeUndefined();
  });

  it("matches a text with every word of the watch's, however common the index finds them", () => {
    // One concern: bm25 counts a word every concern has as nothing.
    const registry = new Registry(new DatabaseSync(":memory:"));
    const record = registry.add({
      project: "p",
      conversation: "c",
      origin: "published",
      concern: { kind: "subject", text: "Webhooks everywhere" },
      at: 1,
    });
    expect(scoreOf(registry, record.id, checkWatchQuery({ text: "webhooks" }), 0.75)).toBeDefined();
    expect(
      scoreOf(registry, record.id, checkWatchQuery({ text: "webhooks retries" }), 0.75),
    ).toBeUndefined();
  });

  it("filters by parties, and a watch of parties alone takes all they are in", () => {
    const ann: Party = { kind: "person", id: "7", name: "Ann" };
    const query = checkWatchQuery({ parties: [{ kind: "person", id: "7" }] });
    expect(watchMatch(query, candidate("anything", [], [ann]), undefined, MIN)).toBeDefined();
    expect(watchMatch(query, candidate("anything"), undefined, MIN)).toBeUndefined();
    const withText = checkWatchQuery({
      text: "dinner plans",
      parties: [{ kind: "person", id: "8" }],
    });
    expect(
      watchMatch(withText, candidate("Dinner plans for Saturday", [], [ann]), -3, MIN),
    ).toBeUndefined();
  });
});

/**
 * Why the default minimum is 0.75 (config.ts `DEFAULT_WATCH_MIN_SCORE`): the
 * scores discovery gives representative concerns. Provisional: dogfooding sets it.
 */
describe("the default minimum, measured", () => {
  const { registry, byText } = corpus();
  const at = (kind: string, text: string, concern: string) =>
    scoreOf(
      registry,
      byText.get(concern) as number,
      checkWatchQuery({ kinds: kind === "" ? [] : [kind], text }),
    ) ?? 0;

  it("lets a text that shares every word through", () => {
    for (const [kind, text, concern] of [
      [
        "subject",
        "pipeline cancellation",
        "Cancellation propagation across nested pipeline executions",
      ],
      ["question", "spam filter", "Spam filter thresholds for the family group"],
      ["subject", "concern watches", "Add concern watches to the knowledge extension"],
      ["risk", "token leak", "Credential custody plan may leak a token into logs"],
      ["subject", "telegram webhook", "Telegram webhook secret must be checked on every delivery"],
      ["subject", "switchboard", "Rename sidecar to switchboard across the docs"],
    ] as const) {
      expect(at(kind, text, concern), `${text} / ${concern}`).toBeGreaterThanOrEqual(MIN);
    }
  });

  it("keeps half matches of another kind, stems and common short words out", () => {
    for (const [kind, text, concern] of [
      ["subject", "webhooks for GitHub watches", "GitHub App installation token refresh"],
      ["subject", "concern watches", "Use SQLite FTS5 for the concern text index"],
      ["risk", "token leak", "GitHub App installation token refresh"],
      ["subject", "telegram webhook", "Webhook deliveries may arrive out of order"],
      ["", "release of the plugin", "Release notes are posted by the front desk"],
      ["", "release of the plugin", "Backfill of years of history may exhaust model usage"],
      ["subject", "switchboard", "Tenants get their own switchboards behind a router"],
    ] as const) {
      expect(at(kind, text, concern), `${text} / ${concern}`).toBeLessThan(MIN);
    }
  });
});
