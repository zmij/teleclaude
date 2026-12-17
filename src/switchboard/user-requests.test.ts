import { describe, expect, it } from "vitest";
import {
  defaultRequestText,
  parseUsersShared,
  REMOVE_KEYBOARD,
  requestUsersButton,
  requestUsersKeyboard,
  UserRequests,
} from "./user-requests.js";

describe("the request-users keyboard", () => {
  it("asks for names and usernames by default, one user", () => {
    expect(requestUsersButton(42, {})).toEqual({
      text: "Pick a person",
      request_users: { request_id: 42, request_name: true, request_username: true },
    });
  });

  it("carries the filters, the quantity and a label, and leaves out what is turned off", () => {
    expect(
      requestUsersButton(7, {
        button: "Choose",
        quantity: 5,
        bots: false,
        premium: true,
        name: false,
        username: false,
      }),
    ).toEqual({
      text: "Choose",
      request_users: { request_id: 7, user_is_bot: false, user_is_premium: true, max_quantity: 5 },
    });
    expect(requestUsersButton(8, { bots: true, quantity: 2 }).text).toBe("Pick bots");
  });

  it("is a one-time reply keyboard, a button per row; the removal is Telegram's", () => {
    const keyboard = requestUsersKeyboard([requestUsersButton(1, {}), requestUsersButton(2, {})]);
    expect(keyboard).toMatchObject({ one_time_keyboard: true, resize_keyboard: true });
    expect(keyboard.keyboard.map((row) => row.length)).toEqual([1, 1]);
    expect(REMOVE_KEYBOARD).toEqual({ remove_keyboard: true });
  });

  it("has a default text", () => {
    expect(defaultRequestText({})).toMatch(/a person/);
    expect(defaultRequestText({ quantity: 3 })).toMatch(/the people/);
  });
});

describe("parseUsersShared", () => {
  it("reads the request id and the users, dropping what is not a user", () => {
    expect(
      parseUsersShared({
        request_id: 42,
        users: [
          { user_id: 5, first_name: "Ann", last_name: "Lee", username: "ann", photo: [] },
          { user_id: 6 },
          { user_id: "7" },
          null,
        ],
      }),
    ).toEqual({
      requestId: 42,
      users: [{ id: 5, firstName: "Ann", lastName: "Lee", username: "ann" }, { id: 6 }],
    });
  });

  it("refuses what is not a UsersShared", () => {
    expect(parseUsersShared(undefined)).toBeUndefined();
    expect(parseUsersShared({ users: [] })).toBeUndefined();
    expect(parseUsersShared({ request_id: 1 })).toBeUndefined();
  });
});

describe("UserRequests", () => {
  it("matches an answer to its request in its chat, once", () => {
    let id = 100;
    const requests = new UserRequests<string>({ nextId: () => id++ });
    const [first] = requests.open(5, ["a"]);
    expect(first).toBe(100);
    expect(requests.take(6, 100)).toBeUndefined();
    expect(requests.take(5, 999)).toBeUndefined();
    expect(requests.take(5, 100)).toBe("a");
    expect(requests.take(5, 100)).toBeUndefined();
  });

  it("closes the other buttons of a keyboard with one answer", () => {
    let id = 1;
    const requests = new UserRequests<string>({ nextId: () => id++ });
    expect(requests.open(5, ["dm", "group"])).toEqual([1, 2]);
    expect(requests.take(5, 2)).toBe("group");
    expect(requests.take(5, 1)).toBeUndefined();
    expect(requests.size).toBe(0);
  });

  it("never reuses an open id, and forgets expired and cancelled requests", () => {
    const ids = [3, 3, 4, 9];
    let now = 0;
    const requests = new UserRequests<string>({
      nextId: () => ids.shift() ?? 0,
      now: () => now,
      ttlMs: 1000,
    });
    expect(requests.open(5, ["a"])).toEqual([3]);
    expect(requests.open(5, ["b"])).toEqual([4]);
    now = 2000;
    expect(requests.take(5, 3)).toBeUndefined();
    const [cancelled] = requests.open(5, ["c"]);
    requests.cancel([cancelled as number]);
    expect(requests.take(5, 9)).toBeUndefined();
  });
});
