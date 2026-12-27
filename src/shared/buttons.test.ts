import { describe, expect, it } from "vitest";
import { approveLabel, buttonLookFields, parseApproveLabel, parseButtons } from "./buttons.js";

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

describe("a button's icon and style", () => {
  it("are taken on every kind of button", () => {
    const rows = parseButtons([
      [
        { text: "Go", label: "go", toast: "Off", icon: "5368324170671202286", style: "success" },
        { text: "Site", url: "https://example.com", style: "primary" },
        { text: "Copy", copy: "x", icon: "1" },
        { text: "Board", app: "board", style: "danger" },
      ],
    ]);
    expect(rows[0]).toEqual([
      { text: "Go", label: "go", toast: "Off", icon: "5368324170671202286", style: "success" },
      { text: "Site", url: "https://example.com", style: "primary" },
      { text: "Copy", copy: "x", icon: "1" },
      { text: "Board", app: "board", style: "danger" },
    ]);
  });

  it("are refused when they aren't Telegram's", () => {
    expect(() => parseButtons([[{ text: "A", style: "red" }]])).toThrow(
      /style must be danger, success, primary/,
    );
    // A number loses the id's last digits in JSON: it is given as text.
    expect(() => parseButtons([[{ text: "A", icon: 536832417 }]])).toThrow(
      /icon must be a custom emoji's id/,
    );
    expect(() => parseButtons([[{ text: "A", icon: "53683x" }]])).toThrow(/icon/);
    expect(() => parseButtons([[{ text: "A", icon: "1".repeat(21) }]])).toThrow(/icon/);
  });

  it("become Telegram's fields", () => {
    expect(buttonLookFields({ icon: "42", style: "primary" })).toEqual({
      icon_custom_emoji_id: "42",
      style: "primary",
    });
    expect(buttonLookFields({})).toEqual({});
  });
});
