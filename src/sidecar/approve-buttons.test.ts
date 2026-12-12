import { describe, expect, it } from "vitest";
import type { AppRecord } from "./app-store.js";
import {
  ApproveButtons,
  type ApproveButtonsApps,
  CONFIRM_MS,
  watchPostButtons,
} from "./approve-buttons.js";
import type { GithubAnswer } from "./github-proxy.js";
import type { ApproveResult } from "./github-users.js";

const SHA = "c".repeat(40);
const TARGET = { repo: "o/r", pr: 5, app: "board", sha: SHA };

const board = {
  id: "board",
  title: "Board",
  discardedAt: undefined,
  spec: {
    access: "access",
    isolation: "shared",
    routes: { gh: { handler: { type: "github-user", repo: "o/r", notify: "owner" } } },
  },
} as unknown as AppRecord;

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
    github: {
      allows: (repo: string) => repo === "o/r",
      get: async (): Promise<GithubAnswer> => ({
        status: 200,
        headers: {},
        body: Buffer.from(
          JSON.stringify(options.pull ?? { state: "open", head: { sha: SHA.toUpperCase() } }),
        ),
      }),
    },
    githubUsers: {
      approves: options.approves ?? true,
      linkOf: () => options.link,
      approve: async (input) => {
        approvals.push(input);
        return options.approve ?? { ok: true, login: "ann", title: "Fix it" };
      },
    },
    openerAccess: async () => ((options.opens ?? true) ? { access: "access" } : undefined),
    directLink: (_app, param) => `https://t.me/bot?startapp=board__${param}`,
    notifyGithubAction: async (_to, text) => {
      notices.push(text);
    },
  };
  const buttons = new ApproveButtons(
    () => apps,
    () => now,
  );
  return { buttons, approvals, notices, tick: (ms: number) => (now += ms) };
}

describe("ApproveButtons.resolve", () => {
  it("adds the pull request's head, read with the bot's token", async () => {
    const { buttons } = fakes();
    const rows = await buttons.resolve([
      [{ text: "OK" }, { text: "Approve", approve: { repo: "o/r", pr: 5, app: "board" } }],
    ]);
    expect(rows[0]?.[1]).toEqual({ text: "Approve", approve: TARGET });
    expect(rows[0]?.[0]).toEqual({ text: "OK" });
  });

  it("refuses when the bot doesn't approve, the app has no route, or the PR isn't open", async () => {
    const approve = (pr = 5, app = "board", repo = "o/r") => [
      [{ text: "A", approve: { repo, pr, app } }],
    ];
    await expect(fakes({ approves: false }).buttons.resolve(approve())).rejects.toThrow(/actions/);
    await expect(fakes().buttons.resolve(approve(5, "nope"))).rejects.toThrow(/no app/);
    await expect(fakes().buttons.resolve(approve(5, "board", "o/x"))).rejects.toThrow(
      /github-user route/,
    );
    await expect(
      fakes({ pull: { state: "closed", head: { sha: SHA } } }).buttons.resolve(approve()),
    ).rejects.toThrow(/isn't open/);
  });
});

describe("ApproveButtons.press", () => {
  const signedIn = { login: "ann", state: "active" as const };

  it("asks for a second tap, then approves as the presser and tells the route's notify", async () => {
    const { buttons, approvals, notices } = fakes({ link: signedIn });
    const first = await buttons.press({ userId: 7, buttonId: 1, target: TARGET });
    expect(first).toMatchObject({ alert: true, outcome: "armed" });
    expect(first.toast).toMatch(/Tap Approve again within 30 seconds to approve #5 as @ann/);
    expect(approvals).toHaveLength(0);
    const second = await buttons.press({ userId: 7, buttonId: 1, target: TARGET });
    expect(second).toEqual({ toast: "Approved #5 as @ann.", alert: false, outcome: "approved" });
    expect(approvals).toEqual([{ userId: 7, app: "board", repo: "o/r", number: 5, sha: SHA }]);
    expect(notices[0]).toMatch(/ann approved o\/r#5 "Fix it"/);
  });

  it("forgets a first tap after the confirmation window, and per person", async () => {
    const { buttons, approvals, tick } = fakes({ link: signedIn });
    await buttons.press({ userId: 7, buttonId: 1, target: TARGET });
    // Someone else's tap doesn't confirm Ann's.
    expect((await buttons.press({ userId: 8, buttonId: 1, target: TARGET })).toast).toMatch(
      /Tap Approve again/,
    );
    expect(CONFIRM_MS).toBe(30_000);
    tick(CONFIRM_MS + 1);
    expect((await buttons.press({ userId: 7, buttonId: 1, target: TARGET })).toast).toMatch(
      /Tap Approve again/,
    );
    expect(approvals).toHaveLength(0);
  });

  it("sends someone not signed in to the app at that pull request", async () => {
    const out = await fakes().buttons.press({ userId: 7, buttonId: 1, target: TARGET });
    expect(out.toast).toMatch(/Sign in to GitHub in Board/);
    expect(out).toMatchObject({ alert: true, outcome: "sign-in" });
    expect(out.signInLink).toBe("https://t.me/bot?startapp=board__pr-5");
    const expired = await fakes({ link: { login: "ann", state: "expired" } }).buttons.press({
      userId: 7,
      buttonId: 1,
      target: TARGET,
    });
    expect(expired.toast).toMatch(/ran out/);
  });

  it("refuses people who can't open the app, and says why GitHub's checks failed", async () => {
    expect(
      (
        await fakes({ link: signedIn, opens: false }).buttons.press({
          userId: 7,
          buttonId: 1,
          target: TARGET,
        })
      ).toast,
    ).toMatch(/Only people who may open Board/);
    const stale = fakes({ link: signedIn, approve: { ok: false, reason: "stale_head" } });
    await stale.buttons.press({ userId: 7, buttonId: 1, target: TARGET });
    const refused = await stale.buttons.press({ userId: 7, buttonId: 1, target: TARGET });
    expect(refused.toast).toMatch(/changed since this message/);
    expect(refused).toMatchObject({ alert: true, outcome: "refused:stale_head" });
    expect(stale.notices).toHaveLength(0);
  });
});

describe("watchPostButtons", () => {
  const target = { repo: "o/r", pr: 3, app: "board" };

  it("puts the Approve button first and the app's link under it", () => {
    expect(watchPostButtons(target, "https://t.me/bot?startapp=board__pr-3")).toEqual({
      approve: [
        [{ text: "✅ Approve #3", approve: target }],
        [{ text: "Open in app", url: "https://t.me/bot?startapp=board__pr-3" }],
      ],
      linkOnly: [[{ text: "Open in app", url: "https://t.me/bot?startapp=board__pr-3" }]],
    });
  });

  it("has only the Approve button without a direct link", () => {
    expect(watchPostButtons(target, undefined)).toEqual({
      approve: [[{ text: "✅ Approve #3", approve: target }]],
      linkOnly: undefined,
    });
  });
});
