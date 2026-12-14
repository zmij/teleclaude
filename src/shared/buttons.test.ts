import { describe, expect, it } from "vitest";
import { approveLabel, parseApproveLabel, parseButtons } from "./buttons.js";

describe("Approve buttons", () => {
  it("are not a send's buttons: the GitHub extension posts them", () => {
    expect(() =>
      parseButtons([[{ text: "A", approve: { repo: "o/r", pr: 1, app: "board" } }]]),
    ).toThrow(/post_approve/);
  });

  it("round-trips the stored label and refuses anything else", () => {
    const target = { repo: "o/r.js", pr: 7, app: "board", sha: "b".repeat(64) };
    expect(parseApproveLabel(approveLabel(target))).toEqual(target);
    expect(parseApproveLabel("approve-deploy")).toBeUndefined();
    expect(parseApproveLabel(`approve:board:o/r#7@${"z".repeat(40)}`)).toBeUndefined();
  });
});
