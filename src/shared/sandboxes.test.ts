import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseConfig } from "./config.js";
import { sandboxChats, sandboxRepos, sandboxRoles, sandboxSocketPath } from "./sandboxes.js";

const TOKEN = "111111:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

/** A one-bot config with these lines under the bot (indented four spaces). */
function bot(extra: string): string {
  return `telegram:\n  a:\n    api-key: "${TOKEN}"\n    owner-id: 1000\n${extra}`;
}

const FULL = `    roles:
      dev: { dispatch: first-available }
      bob: { dispatch: first-available, github-app: bob-bot }
    creators:
      2001: { name: Alice, sandbox: playground, instructions: "Alice likes games." }
      2002: { name: Bob, sandbox: playground, repos: [me/bob-stuff], roles: [bob] }
    sandboxes:
      playground:
        chats: [-1001234567890]
        instructions: Be kind.
        repos: [me/shared-projects]
        roles: [dev]
        owner-terminal: true
        plan: main
        model: sonnet
        models: { allow: ["claude-sonnet-*", "claude-haiku-*"], deny: ["claude-haiku-3*"] }
        brief: true
        digest: { at: "20:00", to: dm, max-age: 3d, max-turns: 20 }
        apps: { max: 50, max-size: 20MiB }
      lobby:
        front-desk: true
        chats: [-1001234567890]
        talks-to: [playground]
`;

