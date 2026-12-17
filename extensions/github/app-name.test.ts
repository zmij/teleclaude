import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkAppName, nameFormProblem, slugOf, suggestNames } from "./app-name.js";

/** A fake GitHub: status by path; the requests it got. */
function github(answers: Record<string, { status: number; body?: unknown }>) {
  const requests: { path: string; auth?: string }[] = [];
  const fake = (async (url: URL | string, init?: RequestInit) => {
    const at = new URL(url.toString()).pathname;
    const auth = (init?.headers as Record<string, string> | undefined)?.authorization;
    requests.push({ path: at, ...(auth !== undefined && { auth }) });
    const answer = answers[at];
    if (answer === undefined) {
      return new Response("{}", { status: 404 });
    }
    if (answer.status === 0) {
      throw new TypeError("fetch failed");
    }
    return Response.json(answer.body ?? {}, { status: answer.status });
  }) as typeof fetch;
  return { fetch: fake, requests };
}

describe("the name check", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-app-name-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  const deps = (fake: ReturnType<typeof github>, configured: string[] = []) => ({
    configured: async () => configured,
    keyDir: dir,
    token: async () => "ghp_fake",
    fetch: fake.fetch,
  });

  it("refuses what the form can't take", () => {
    expect(nameFormProblem("")).toMatch(/Name the App/);
    expect(nameFormProblem("a".repeat(35))).toMatch(/at most 34/);
    expect(nameFormProblem("My App")).toMatch(/Lower-case/);
    expect(nameFormProblem("trailing-")).toMatch(/single dashes/);
    expect(nameFormProblem("double--dash")).toMatch(/single dashes/);
    expect(nameFormProblem("a".repeat(34))).toBeUndefined();
  });

  it("refuses a name in the bot's config or a key file under that slug, without asking GitHub", async () => {
    const fake = github({});
    expect(await checkAppName("first", undefined, deps(fake, ["first"]))).toEqual({
      status: "taken",
      reason: "The bot already has a GitHub App named first.",
    });
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "keyed.pem"), "old");
    expect(await checkAppName("keyed", undefined, deps(fake))).toMatchObject({
      status: "taken",
      reason: expect.stringContaining("keyed.pem"),
    });
    expect(fake.requests).toEqual([]);
  });

  it("asks GitHub with the bot's token: a public App or another account's name is taken", async () => {
    const app = github({ "/apps/taken-app": { status: 200, body: { slug: "taken-app" } } });
    expect(await checkAppName("taken-app", "zmij", deps(app))).toMatchObject({ status: "taken" });
    expect(app.requests[0]).toEqual({ path: "/apps/taken-app", auth: "Bearer ghp_fake" });
    const user = github({ "/users/octocat": { status: 200, body: { login: "octocat" } } });
    expect(await checkAppName("octocat", "zmij", deps(user))).toMatchObject({
      status: "taken",
      reason: expect.stringContaining("account's name"),
    });
    // The owner may name the App after their own account.
    expect(await checkAppName("octocat", "OctoCat", deps(user))).toEqual({ status: "free" });
    expect(await checkAppName("free-name", "zmij", deps(github({})))).toEqual({ status: "free" });
  });

  it("asks unauthenticated without a token, and says when it couldn't check", async () => {
    const fake = github({});
    await checkAppName("free-name", undefined, { ...deps(fake), token: async () => undefined });
    expect(fake.requests[0]).toEqual({ path: "/apps/free-name" });
    expect(
      await checkAppName("x-y", undefined, deps(github({ "/apps/x-y": { status: 403 } }))),
    ).toEqual({ status: "unknown", reason: "GitHub answered 403" });
    expect(
      await checkAppName("x-y", undefined, deps(github({ "/apps/x-y": { status: 0 } }))),
    ).toMatchObject({ status: "unknown", reason: expect.stringContaining("couldn't be reached") });
  });

  it("suggests names for the bot, a profile and a creator, without taken ones", () => {
    expect(slugOf("Alpha_Bot")).toBe("alpha-bot");
    expect(suggestNames("alpha_bot", {}, [])).toEqual([
      "alpha-bot-sessions",
      "alpha-bot-sessions-app",
      "alpha-bot-sessions-bot",
    ]);
    expect(suggestNames("alpha_bot", { profile: "playground", creator: "Alice" }, [])[0]).toBe(
      "alpha-bot-playground-alice",
    );
    expect(suggestNames("alpha_bot", {}, ["alpha-bot-sessions"])[0]).toBe("alpha-bot-sessions-app");
    for (const name of suggestNames(
      "a-very-long-bot-name-for-testing",
      { profile: "playground" },
      [],
    )) {
      expect(nameFormProblem(name)).toBeUndefined();
    }
  });
});
