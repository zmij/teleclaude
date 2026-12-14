import { describe, expect, it } from "vitest";
import type { AppInfo, ExtensionStorage } from "../../src/extension-sdk/index.js";
import { ApproveButtons, type ApproveButtonsApps, CONFIRM_MS, KEPT_MS } from "./approve.js";
import { parsePostApprove } from "./index.js";
import type { GithubAnswer } from "./proxy.js";
import type { ApproveResult } from "./users.js";

const SHA = "c".repeat(40);
const TARGET = { repo: "o/r", pr: 5, app: "board", sha: SHA };

const board: AppInfo = {
  id: "board",
  title: "Board",
  isolation: "path",
  discarded: false,
  routes: [{ name: "gh", type: "github-user", params: { repo: "O/R", notify: "owner" } }],
};

function memory(): ExtensionStorage {
  const map = new Map<string, unknown>();
  return {
    get: (key) => map.get(key),
    set: (key, value) => void map.set(key, value),
    delete: (key) => void map.delete(key),
    keys: (prefix = "") => [...map.keys()].filter((key) => key.startsWith(prefix)).sort(),
  };
}

function fakes(
  options: {
    link?: { login: string; state: "active" | "pending" | "expired" };
    approves?: boolean;
    opens?: boolean;
    pull?: unknown;
    approve?: ApproveResult;
  } = {},
) {
  const approvals: unknown[] = [];
  const notices: string[] = [];
  let now = 1_000_000;
  const apps: ApproveButtonsApps = {
    get: (id) => (id === "board" ? board : undefined),
    canOpen: async () => options.opens ?? true,
    directLink: (_app, param) => `https://t.me/bot?startapp=board__${param}`,
    notify: async (_to, text) => {
      notices.push(text);
    },
  };
  const buttons = new ApproveButtons({
    apps,
    proxy: () => ({
      allows: (repo: string) => repo === "o/r",
      get: async (): Promise<GithubAnswer> => ({
        status: 200,
        headers: {},
        body: Buffer.from(
          JSON.stringify(options.pull ?? { state: "open", head: { sha: SHA.toUpperCase() } }),
        ),
      }),
    }),
    users: () => ({
      approves: options.approves ?? true,
      linkOf: () => options.link,
      approve: async (input) => {
        approvals.push(input);
        return options.approve ?? { ok: true, login: "ann", title: "Fix it" };
      },
    }),
    storage: memory(),
    now: () => now,
  });
  return { buttons, approvals, notices, tick: (ms: number) => (now += ms) };
}

