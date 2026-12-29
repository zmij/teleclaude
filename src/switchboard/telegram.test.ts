import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Api, GrammyError, HttpError } from "grammy";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Secret } from "../shared/config.js";
import {
  callRaw,
  classifyPollingError,
  clientOptions,
  customEmojiInfo,
  fileDownloadUrl,
  isGoneTopic,
  isMissingThread,
  MAX_MESSAGE_LENGTH,
  PAYLOADLESS_METHODS,
  parseGenerationStopped,
  parseInviteLink,
  reactionTypes,
  splitMessage,
  Telegram,
} from "./telegram.js";

describe("splitMessage", () => {
  it("keeps short messages whole", () => {
    expect(splitMessage("hello")).toEqual(["hello"]);
    expect(splitMessage("")).toEqual([""]);
    expect(splitMessage("x".repeat(MAX_MESSAGE_LENGTH))).toHaveLength(1);
  });

  it("breaks at line ends where possible", () => {
    expect(splitMessage("aaaa\nbbbb\ncc", 10)).toEqual(["aaaa\nbbbb", "cc"]);
  });

  it("falls back to spaces, then to a hard cut", () => {
    expect(splitMessage("aaaa bbbb cc", 10)).toEqual(["aaaa bbbb", "cc"]);
    expect(splitMessage("abcdefghijkl", 5)).toEqual(["abcde", "fghij", "kl"]);
  });

  it("never splits a surrogate pair", () => {
    const parts = splitMessage("abcd🙂efgh", 5);
    expect(parts).toEqual(["abcd", "🙂efg", "h"]);
    expect(parts.join("")).toBe("abcd🙂efgh");
  });

  it("produces parts within the limit for long text", () => {
    const text = Array.from({ length: 2000 }, (_, i) => `line ${i} of the reply`).join("\n");
    const parts = splitMessage(text);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((part) => part.length <= MAX_MESSAGE_LENGTH)).toBe(true);
  });
});

describe("isMissingThread", () => {
  const badRequest = (description: string) =>
    new GrammyError(
      "Call to 'sendMessage' failed!",
      { ok: false, error_code: 400, description },
      "sendMessage",
      {},
    );

  it("recognises a reply to a thread that no longer exists", () => {
    expect(isMissingThread(badRequest("Bad Request: message thread not found"))).toBe(true);
    expect(isMissingThread(badRequest("Bad Request: TOPIC_DELETED topic deleted"))).toBe(true);
  });

  it("does not treat other failures as a missing thread", () => {
    expect(isMissingThread(badRequest("Bad Request: chat not found"))).toBe(false);
    expect(isMissingThread(new Error("message thread not found"))).toBe(false);
  });
});

describe("isGoneTopic", () => {
  const badRequest = (description: string, code = 400) =>
    new GrammyError(
      "Call to 'editForumTopic' failed!",
      { ok: false, error_code: code, description },
      "editForumTopic",
      {},
    );

  it("recognises a rename of a topic that was deleted", () => {
    expect(isGoneTopic(badRequest("Bad Request: TOPIC_ID_INVALID"))).toBe(true);
    expect(isGoneTopic(badRequest("Bad Request: message thread not found"))).toBe(true);
    expect(isGoneTopic(badRequest("Bad Request: TOPIC_DELETED"))).toBe(true);
  });

  it("does not take other refusals for a gone topic", () => {
    expect(isGoneTopic(badRequest("Bad Request: TOPIC_NOT_MODIFIED"))).toBe(false);
    expect(isGoneTopic(badRequest("Bad Request: TOPIC_CLOSED"))).toBe(false);
    expect(isGoneTopic(badRequest("Bad Request: not enough rights to manage topics"))).toBe(false);
    expect(isGoneTopic(badRequest("Too Many Requests: retry after 5", 429))).toBe(false);
    expect(isGoneTopic(new Error("TOPIC_ID_INVALID"))).toBe(false);
  });
});

