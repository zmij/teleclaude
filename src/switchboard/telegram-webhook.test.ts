import { describe, expect, it, vi } from "vitest";
import type { EndpointRequest } from "../extension-sdk/index.js";
import { Secret } from "../shared/config.js";
import { HttpRoutes, routeProblem } from "./http-routes.js";
import type { TgMessage } from "./routing.js";
import { type PollingEnd, Telegram, type WebhookUpdate } from "./telegram.js";
import {
  newWebhookSecret,
  parseWebhookInfo,
  parseWebhookUpdate,
  SECRET_HEADER,
  secretMatches,
  telegramWebhookRoute,
  telegramWebhookUrl,
} from "./telegram-webhook.js";

const SECRET = "s".repeat(43);

function post(headers: Record<string, string | undefined>, body: string): EndpointRequest {
  return {
    method: "POST",
    path: "/webhooks/telegram",
    query: new URLSearchParams(),
    headers,
    body: Buffer.from(body),
  };
}

describe("the Telegram webhook route", () => {
  const update = JSON.stringify({ update_id: 7, message: { message_id: 1 } });

  it("hands over an update with the secret, answered at once", async () => {
    const taken: WebhookUpdate[] = [];
    const route = telegramWebhookRoute({
      secret: new Secret(SECRET),
      take: (u) => {
        taken.push(u);
        return true;
      },
    });
    expect(route.path).toBe("/webhooks/telegram");
    expect(route.methods).toEqual(["POST"]);
    const answer = await route.handle(post({ [SECRET_HEADER]: SECRET }, update));
    expect(answer.status).toBe(200);
    expect(taken).toEqual([{ update_id: 7, message: { message_id: 1 } }]);
  });

  it("refuses a request without the secret, or with another, before reading the body", async () => {
    const take = vi.fn(() => true);
    const refused: string[] = [];
    const route = telegramWebhookRoute({
      secret: new Secret(SECRET),
      take,
      refused: (why) => refused.push(why),
    });
    for (const header of [undefined, "", "t".repeat(43), `${SECRET}x`, SECRET.slice(1)]) {
      const answer = await route.handle(post({ [SECRET_HEADER]: header }, update));
      expect(answer.status).toBe(401);
      // The answer never echoes the secret.
      expect(answer.body ?? "").not.toContain(SECRET);
    }
    expect(take).not.toHaveBeenCalled();
    expect(refused).toEqual(["secret", "secret", "secret", "secret", "secret"]);
  });

  it("refuses a body that is not an update", async () => {
    const take = vi.fn(() => true);
    const route = telegramWebhookRoute({ secret: new Secret(SECRET), take });
    for (const body of ["", "nope", "[]", "{}", '{"update_id":"7"}', '{"update_id":-1}']) {
      expect((await route.handle(post({ [SECRET_HEADER]: SECRET }, body))).status).toBe(400);
    }
    expect(take).not.toHaveBeenCalled();
  });

  it("answers 503 while updates aren't taken, so Telegram retries", async () => {
    const route = telegramWebhookRoute({ secret: new Secret(SECRET), take: () => false });
    expect((await route.handle(post({ [SECRET_HEADER]: SECRET }, update))).status).toBe(503);
  });

  it("is the core's: an extension may not register the path", () => {
    expect(routeProblem("/webhooks/telegram", { extension: "x" })).toMatch(/teleclaude's own/);
    expect(routeProblem("/webhooks/telegram", "core")).toBeUndefined();
    const routes = new HttpRoutes();
    routes.register("core", telegramWebhookRoute({ secret: new Secret(SECRET), take: () => true }));
    expect(routes.match("/webhooks/telegram")?.path).toBe("/webhooks/telegram");
  });
});

describe("webhook helpers", () => {
  it("makes a fresh secret Telegram accepts, each time", () => {
    const a = newWebhookSecret();
    const b = newWebhookSecret();
    expect(a.reveal()).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a.reveal()).not.toBe(b.reveal());
    expect(String(a)).toBe("[redacted]");
    expect(JSON.stringify({ a })).not.toContain(a.reveal());
  });

  it("compares the secret whole", () => {
    const secret = new Secret(SECRET);
    expect(secretMatches(secret, SECRET)).toBe(true);
    expect(secretMatches(secret, undefined)).toBe(false);
    expect(secretMatches(secret, SECRET.toUpperCase())).toBe(false);
    expect(secretMatches(secret, SECRET.slice(0, 10))).toBe(false);
  });

  it("puts the path under the public URL", () => {
    expect(telegramWebhookUrl("https://example.com/tlc")).toBe(
      "https://example.com/tlc/webhooks/telegram",
    );
  });

  it("reads updates and webhook info", () => {
    expect(parseWebhookUpdate(Buffer.from('{"update_id":3}'))).toEqual({ update_id: 3 });
    const url = "https://example.com/tlc/webhooks/telegram";
    expect(parseWebhookInfo({ url, pending_update_count: 0 }, url)).toEqual({
      subscribed: true,
      pending: 0,
    });
    expect(
      parseWebhookInfo(
        {
          url: "",
          pending_update_count: 4,
          last_error_date: 1_700_000_000,
          last_error_message: "Wrong response from the webhook: 503 Service Unavailable",
        },
        url,
      ),
    ).toEqual({
      subscribed: false,
      pending: 4,
      lastError: {
        at: 1_700_000_000_000,
        message: "Wrong response from the webhook: 503 Service Unavailable",
      },
    });
    expect(parseWebhookInfo(true, url)).toBeUndefined();
  });
});