describe("ApproveButtons.head", () => {
  it("reads the pull request's head with the bot's token", async () => {
    expect(await fakes().buttons.head({ repo: "o/r", pr: 5, app: "board" })).toBe(SHA);
  });

  it("refuses when the bot doesn't approve, the app has no route, or the PR isn't open", async () => {
    const target = (pr = 5, app = "board", repo = "o/r") => ({ repo, pr, app });
    await expect(fakes({ approves: false }).buttons.head(target())).rejects.toThrow(/actions/);
    await expect(fakes().buttons.head(target(5, "nope"))).rejects.toThrow(/no app/);
    await expect(fakes().buttons.head(target(5, "board", "o/x"))).rejects.toThrow(
      /github-user route/,
    );
    await expect(
      fakes({ pull: { state: "closed", head: { sha: SHA } } }).buttons.head(target()),
    ).rejects.toThrow(/isn't open/);
  });
});

describe("ApproveButtons.remember", () => {
  it("keeps a sent button's target under a short id, for a while", () => {
    const { buttons, tick } = fakes();
    const id = buttons.remember(TARGET);
    expect(Buffer.byteLength(`x:github:a:${id}`)).toBeLessThanOrEqual(64);
    expect(buttons.recall(id)).toEqual(TARGET);
    tick(KEPT_MS + 1);
    expect(buttons.recall(id)).toBeUndefined();
  });
});

describe("ApproveButtons.press", () => {
  const signedIn = { login: "ann", state: "active" as const };

  it("asks for a second tap, then approves as the presser and tells the route's notify", async () => {
    const { buttons, approvals, notices } = fakes({ link: signedIn });
    const first = await buttons.press({ userId: 7, key: "a:1", target: TARGET });
    expect(first).toMatchObject({ alert: true, outcome: "armed" });
    expect(first.toast).toMatch(/Tap Approve again within 30 seconds to approve #5 as @ann/);
    expect(approvals).toHaveLength(0);
    const second = await buttons.press({ userId: 7, key: "a:1", target: TARGET });
    expect(second).toEqual({ toast: "Approved #5 as @ann.", alert: false, outcome: "approved" });
    expect(approvals).toEqual([{ userId: 7, app: "board", repo: "o/r", number: 5, sha: SHA }]);
    expect(notices[0]).toMatch(/ann approved o\/r#5 "Fix it"/);
  });

  it("forgets a first tap after the confirmation window, and per person", async () => {
    const { buttons, approvals, tick } = fakes({ link: signedIn });
    await buttons.press({ userId: 7, key: "a:1", target: TARGET });
    // Someone else's tap doesn't confirm Ann's.
    expect((await buttons.press({ userId: 8, key: "a:1", target: TARGET })).toast).toMatch(
      /Tap Approve again/,
    );
    expect(CONFIRM_MS).toBe(30_000);
    tick(CONFIRM_MS + 1);
    expect((await buttons.press({ userId: 7, key: "a:1", target: TARGET })).toast).toMatch(
      /Tap Approve again/,
    );
    expect(approvals).toHaveLength(0);
  });

  it("sends someone not signed in to the app at that pull request", async () => {
    const out = await fakes().buttons.press({ userId: 7, key: "a:1", target: TARGET });
    expect(out.toast).toMatch(/Sign in to GitHub in Board/);
    expect(out).toMatchObject({ alert: true, outcome: "sign-in" });
    expect(out.signInLink).toBe("https://t.me/bot?startapp=board__pr-5");
    const expired = await fakes({ link: { login: "ann", state: "expired" } }).buttons.press({
      userId: 7,
      key: "a:1",
      target: TARGET,
    });
    expect(expired.toast).toMatch(/ran out/);
  });

  it("refuses people who can't open the app, and says why GitHub's checks failed", async () => {
    expect(
      (
        await fakes({ link: signedIn, opens: false }).buttons.press({
          userId: 7,
          key: "a:1",
          target: TARGET,
        })
      ).toast,
    ).toMatch(/Only people who may open Board/);
    const stale = fakes({ link: signedIn, approve: { ok: false, reason: "stale_head" } });
    await stale.buttons.press({ userId: 7, key: "a:1", target: TARGET });
    const refused = await stale.buttons.press({ userId: 7, key: "a:1", target: TARGET });
    expect(refused.toast).toMatch(/changed since this message/);
    expect(refused).toMatchObject({ alert: true, outcome: "refused:stale_head" });
    expect(stale.notices).toHaveLength(0);
  });
});

describe("post_approve's input", () => {
  const good = { chat_id: -100, text: "PR ready", repo: "Zmij/TeleClaude", pr: 12, app: "board" };

  it("takes a chat, a text and {repo, pr, app}, lower-casing the repository", () => {
    expect(parsePostApprove({ ...good, thread_id: 7, link: false })).toEqual({
      chatId: -100,
      threadId: 7,
      text: "PR ready",
      target: { repo: "zmij/teleclaude", pr: 12, app: "board" },
      link: false,
    });
  });

  it("refuses a head from the request and bad targets", () => {
    expect(parsePostApprove({ ...good, sha: "a".repeat(40) })).toMatch(/sha/);
    expect(parsePostApprove({ ...good, repo: "o" })).toMatch(/repo/);
    expect(parsePostApprove({ ...good, repo: "o/../r" })).toMatch(/repo/);
    expect(parsePostApprove({ ...good, pr: 0 })).toMatch(/pr/);
    expect(parsePostApprove({ ...good, pr: 1.5 })).toMatch(/pr/);
    expect(parsePostApprove({ ...good, app: "Board!" })).toMatch(/app/);
    expect(parsePostApprove({ ...good, chat_id: "x" })).toMatch(/chat_id/);
  });
});
