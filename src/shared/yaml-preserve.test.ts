import { describe, expect, it } from "vitest";
import { parseDocument, type YAMLSeq } from "yaml";
import { preservingText, renameKeyInText } from "./yaml-preserve.js";

/** A settings file as people write them: padded flow maps, a folded scalar, aligned comments. */
const FIXTURE = `# the bot's settings
groups:
  -1001111111111:            # Dev chat
    topics: { pin: true }
  -1002222222222:            # Friends
    topics: { pin: false, quiet: true }
welcome: >-
  Hello there,
  this is a bot
  that folds
  its greeting.
custody:
  plans: [ main, spare ]   # in order
envoy:
  account: personal        # the envoy's
quiet-notices: true
`;

/** The lines a text has that the other hasn't, each way. */
function changedLines(before: string, after: string): { removed: string[]; added: string[] } {
  const a = before.split("\n");
  const b = after.split("\n");
  return {
    removed: a.filter((line) => !b.includes(line)),
    added: b.filter((line) => !a.includes(line)),
  };
}

function edited(text: string, change: (doc: ReturnType<typeof parseDocument>) => void): string {
  const doc = parseDocument(text);
  change(doc);
  return preservingText(text, doc);
}

describe("writing an edited YAML file back", () => {
  it("changes a scalar's own text only, its comment kept", () => {
    const text = edited(FIXTURE, (doc) => {
      const node = doc.getIn(["envoy", "account"], true) as { value: unknown };
      node.value = "anna";
    });
    expect(changedLines(FIXTURE, text)).toEqual({
      removed: ["  account: personal        # the envoy's"],
      added: ["  account: anna        # the envoy's"],
    });
  });

  it("changes a scalar set through setIn the same way", () => {
    const text = edited(FIXTURE, (doc) => doc.setIn(["envoy", "account"], "anna"));
    expect(changedLines(FIXTURE, text).added).toEqual(["  account: anna        # the envoy's"]);
    expect(changedLines(FIXTURE, text).removed).toHaveLength(1);
  });

  it("adds a key on a line of its own, at the map's indentation", () => {
    const text = edited(FIXTURE, (doc) => doc.setIn(["envoy", "lazy-backfill"], "1y"));
    expect(text).toBe(FIXTURE.replace("# the envoy's\n", "# the envoy's\n  lazy-backfill: 1y\n"));
  });

  it("adds a new section at the end of the file", () => {
    const text = edited(FIXTURE, (doc) => doc.setIn(["secretary", "chats"], ["@a_friend"]));
    expect(text).toBe(`${FIXTURE}secretary:\n  chats:\n    - "@a_friend"\n`);
  });

  it("removes a key's lines only", () => {
    const text = edited(FIXTURE, (doc) => doc.deleteIn(["envoy"]));
    expect(text).toBe(FIXTURE.replace("envoy:\n  account: personal        # the envoy's\n", ""));
  });

  it("appends to a padded flow list, and replaces it when it shrinks", () => {
    const longer = edited(FIXTURE, (doc) =>
      (doc.getIn(["custody", "plans"], true) as YAMLSeq).add("third"),
    );
    expect(changedLines(FIXTURE, longer)).toEqual({
      removed: ["  plans: [ main, spare ]   # in order"],
      added: ["  plans: [ main, spare, third ]   # in order"],
    });
    const shorter = edited(FIXTURE, (doc) => doc.setIn(["custody", "plans"], ["main"]));
    expect(changedLines(FIXTURE, shorter).removed).toEqual([
      "  plans: [ main, spare ]   # in order",
    ]);
  });

  it("adds to a padded flow map", () => {
    const text = edited(FIXTURE, (doc) =>
      doc.setIn(["groups", -1001111111111, "topics", "quiet"], true),
    );
    expect(changedLines(FIXTURE, text)).toEqual({
      removed: ["    topics: { pin: true }"],
      added: ["    topics: { pin: true, quiet: true }"],
    });
  });

  it("leaves the text as it was when nothing changed", () => {
    expect(edited(FIXTURE, () => undefined)).toBe(FIXTURE);
  });

  it("renames a key in place", () => {
    const yaml =
      "# accounts\naccounts:\n  personal: # from the bot\n    api-id: 1\n    bots: [a]\n";
    expect(renameKeyInText(yaml, ["accounts"], "personal", "anna")).toBe(
      yaml.replace("personal:", "anna:"),
    );
    expect(renameKeyInText(yaml, ["accounts"], "nobody", "anna")).toBeUndefined();
  });
});