/** A Bot API that answers by method; getUpdates waits until polling stops. */
function fakeApi(answers: Record<string, unknown> = {}) {
  const calls: { method: string; body: Record<string, unknown> }[] = [];
  const fetchFake = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const method = url.slice(url.lastIndexOf("/") + 1);
    const body =
      typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    calls.push({ method, body });
    const reply = (value: unknown) =>
      new Response(JSON.stringify(value), { headers: { "content-type": "application/json" } });
    // The long poll waits; grammY's last call on stopping (no timeout) is answered at once.
    if (method === "getUpdates" && body.timeout !== undefined) {
      const signal = init?.signal;
      return new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(new Error("aborted")));
      });
    }
    if (method in answers) {
      return reply(answers[method]);
    }
    if (method === "getUpdates") {
      return reply({ ok: true, result: [] });
    }
    if (method === "getMe") {
      return reply({
        ok: true,
        result: { id: 900, is_bot: true, first_name: "Test", username: "test_bot" },
      });
    }
    return reply({ ok: true, result: true });
  }) as typeof fetch;
  return { calls, fetch: fetchFake };
}

const dmUpdate = (updateId: number, text: string): WebhookUpdate => ({
  update_id: updateId,
  message: {
    message_id: updateId,
    date: 1_700_000_000,
    chat: { id: 42, type: "private", first_name: "Ann" },
    from: { id: 42, is_bot: false, first_name: "Ann" },
    text,
  },
});

