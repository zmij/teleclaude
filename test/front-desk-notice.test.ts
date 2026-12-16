import { describe, expect, it } from "vitest";
import {
  type FrontDeskNotice,
  type ListedSession,
  PendingFrontDeskNotices,
  staleFrontDeskNotice,
} from "../hooks/front-desk-notice.js";

const POC = { session: "id-poc", name: "poc" };
const SELF = { session: "id-self", name: "teleclaude" };

const taken: FrontDeskNotice = {
  front: true,
  note: "Front desk is now teleclaude (poc disconnected).",
  reason: "poc disconnected",
  from: POC,
  to: SELF,
};
const givenUp: FrontDeskNotice = {
  front: false,
  note: "Front desk is now poc (teleclaude was standing in).",
  reason: "teleclaude was standing in",
  from: SELF,
  to: POC,
};

const self = (frontDesk: boolean): ListedSession => ({
  identity: SELF.session,
  frontDesk,
  self: true,
});
const poc = (frontDesk: boolean): ListedSession => ({ identity: POC.session, frontDesk });

describe("a front-desk notice as the session would read it", () => {
  it("that this session holds the role stands while it does", () => {
    expect(staleFrontDeskNotice(taken, [self(true), poc(false)])).toBeUndefined();
  });

  it("that this session holds the role is dropped once the role moved on (poc came back)", () => {
    expect(staleFrontDeskNotice(taken, [poc(true), self(false)])).toBe(
      "this session no longer holds the role",
    );
    expect(staleFrontDeskNotice(taken, [self(false)])).toBe(
      "this session no longer holds the role",
    );
    expect(staleFrontDeskNotice(taken, [])).toBe("this session no longer holds the role");
  });

  it("that this session gave the role up stands while the one it names holds it", () => {
    expect(staleFrontDeskNotice(givenUp, [poc(true), self(false)])).toBeUndefined();
  });

  it("that this session gave the role up is dropped when it holds it again", () => {
    expect(staleFrontDeskNotice(givenUp, [self(true), poc(false)])).toBe(
      "this session holds the role again",
    );
  });

  it("that this session gave the role up is dropped when the one it names no longer holds it", () => {
    const other: ListedSession = { identity: "id-mac", frontDesk: true };
    expect(staleFrontDeskNotice(givenUp, [other, self(false), poc(false)])).toBe(
      "poc no longer holds the role",
    );
    expect(staleFrontDeskNotice(givenUp, [self(false)])).toBe("poc no longer holds the role");
  });

  it("that nobody holds the role stands until one does", () => {
    const none: FrontDeskNotice = { front: false, note: "No front desk.", from: SELF };
    expect(staleFrontDeskNotice(none, [self(false)])).toBeUndefined();
    expect(staleFrontDeskNotice(none, [poc(true), self(false)])).toBe(
      "a session holds the role now",
    );
  });

  it("goes as it came when the switchboard could not say", () => {
    expect(staleFrontDeskNotice(taken, undefined)).toBeUndefined();
    expect(staleFrontDeskNotice(givenUp, undefined)).toBeUndefined();
  });

  it("that the session gave up a role it was never shown it held is dropped", () => {
    expect(staleFrontDeskNotice(givenUp, [poc(true), self(false)], false)).toBe(
      "this session was not shown it held the role",
    );
    expect(staleFrontDeskNotice(givenUp, [poc(true), self(false)], true)).toBeUndefined();
    expect(staleFrontDeskNotice(taken, [self(true)], false)).toBeUndefined();
  });
});

describe("the front-desk notices waiting for the session to be idle", () => {
  it("keeps the latest per bot, and hands each over once", () => {
    const pending = new PendingFrontDeskNotices();
    pending.add("bot", taken);
    pending.add("other", taken);
    pending.add("bot", givenUp);
    expect(pending.take()).toEqual([
      ["bot", givenUp],
      ["other", taken],
    ]);
    expect(pending.take()).toEqual([]);
  });

  it("remembers what the session was shown, until it leaves the bot", () => {
    const pending = new PendingFrontDeskNotices();
    expect(pending.shown("bot")).toBeUndefined();
    pending.markShown("bot", true);
    expect(pending.shown("bot")).toBe(true);
    pending.add("bot", givenUp);
    pending.drop("bot");
    expect(pending.shown("bot")).toBeUndefined();
    expect(pending.take()).toEqual([]);
  });
});
