import { describe, expect, it } from "vitest";
import { type AppRequestEvent, MAX_PENDING_PER_APP } from "../shared/apps.js";
import { AppRequests } from "./app-requests.js";

function request(app = "demo"): Omit<AppRequestEvent, "type" | "request" | "deadline"> {
  return {
    app: { id: app, title: app, mount: `/apps/${app}/`, url: "https://x.test/", version: 1 },
    route: "ask",
    handler: "agent",
    mode: "async",
    method: "POST",
    user: { id: 41, access: "owner" },
  };
}

describe("AppRequests", () => {
  it("caps the requests waiting per app", () => {
    const sent: AppRequestEvent[] = [];
    const requests = new AppRequests({
      notify: (event) => sent.push(event) > 0,
      now: () => 1000,
    });
    for (let i = 0; i < MAX_PENDING_PER_APP; i++) {
      expect(requests.open(request(), 1000).ok).toBe(true);
    }
    expect(requests.open(request(), 1000)).toMatchObject({ ok: false, status: 429 });
    expect(requests.open(request("other"), 1000).ok).toBe(true);
    // An answered one no longer counts as waiting.
    requests.answer(sent[0]?.request as string, { status: 200 });
    expect(requests.open(request(), 1000).ok).toBe(true);
  });

  it("answers a sync request's wait with undefined when it stops", async () => {
    const requests = new AppRequests({ notify: () => true, now: () => 1000 });
    const opened = requests.open({ ...request(), mode: "sync" }, 60_000);
    expect(opened.ok).toBe(true);
    requests.stop();
    expect(await (opened as { answer: Promise<unknown> }).answer).toBeUndefined();
    expect(requests.size).toBe(0);
  });

  it("drops a request nobody could take", () => {
    const requests = new AppRequests({ notify: () => false, now: () => 1000 });
    expect(requests.open(request(), 1000)).toMatchObject({ ok: false, status: 503 });
    expect(requests.size).toBe(0);
  });
});
