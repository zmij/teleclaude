import { describe, expect, it } from "vitest";
import { describeSharedUser, parseUsersRequestSpec, UsersRequestError } from "./user-requests.js";

describe("parseUsersRequestSpec", () => {
  it("takes every field, and nothing for nothing", () => {
    const spec = {
      text: "Who?",
      button: "Pick",
      quantity: 10,
      bots: true,
      premium: false,
      name: false,
      username: true,
    };
    expect(parseUsersRequestSpec(spec)).toEqual(spec);
    expect(parseUsersRequestSpec(undefined)).toEqual({});
  });

  it("refuses what Telegram would not take", () => {
    expect(() => parseUsersRequestSpec([])).toThrow(UsersRequestError);
    expect(() => parseUsersRequestSpec({ quantity: 1.5 })).toThrow(/quantity/);
    expect(() => parseUsersRequestSpec({ button: "x".repeat(65) })).toThrow(/at most/);
    expect(() => parseUsersRequestSpec({ premium: 1 })).toThrow(/true or false/);
  });
});

describe("describeSharedUser", () => {
  it("names a user as /users does", () => {
    expect(describeSharedUser({ id: 5, firstName: "Ann", username: "ann" })).toBe("Ann (@ann, 5)");
    expect(describeSharedUser({ id: 6 })).toBe("6");
  });
});
