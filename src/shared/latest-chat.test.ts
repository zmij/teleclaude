import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { latestChatOf, latestChatPath, readLatestChat, writeLatestChat } from "./latest-chat.js";

let dir: string | undefined;
afterEach(async () => {
  if (dir !== undefined) {
    await rm(dir, { recursive: true, force: true });
  }
});

describe("latest chat", () => {
  it("keeps a session's latest chat in a file of its own", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "latest-chat-"));
    const file = latestChatPath("../../etc/passwd", dir);
    expect(path.dirname(file)).toBe(path.join(dir, "sessions"));
    expect(await readLatestChat(file)).toBeUndefined();
    await writeLatestChat(file, { bot: "b", chatId: -100, threadId: 7 });
    await writeLatestChat(file, { bot: "c", chatId: 5, ephemeral: { userId: 5, id: 3 } });
    expect(await readLatestChat(file)).toEqual({
      bot: "c",
      chatId: 5,
      ephemeral: { userId: 5, id: 3 },
    });
    expect(await readdir(path.join(dir, "sessions"))).toEqual([path.basename(file)]);
    expect(latestChatPath("s1", dir)).not.toBe(latestChatPath("s2", dir));
  });

  it("takes only what is sound", () => {
    expect(latestChatOf({ bot: "", chatId: 1 })).toBeUndefined();
    expect(latestChatOf({ bot: "b", chatId: "1" })).toBeUndefined();
    expect(latestChatOf([])).toBeUndefined();
    expect(latestChatOf({ bot: "b", chatId: 1, threadId: 1.5, ephemeral: { userId: 1 } })).toEqual({
      bot: "b",
      chatId: 1,
    });
  });
});