describe("Telegram taking updates by webhook", () => {
  const url = "https://example.com/tlc/webhooks/telegram";

  it("subscribes with the secret and the polled update types, and hands updates over in order", async () => {
    const api = fakeApi();
    const lines: string[] = [];
    const telegram = new Telegram(new Secret("1:fake"), (line) => lines.push(line), {
      fetch: api.fetch,
    });
    telegram.setUpdatesSource({ kind: "webhook", url, secret: new Secret(SECRET) });
    const seen: string[] = [];
    const ends: PollingEnd[] = [];
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    telegram.startPolling(
      async (message: TgMessage) => {
        if (message.text === "first") {
          await gate;
        }
        seen.push(message.text ?? "");
      },
      (end) => ends.push(end),
    );
    // Not subscribed yet (deliveries wait for that), but a replayed update is taken.
    expect(telegram.polling).toBe(false);
    const replayed = telegram.handleUpdate(dmUpdate(5, "replayed"));
    expect(replayed).toBeDefined();
    await vi.waitFor(() => expect(telegram.polling).toBe(true));
    expect(await replayed).toBe(true);
    const setWebhook = api.calls.find((call) => call.method === "setWebhook");
    expect(setWebhook?.body).toMatchObject({ url, secret_token: SECRET, max_connections: 1 });
    expect(setWebhook?.body.allowed_updates).toEqual(
      expect.arrayContaining(["message", "callback_query", "message_reaction", "chat_member"]),
    );
    expect(api.calls.some((call) => call.method === "getUpdates")).toBe(false);
    expect(api.calls.some((call) => call.method === "deleteWebhook")).toBe(false);

    const first = telegram.handleUpdate(dmUpdate(10, "first"));
    const second = telegram.handleUpdate(dmUpdate(11, "second"));
    // Delivered again (Telegram didn't see the answer): handled once.
    expect(await telegram.handleUpdate(dmUpdate(10, "first"))).toBe(true);
    // The first holds the second back: one at a time, in order.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(seen).toEqual(["replayed"]);
    release();
    expect(await first).toBe(true);
    expect(await second).toBe(true);
    expect(seen).toEqual(["replayed", "first", "second"]);
    expect(telegram.activity.lastUpdateAt).toBeDefined();

    // Stopping leaves the subscription at Telegram (no deleteWebhook) and ends the run.
    await telegram.stopPolling();
    expect(telegram.polling).toBe(false);
    expect(ends).toEqual([{ kind: "stopped" }]);
    expect(api.calls.some((call) => call.method === "deleteWebhook")).toBe(false);
    expect(telegram.handleUpdate(dmUpdate(12, "late"))).toBeUndefined();
    // The secret is never logged.
    expect(lines.join("\n")).not.toContain(SECRET);
  });

  it("ends as unauthorized when Telegram refuses the token, without the secret in the error", async () => {
    const api = fakeApi({
      setWebhook: { ok: false, error_code: 401, description: "Unauthorized" },
    });
    const telegram = new Telegram(new Secret("1:fake"), () => {}, { fetch: api.fetch });
    telegram.setUpdatesSource({ kind: "webhook", url, secret: new Secret(SECRET) });
    const ends: PollingEnd[] = [];
    telegram.startPolling(
      async () => {},
      (end) => ends.push(end),
    );
    await vi.waitFor(() => expect(ends).toEqual([{ kind: "unauthorized" }]));
    expect(telegram.polling).toBe(false);
    expect(JSON.stringify(telegram.activity)).not.toContain(SECRET);
  });

  it("deletes the webhook before polling again, keeping what is pending", async () => {
    const api = fakeApi();
    const telegram = new Telegram(new Secret("1:fake"), () => {}, { fetch: api.fetch });
    const ends: PollingEnd[] = [];
    telegram.startPolling(
      async () => {},
      (end) => ends.push(end),
    );
    await vi.waitFor(() =>
      expect(api.calls.some((call) => call.method === "getUpdates")).toBe(true),
    );
    const methods = api.calls.map((call) => call.method);
    expect(methods.indexOf("deleteWebhook")).toBeGreaterThanOrEqual(0);
    expect(methods.indexOf("deleteWebhook")).toBeLessThan(methods.indexOf("getUpdates"));
    const deleted = api.calls.find((call) => call.method === "deleteWebhook");
    expect(deleted?.body.drop_pending_updates).not.toBe(true);
    // A replayed update is taken while polling too.
    expect(await telegram.handleUpdate(dmUpdate(1, "x"))).toBe(true);
    await telegram.stopPolling();
    expect(telegram.handleUpdate(dmUpdate(2, "y"))).toBeUndefined();
    await vi.waitFor(() => expect(ends).toEqual([{ kind: "stopped" }]));
  });
});
