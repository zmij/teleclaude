import { describe, expect, it } from "vitest";
import { OwnerTopic } from "./owner-topic.js";

const OWNER = 41;

describe("OwnerTopic", () => {
  it("loads the owner's last thread once, then follows the owner's messages", () => {
    let loads = 0;
    const topic = new OwnerTopic(OWNER, () => {
      loads++;
      return 7;
    });
    expect(topic.current()).toBe(7);
    expect(topic.current()).toBe(7);
    expect(loads).toBe(1);
    topic.seen(OWNER, OWNER, 9);
    expect(topic.current()).toBe(9);
    // Someone else, or another chat, doesn't move it.
    topic.seen(OWNER, 99, 3);
    topic.seen(5, OWNER, 3);
    expect(topic.current()).toBe(9);
    topic.seen(OWNER, OWNER, undefined);
    expect(topic.current()).toBeUndefined();
  });

  it("sends without a thread when the store fails", () => {
    const topic = new OwnerTopic(OWNER, () => {
      throw new Error("database is locked");
    });
    expect(topic.resolve(OWNER, undefined)).toBeUndefined();
  });

  it("resolves only the owner's chat, and keeps a given thread", () => {
    const topic = new OwnerTopic(OWNER, () => 7);
    expect(topic.resolve(OWNER, undefined)).toBe(7);
    expect(topic.resolve(OWNER, 3)).toBe(3);
    expect(topic.resolve(-100, undefined)).toBeUndefined();
  });

  it("forgets a topic that is gone, and only that one", () => {
    const topic = new OwnerTopic(OWNER, () => 7);
    topic.gone(3);
    expect(topic.current()).toBe(7);
    topic.gone(7);
    expect(topic.current()).toBeUndefined();
  });
});