describe("classifyPollingError", () => {
  const apiError = (code: number) =>
    new GrammyError(
      "Call to 'getUpdates' failed!",
      {
        ok: false,
        error_code: code,
        description: "Conflict: terminated by other getUpdates request",
      },
      "getUpdates",
      {},
    );

  it("recognises a conflict with another poller", () => {
    expect(classifyPollingError(apiError(409))).toEqual({ kind: "conflict" });
  });

  it("recognises a rejected token", () => {
    expect(classifyPollingError(apiError(401))).toEqual({ kind: "unauthorized" });
  });

  it("reports anything else as an error with its message", () => {
    expect(
      classifyPollingError(
        new HttpError("Network request for 'getUpdates' failed!", new Error("x")),
      ),
    ).toEqual({
      kind: "error",
      message: "Network request for 'getUpdates' failed!",
    });
    expect(classifyPollingError("weird")).toEqual({ kind: "error", message: "weird" });
  });
});

describe("reactions", () => {
  it("maps a stored reaction to Telegram's reaction types", () => {
    expect(reactionTypes(undefined)).toEqual([]);
    expect(reactionTypes("👍")).toEqual([{ type: "emoji", emoji: "👍" }]);
    expect(reactionTypes("custom:5355336107963720210")).toEqual([
      { type: "custom_emoji", custom_emoji_id: "5355336107963720210" },
    ]);
  });

  it("reads what a custom emoji is from its sticker", () => {
    expect(
      customEmojiInfo({
        custom_emoji_id: "1",
        emoji: "😛",
        set_name: "CreepyEmoji",
        is_animated: true,
        is_video: false,
      }),
    ).toEqual({ id: "1", emoji: "😛", setName: "CreepyEmoji", format: "animated" });
    expect(customEmojiInfo({ custom_emoji_id: "2", is_video: true })).toEqual({
      id: "2",
      format: "video",
    });
    expect(customEmojiInfo({ emoji: "😛" })).toBeUndefined();
  });
});

