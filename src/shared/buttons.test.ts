import { describe, expect, it } from "vitest";
import { approveLabel, parseApproveLabel, parseButtons } from "./buttons.js";

describe("Approve buttons", () => {
  it("takes {repo, pr, app}, lower-casing the repository", () => {
    expect(
      parseButtons([
        [{ text: "✅ Approve", approve: { repo: "Zmij/TeleClaude", pr: 12, app: "board" } }],
      ]),
    ).toEqual([
      [{ text: "✅ Approve", approve: { repo: "zmij/teleclaude", pr: 12, app: "board" } }],
    ]);
  });

  it("refuses a head from the request, bad targets and mixed kinds", () => {
    const bad =
      (approve: unknown, extra: Record<string, unknown> = {}) =>
      () =>
        parseButtons([[{ text: "A", approve, ...extra }]]);
    expect(bad({ repo: "o/r", pr: 1, app: "board", sha: "a".repeat(40) })).toThrow(/sha/);
    expect(bad({ repo: "o", pr: 1, app: "board" })).toThrow(/repo/);
    expect(bad({ repo: "o/../r", pr: 1, app: "board" })).toThrow(/repo/);
    expect(bad({ repo: "o/r", pr: 0, app: "board" })).toThrow(/pr/);
    expect(bad({ repo: "o/r", pr: 1.5, app: "board" })).toThrow(/pr/);
    expect(bad({ repo: "o/r", pr: 1, app: "Board!" })).toThrow(/app/);
    expect(bad({ repo: "o/r", pr: 1, app: "board" }, { url: "https://x" })).toThrow(/one of/);
    expect(bad({ repo: "o/r", pr: 1, app: "board" }, { label: "x" })).toThrow(/callback/);
  });

  it("round-trips the stored label and refuses anything else", () => {
    const target = { repo: "o/r.js", pr: 7, app: "board", sha: "b".repeat(64) };
    expect(parseApproveLabel(approveLabel(target))).toEqual(target);
    expect(parseApproveLabel("approve-deploy")).toBeUndefined();
    expect(parseApproveLabel(`approve:board:o/r#7@${"z".repeat(40)}`)).toBeUndefined();
  });
});
