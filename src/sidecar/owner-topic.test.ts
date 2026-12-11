import { describe, expect, it } from "vitest";
import { OwnerTopic, ownerTopicPort } from "./owner-topic.js";
import type { SendOptions, TelegramPort } from "./telegram.js";

const OWNER = 41;

class Port {
  readonly sends: { chatId: number; options: SendOptions }[] = [];
  #secret = "private field";
  async send(chatId: number, _text: string, options: SendOptions = {}) {
    this.sends.push({ chatId, options });
    return [1];
  }
  secret() {
    return this.#secret;
  }
}

function wrapped(load: () => number | undefined) {
  const port = new Port();
  const topic = new OwnerTopic(OWNER, load);
  return { port, topic, telegram: ownerTopicPort(port as unknown as TelegramPort, topic) };
}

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
});

describe("ownerTopicPort", () => {
  it("adds the owner's thread to sends without one, and nothing else", async () => {
    const { port, telegram } = wrapped(() => 7);
    await telegram.send(OWNER, "a");
    await telegram.send(OWNER, "b", { threadId: 3 });
    await telegram.send(-100, "c");
    await telegram.send(OWNER, "d", { ephemeral: { receiverId: OWNER } });
    expect(port.sends.map((s) => s.options.threadId)).toEqual([7, 3, undefined, undefined]);
  });

  it("passes other methods through, bound to the port", () => {
    const { telegram } = wrapped(() => undefined);
    expect((telegram as unknown as Port).secret()).toBe("private field");
  });
});