describe("Telegram.send", () => {
  it("sends every part silently when asked, the thread fallback too", async () => {
    const bodies: Record<string, unknown>[] = [];
    let next = 100;
    const fetchFake = (async (_input: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      bodies.push(body);
      const json =
        body.message_thread_id === 9
          ? { ok: false, error_code: 400, description: "Bad Request: message thread not found" }
          : { ok: true, result: { message_id: next++, date: 0, chat: { id: 1, type: "private" } } };
      return new Response(JSON.stringify(json), {
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    const telegram = new Telegram(new Secret("1:fake"), () => {}, { fetch: fetchFake });
    const text = `${"a".repeat(MAX_MESSAGE_LENGTH)}\nmore`;

    await telegram.send(1, text, { threadId: 9, silent: true });
    // The first part fails for the thread and goes to the chat; the second follows it there.
    expect(bodies.map((body) => body.message_thread_id)).toEqual([9, undefined, undefined]);
    expect(bodies.every((body) => body.disable_notification === true)).toBe(true);

    bodies.length = 0;
    await telegram.send(1, "loud");
    expect(bodies[0]).not.toHaveProperty("disable_notification");
  });

  /** A fake Bot API that has messages 5 and 6 (a reply to another is sent without the link). */
  const replyingApi = (bodies: Record<string, unknown>[], refuseQuotes = false) =>
    (async (_input: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      bodies.push(body);
      const reply = body.reply_parameters as { message_id: number; quote?: string } | undefined;
      if (reply?.quote !== undefined && refuseQuotes) {
        return new Response(
          JSON.stringify({
            ok: false,
            error_code: 400,
            description: "Bad Request: QUOTE_TEXT_INVALID",
          }),
          { headers: { "content-type": "application/json" } },
        );
      }
      const replied =
        reply !== undefined && [5, 6].includes(reply.message_id)
          ? { reply_to_message: { message_id: reply.message_id, date: 0, chat: { id: -1 } } }
          : {};
      return new Response(
        JSON.stringify({
          ok: true,
          result: { message_id: 100, date: 0, chat: { id: -1, type: "supergroup" }, ...replied },
        }),
        { headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;

  it("replies with the first part only, in the thread, and quotes when asked", async () => {
    const bodies: Record<string, unknown>[] = [];
    const telegram = new Telegram(new Secret("1:fake"), () => {}, {
      fetch: replyingApi(bodies),
    });
    const notes: string[] = [];
    const text = `${"a".repeat(MAX_MESSAGE_LENGTH)}\nmore`;
    await telegram.send(-1, text, {
      threadId: 42,
      replyTo: 5,
      quote: "aaa",
      onReplyFallback: (reason) => notes.push(reason),
    });
    expect(bodies[0]).toMatchObject({
      message_thread_id: 42,
      reply_parameters: { message_id: 5, allow_sending_without_reply: true, quote: "aaa" },
    });
    expect(bodies[1]).toMatchObject({ message_thread_id: 42 });
    expect(bodies[1]).not.toHaveProperty("reply_parameters");
    expect(notes).toEqual([]);
  });

  it("asks Telegram to refuse a strict reply to a gone message", async () => {
    const bodies: Record<string, unknown>[] = [];
    const telegram = new Telegram(new Secret("1:fake"), () => {}, {
      fetch: replyingApi(bodies),
    });
    await telegram.send(-1, "sorry", { replyTo: 5, replyStrict: true });
    expect(bodies[0]).toMatchObject({
      reply_parameters: { message_id: 5, allow_sending_without_reply: false },
    });
  });

  it("sends a reply to a gone message without the link, and says so", async () => {
    const bodies: Record<string, unknown>[] = [];
    const telegram = new Telegram(new Secret("1:fake"), () => {}, {
      fetch: replyingApi(bodies),
    });
    const notes: [string, boolean][] = [];
    const ids = await telegram.send(-1, "hi", {
      replyTo: 77,
      onReplyFallback: (reason, linked) => notes.push([reason, linked]),
    });
    expect(ids).toEqual([100]);
    expect(notes).toEqual([[expect.stringMatching(/message 77 is gone/), false]]);
  });

  it("replies without the quote when Telegram refuses it", async () => {
    const bodies: Record<string, unknown>[] = [];
    const telegram = new Telegram(new Secret("1:fake"), () => {}, {
      fetch: replyingApi(bodies, true),
    });
    const notes: [string, boolean][] = [];
    const ids = await telegram.send(-1, "hi", {
      replyTo: 6,
      quote: "not there",
      onReplyFallback: (reason, linked) => notes.push([reason, linked]),
    });
    expect(ids).toEqual([100]);
    expect(bodies.map((body) => body.reply_parameters)).toEqual([
      { message_id: 6, allow_sending_without_reply: true, quote: "not there" },
      { message_id: 6, allow_sending_without_reply: true },
    ]);
    expect(notes).toEqual([[expect.stringMatching(/refused the quote/), true]]);
  });
});

describe("Telegram.sendMedia", () => {
  it("sends a document album with content detection off, so a .webp stays a file", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "album-"));
    await writeFile(path.join(dir, "a.png"), "png");
    await writeFile(path.join(dir, "b.webp"), "webp");
    const bodies: string[] = [];
    const fetchFake = (async (_input: string | URL | Request, init?: RequestInit) => {
      bodies.push(
        await new Response(init?.body as ConstructorParameters<typeof Response>[0]).text(),
      );
      return new Response(
        JSON.stringify({
          ok: true,
          result: [
            { message_id: 1, date: 0, chat: { id: 1, type: "private" } },
            { message_id: 2, date: 0, chat: { id: 1, type: "private" } },
          ],
        }),
        { headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;
    const telegram = new Telegram(new Secret("1:fake"), () => {}, { fetch: fetchFake });
    const ids = await telegram.sendMedia(
      1,
      [
        { path: path.join(dir, "a.png"), kind: "document" },
        { path: path.join(dir, "b.webp"), kind: "document" },
      ],
      {},
    );
    expect(ids).toEqual([1, 2]);
    const media = /"type":"document"[^\]]*/.exec(bodies[0] ?? "")?.[0] ?? "";
    expect(media.match(/"disable_content_type_detection":true/g)).toHaveLength(2);
    await rm(dir, { recursive: true, force: true });
  });
});

describe("Telegram environments", () => {
  const fakeFetch = (urls: string[]) =>
    (async (input: string | URL | Request) => {
      urls.push(String(input instanceof Request ? input.url : input));
      return new Response(
        JSON.stringify({
          ok: true,
          result: { id: 1, is_bot: true, first_name: "b", username: "b_bot" },
        }),
        { headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;

  it("calls the test server's Bot API for test bots, the production one otherwise", async () => {
    const urls: string[] = [];
    await new Telegram(new Secret("1:fake"), () => {}, {
      environment: "test",
      fetch: fakeFetch(urls),
    }).identify();
    await new Telegram(new Secret("2:fake"), () => {}, { fetch: fakeFetch(urls) }).identify();
    expect(urls).toEqual([
      "https://api.telegram.org/bot1:fake/test/getMe",
      "https://api.telegram.org/bot2:fake/getMe",
    ]);
  });

  it("builds file download URLs per environment", () => {
    expect(fileDownloadUrl("1:t", "photos/a.jpg", "test")).toBe(
      "https://api.telegram.org/file/bot1:t/test/photos/a.jpg",
    );
    expect(fileDownloadUrl("1:t", "photos/a.jpg", "production")).toBe(
      "https://api.telegram.org/file/bot1:t/photos/a.jpg",
    );
    expect(fileDownloadUrl("t_a_k", "photos/a.jpg", "production", "http://127.0.0.1:8481")).toBe(
      "http://127.0.0.1:8481/file/bott_a_k/photos/a.jpg",
    );
    expect(clientOptions("production").client.apiRoot).toBe("https://api.telegram.org");
    expect(clientOptions("production", undefined, "https://r.test").client.apiRoot).toBe(
      "https://r.test",
    );
    expect(clientOptions("test").client.environment).toBe("test");
    expect(clientOptions("production").client.environment).toBe("prod");
  });
});

describe("parseGenerationStopped", () => {
  it("reads a Stop press under a draft, and nothing else", () => {
    expect(
      parseGenerationStopped({
        chat: { id: 7, type: "private" },
        message_thread_id: 9,
        draft_id: 3,
      }),
    ).toEqual({ chatId: 7, threadId: 9, draftId: 3 });
    expect(parseGenerationStopped({ chat: { id: 7 }, draft_id: 3 })).toEqual({
      chatId: 7,
      draftId: 3,
    });
    expect(parseGenerationStopped({ chat: { id: 7 } })).toBeUndefined();
    expect(parseGenerationStopped({ draft_id: 3 })).toBeUndefined();
    expect(parseGenerationStopped("x")).toBeUndefined();
  });
});

describe("parseInviteLink", () => {
  it("reads a ChatInviteLink, keeping the creator of a shortened link", () => {
    expect(
      parseInviteLink({
        invite_link: "https://t.me/+AbC…",
        name: "Friends",
        creator: { id: 5, is_bot: false, first_name: "Mo", last_name: "D", username: "mod" },
        creates_join_request: true,
        is_primary: false,
        is_revoked: false,
      }),
    ).toEqual({
      link: "https://t.me/+AbC…",
      name: "Friends",
      creator: { id: 5, username: "mod", name: "Mo D" },
      approval: true,
    });
    expect(parseInviteLink({ invite_link: "https://t.me/+x", creator: { id: "5" } })).toEqual({
      link: "https://t.me/+x",
    });
    expect(parseInviteLink(undefined)).toBeUndefined();
  });
});

describe("callRaw", () => {
  const recordingFetch = (calls: { url: string; body: string }[]) =>
    (async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({
        url: String(input instanceof Request ? input.url : input),
        body: typeof init?.body === "string" ? init.body : "",
      });
      return new Response(JSON.stringify({ ok: true, result: [] }), {
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

  it("calls payload-less methods without a payload (manage_topics icons)", async () => {
    const calls: { url: string; body: string }[] = [];
    const telegram = new Telegram(new Secret("1:fake"), () => {}, {
      fetch: recordingFetch(calls),
    });
    // Passing {} through used to land in grammY's abort-signal slot and throw.
    await expect(telegram.callApi("getForumTopicIconStickers", {})).resolves.toEqual([]);
    await telegram.callApi("editForumTopic", {
      chat_id: -100,
      message_thread_id: 7,
      icon_custom_emoji_id: "5312536423851630001",
    });
    expect(calls.map((call) => call.url)).toEqual([
      "https://api.telegram.org/bot1:fake/getForumTopicIconStickers",
      "https://api.telegram.org/bot1:fake/editForumTopic",
    ]);
    expect(JSON.parse(calls[1]?.body ?? "{}")).toEqual({
      chat_id: -100,
      message_thread_id: 7,
      icon_custom_emoji_id: "5312536423851630001",
    });
  });

  it("refuses params for a payload-less method", async () => {
    const api = new Api("1:fake", { fetch: recordingFetch([]) });
    await expect(callRaw(api, "getMe", { x: 1 })).rejects.toThrow("takes no parameters");
  });

  it("agrees with grammY on which methods take no payload", () => {
    // grammY binds (method, {}) for payload-less methods and (method) for the
    // rest, so its bound callApi(method, payload, signal) has 1 or 2 parameters left.
    const raw = new Api("1:fake").raw as unknown as Record<string, (...args: unknown[]) => unknown>;
    for (const method of PAYLOADLESS_METHODS) {
      expect(raw[method]?.length, method).toBe(1);
    }
    for (const method of ["getMyCommands", "editForumTopic", "setMySettings", "getChat"]) {
      expect(raw[method]?.length, method).toBe(2);
    }
  });
});

describe("setMySettings", () => {
  /** A Telegram that resets what a setMySettings call leaves out, as a bot was seen to. */
  function resettingTelegram(initial: Record<string, unknown>) {
    let me: Record<string, unknown> = { ...initial };
    const sent: Record<string, unknown>[] = [];
    const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      let result: unknown = true;
      if (url.endsWith("/getMe")) {
        result = { id: 900, is_bot: true, first_name: "Test", username: "test_bot", ...me };
      } else if (url.endsWith("/setMySettings")) {
        const params = JSON.parse(typeof init?.body === "string" ? init.body : "{}");
        sent.push(params);
        me = params;
      }
      return new Response(JSON.stringify({ ok: true, result }), {
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    const telegram = new Telegram(new Secret("1:fake"), () => {}, { fetch: fetcher });
    return { telegram, sent, me: () => me };
  }

  it("keeps inline mode and its placeholder when topics are turned on", async () => {
    const { telegram, sent, me } = resettingTelegram({
      can_join_groups: true,
      can_read_all_group_messages: false,
      supports_inline_queries: true,
      inline_query_placeholder: "find …",
      has_topics_enabled: false,
    });
    await telegram.setMySettings({ inlineFeedback: 10 });
    await telegram.setMySettings({ hasTopics: true });
    expect(sent.at(-1)).toEqual({
      can_join_groups: true,
      can_read_all_group_messages: false,
      supports_inline_queries: true,
      inline_query_placeholder: "find …",
      has_topics_enabled: true,
      // getMe doesn't report it: what the switchboard last set.
      inline_feedback_share_denominator: 10,
    });
    expect(me()).toMatchObject({ supports_inline_queries: true, has_topics_enabled: true });
  });

  it("keeps topics and inline mode when the placeholder and feedback are set", async () => {
    const { telegram, sent } = resettingTelegram({
      supports_inline_queries: true,
      has_topics_enabled: true,
      allows_users_to_create_topics: true,
    });
    await telegram.setMySettings({ inlineQueryPlaceholder: "link …", inlineFeedback: 1 });
    expect(sent.at(-1)).toEqual({
      supports_inline_queries: true,
      has_topics_enabled: true,
      allows_users_to_create_topics: true,
      inline_query_placeholder: "link …",
      inline_feedback_share_denominator: 1,
    });
  });

  it("makes one change at a time, each over the last", async () => {
    const { telegram, me } = resettingTelegram({ supports_inline_queries: false });
    await Promise.all([
      telegram.setMySettings({ supportsInlineQueries: true }),
      telegram.setMySettings({ hasTopics: true }),
    ]);
    expect(me()).toMatchObject({ supports_inline_queries: true, has_topics_enabled: true });
  });
});

describe("Telegram's flood waits", () => {
  it("holds a chat's messages for retry_after without calling Telegram, and tells of it", async () => {
    let now = 1_000_000;
    const calls: string[] = [];
    let flood = true;
    const fetchFake = (async (input: string | URL | Request, init?: RequestInit) => {
      const method = String(input).split("/").at(-1) ?? "";
      const body = JSON.parse(String(init?.body ?? "{}")) as { chat_id?: number };
      calls.push(method);
      const json =
        method === "sendMessage" && body.chat_id === 1 && flood
          ? {
              ok: false,
              error_code: 429,
              description: "Too Many Requests: retry after 14000",
              parameters: { retry_after: 14_000 },
            }
          : method === "sendChatAction"
            ? { ok: true, result: true }
            : { ok: true, result: { message_id: 1, date: 0, chat: { id: 1, type: "private" } } };
      return new Response(JSON.stringify(json), {
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    const telegram = new Telegram(new Secret("1:fake"), () => {}, {
      fetch: fetchFake,
      now: () => now,
      // The gate alone: the chat budget pauses on a hold too (its own tests, below).
      budget: false,
    });
    const holds: unknown[] = [];
    telegram.onFloodHold((hold) => holds.push(hold));

    await expect(telegram.send(1, "hi")).rejects.toMatchObject({ error_code: 429 });
    expect(holds).toEqual([expect.objectContaining({ key: "message:1", retryAfterS: 14_000 })]);
    expect(calls).toEqual(["sendMessage"]);

    // Within the wait: refused here, with the time left, and Telegram is not called.
    now += 4_000_000;
    await expect(telegram.send(1, "again")).rejects.toMatchObject({
      error_code: 429,
      parameters: { retry_after: 10_000 },
    });
    await expect(
      telegram.callApi("editMessageText", { chat_id: 1, message_id: 1, text: "x" }),
    ).rejects.toMatchObject({ error_code: 429 });
    expect(calls).toEqual(["sendMessage"]);
    // "typing…" there, and other chats, go on.
    await telegram.sendTyping(1);
    await telegram.send(2, "elsewhere");
    expect(calls).toEqual(["sendMessage", "sendChatAction", "sendMessage"]);
    expect(holds).toHaveLength(1);

    // Once it lifts, the chat's messages go again.
    flood = false;
    now += 10_000_000;
    await telegram.send(1, "later");
    expect(calls).toEqual(["sendMessage", "sendChatAction", "sendMessage", "sendMessage"]);
  });
});

describe("Telegram's per-chat budget", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** A Telegram over a fake Bot API that records each call, flooding chat 1's messages on demand. */
  const budgeted = () => {
    const calls: { method: string; body: Record<string, unknown> }[] = [];
    const state = { flood: 0 };
    const fetchFake = (async (input: string | URL | Request, init?: RequestInit) => {
      const method = String(input).split("/").at(-1) ?? "";
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      calls.push({ method, body });
      const json =
        method === "sendMessage" && body.chat_id === 1 && state.flood > 0
          ? {
              ok: false,
              error_code: 429,
              description: `Too Many Requests: retry after ${state.flood}`,
              parameters: { retry_after: state.flood },
            }
          : method === "sendChatAction"
            ? { ok: true, result: true }
            : {
                ok: true,
                result: { message_id: 1, date: 0, chat: { id: body.chat_id, type: "private" } },
              };
      return new Response(JSON.stringify(json), {
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    const telegram = new Telegram(new Secret("1:fake"), () => {}, {
      fetch: fetchFake,
      now: () => Date.now(),
      budget: { perMinute: 20, burst: 2 },
    });
    return { telegram, calls, state };
  };

  it("queues a chat's messages over its budget and sends every one, in order", async () => {
    vi.useFakeTimers();
    const { telegram, calls } = budgeted();
    const sends = [1, 2, 3, 4].map((n) => telegram.send(1, `m${n}`));
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toHaveLength(2);
    // "typing…" over the budget: dropped, and the call still succeeds.
    await telegram.sendTyping(1, 5);
    expect(calls.map((c) => c.method)).toEqual(["sendMessage", "sendMessage"]);
    await vi.advanceTimersByTimeAsync(6_000);
    await Promise.all(sends);
    expect(calls.map((c) => c.body.text)).toEqual(["m1", "m2", "m3", "m4"]);
  });

  it("merges a waiting edit's text into the latest, through the API", async () => {
    vi.useFakeTimers();
    const { telegram, calls } = budgeted();
    await telegram.send(1, "a");
    await telegram.send(1, "b");
    const edits = ["one", "two", "three"].map((text) =>
      telegram.callApi("editMessageText", { chat_id: 1, message_id: 1, text }),
    );
    await vi.advanceTimersByTimeAsync(3_000);
    await Promise.all(edits);
    expect(calls.filter((c) => c.method === "editMessageText").map((c) => c.body.text)).toEqual([
      "three",
    ]);
  });

  it("works with the flood gate: a hold fails what waits at once and pauses the chat", async () => {
    vi.useFakeTimers();
    const { telegram, calls, state } = budgeted();
    await telegram.send(1, "a");
    state.flood = 600;
    const refused = telegram.send(1, "b").catch((error: { error_code?: number }) => error);
    // Waits for the budget, then Telegram refuses it: a ten-minute hold.
    const waiting = telegram.send(1, "c").catch((error: { error_code?: number }) => error);
    await vi.advanceTimersByTimeAsync(0);
    expect(await refused).toMatchObject({ error_code: 429 });
    // "c" waited for the budget; the hold sent it on at once, to fail as held, not to Telegram.
    expect(await waiting).toMatchObject({ error_code: 429 });
    expect(calls.map((c) => c.body.text)).toEqual(["a", "b"]);
    expect(telegram.budgetWaiting).toBe(0);
    // "typing…" there is dropped while the chat's bucket is paused; other chats go on.
    await telegram.sendTyping(1);
    await telegram.send(2, "elsewhere");
    expect(calls.map((c) => c.method)).toEqual(["sendMessage", "sendMessage", "sendMessage"]);

    // After the hold, the chat's budget starts again from empty: one call per 3 s.
    state.flood = 0;
    await vi.advanceTimersByTimeAsync(600_000);
    const later = telegram.send(1, "later");
    await vi.advanceTimersByTimeAsync(3_000);
    await later;
    expect(calls.at(-1)?.body.text).toBe("later");
  });
});