describe("creators and sandboxes in the config", () => {
  it("parses every profile key, and the creators", () => {
    const sandboxes = parseConfig(bot(FULL)).bots.get("a")?.sandboxes;
    expect(sandboxes).toBeDefined();
    if (sandboxes === undefined) {
      return;
    }
    const playground = sandboxes.profiles.get("playground");
    expect(playground).toEqual({
      name: "playground",
      per: "creator",
      chats: [-1001234567890],
      instructions: { text: "Be kind." },
      repos: ["me/shared-projects"],
      roles: ["dev"],
      talksTo: ["playground"],
      ownerTerminal: true,
      frontDesk: false,
      plan: "main",
      model: "sonnet",
      models: { allow: ["claude-sonnet-*", "claude-haiku-*"], deny: ["claude-haiku-3*"] },
      container: false,
      brief: true,
      digest: { at: "20:00", maxAgeMs: 3 * 24 * 60 * 60_000, maxTurns: 20 },
      apps: { max: 50, maxSize: 20 * 1024 * 1024 },
    });
    expect(sandboxes.profiles.get("lobby")).toMatchObject({
      per: "profile",
      frontDesk: true,
      talksTo: ["playground"],
      ownerTerminal: false,
    });
    expect(sandboxes.creators.get(2001)).toEqual({
      id: 2001,
      name: "Alice",
      sandbox: "playground",
      instructions: { text: "Alice likes games." },
      repos: [],
    });
    if (playground === undefined) {
      return;
    }
    expect([...sandboxChats(sandboxes, playground, 2001)].sort()).toEqual([-1001234567890, 2001]);
    // A per-profile session serves every creator: all their DMs.
    expect([...sandboxChats(sandboxes, playground, undefined)].sort()).toEqual([
      -1001234567890, 2001, 2002,
    ]);
    expect(sandboxRepos(sandboxes, playground, 2002)).toEqual([
      "me/shared-projects",
      "me/bob-stuff",
    ]);
    // A sandbox session holds its creator's roles, then its profile's.
    expect(sandboxes.creators.get(2002)?.roles).toEqual(["bob"]);
    expect(sandboxRoles(sandboxes, playground, 2002)).toEqual(["bob", "dev"]);
    expect(sandboxRoles(sandboxes, playground, 2001)).toEqual(["dev"]);
    const lobby = sandboxes.profiles.get("lobby");
    expect(lobby && sandboxRoles(sandboxes, lobby, undefined)).toEqual(["front-desk"]);
  });

  it("puts each profile's socket in the runtime folder unless it names one", () => {
    const sandboxes = parseConfig(
      bot("    sandboxes:\n      p: {}\n      q: { socket: /run/tc/q.sock }\n"),
    ).bots.get("a")?.sandboxes;
    const p = sandboxes?.profiles.get("p");
    const q = sandboxes?.profiles.get("q");
    expect(p && sandboxSocketPath("a", p, "/run/user/1/teleclaude")).toBe(
      path.join("/run/user/1/teleclaude", "a.sandbox-p.sock"),
    );
    expect(q && sandboxSocketPath("a", q, "/run/user/1/teleclaude")).toBe("/run/tc/q.sock");
  });

  it.each([
    [
      "a creator naming an unknown profile",
      "    creators:\n      2001: { name: Alice, sandbox: nowhere }\n    sandboxes:\n      p: {}\n",
      /no sandbox profile nowhere/,
    ],
    [
      "a creator without profiles at all",
      "    creators:\n      2001: { name: Alice, sandbox: p }\n",
      /no sandbox profile p/,
    ],
    [
      "a creator without a name",
      "    creators:\n      2001: { sandbox: p }\n    sandboxes:\n      p: {}\n",
      /name is required/,
    ],
    [
      "a creator keyed by a name",
      "    creators:\n      alice: { name: Alice, sandbox: p }\n    sandboxes:\n      p: {}\n",
      /keyed by their Telegram user id/,
    ],
    [
      "the owner as a creator",
      "    creators:\n      1000: { name: Me, sandbox: p }\n    sandboxes:\n      p: {}\n",
      /owner needs no creator entry/,
    ],
    [
      "a creator of the front desk's profile",
      "    creators:\n      2001: { name: Alice, sandbox: lobby }\n    sandboxes:\n      lobby: { front-desk: true }\n",
      /hosts the front desk/,
    ],
    [
      "talks-to naming an unknown profile",
      "    sandboxes:\n      p: { talks-to: [q] }\n",
      /talks-to: there is no sandbox profile q/,
    ],
    ["an unknown profile key", "    sandboxes:\n      p: { hats: 3 }\n", /unknown key hats/],
    [
      "github-app on a profile",
      "    sandboxes:\n      p: { github-app: p-bot }\n",
      /github-app is no longer set on sandbox profiles or creators: bind the App to a role \(roles\.<role>\.github-app\)/,
    ],
    [
      "github-app on a creator",
      "    creators:\n      2001: { name: Alice, sandbox: p, github-app: alice-bot }\n    sandboxes:\n      p: {}\n",
      /creators\.2001: github-app is no longer set on sandbox profiles or creators/,
    ],
    [
      "a role the bot doesn't define",
      "    sandboxes:\n      p: { roles: [dev] }\n",
      /p\.roles\[0\]: dev is not a role the bot defines/,
    ],
    [
      "the front desk as a profile's role",
      "    roles:\n      dev: { dispatch: all }\n    sandboxes:\n      p: { roles: [front-desk] }\n",
      /only on a profile with front-desk: true/,
    ],
    ["a bad per", "    sandboxes:\n      p: { per: everyone }\n", /per must be creator or profile/],
    ["a chat that is no id", "    sandboxes:\n      p: { chats: [lobby] }\n", /chat id/],
    ["a repository without an owner", "    sandboxes:\n      p: { repos: [stuff] }\n", /not valid/],
    [
      "a model pattern with spaces",
      '    sandboxes:\n      p: { model: sonnet, models: { allow: ["claude sonnet"] } }\n',
      /not valid/,
    ],
    [
      "a digest to a chat",
      "    sandboxes:\n      p: { digest: { to: -1001234567890 } }\n",
      /only to your topic of each session/,
    ],
    [
      "a digest with no turns",
      "    sandboxes:\n      p: { digest: { max-turns: 0 } }\n",
      /max-turns must be a whole number from 1/,
    ],
    [
      "a digest's age that is no duration",
      "    sandboxes:\n      p: { digest: { max-age: soon } }\n",
      /max-age must be a duration/,
    ],
    [
      "two profiles on one socket",
      "    sandboxes:\n      p: { socket: /run/x.sock }\n      q: { socket: /run/x.sock }\n",
      /uses that socket already/,
    ],
    [
      "a dms.users entry for a creator",
      "    dms:\n      users:\n        2001: { session: other }\n    creators:\n      2001: { name: Alice, sandbox: p }\n    sandboxes:\n      p: {}\n",
      /Alice is a creator; their DM goes to their sandbox/,
    ],
  ])("refuses %s", (_what, extra, error) => {
    expect(() => parseConfig(bot(extra))).toThrow(error);
  });

  it("gives a digest without caps the defaults: seven days, 50 turns, no schedule", () => {
    const profile = parseConfig(bot("    sandboxes:\n      p: { digest: { to: dm } }\n"))
      .bots.get("a")
      ?.sandboxes?.profiles.get("p");
    expect(profile?.digest).toEqual({ maxAgeMs: 7 * 24 * 60 * 60_000, maxTurns: 50 });
  });

  it("is absent when neither is configured", () => {
    expect(parseConfig(bot("")).bots.get("a")?.sandboxes).toBeUndefined();
  });
});
