import { homedir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import type { GithubWatchConfig } from "../../src/shared/watch.js";
import { hasGithubAccess } from "./access.js";
import { parseGithubSection } from "./config.js";

const PLACE = { where: "config: telegram.a.extensions.github" };

/** The access as written in YAML, parsed by the extension. */
const parse = (yaml: string) =>
  parseGithubSection({ access: parseYaml(yaml), accessAt: PLACE.where }, PLACE);

describe("extensions.github (the GitHub access)", () => {
  it("takes one token source and an allowlist of repositories", () => {
    expect(
      parse("token-file: ~/.config/teleclaude/gh-token\nrepos: [Zmij/TeleClaude, zmij/teleclaude]")
        .access,
    ).toEqual({
      token: { kind: "file", path: path.join(homedir(), ".config/teleclaude/gh-token") },
      apps: [],
      repos: ["zmij/teleclaude"],
    });
    expect(
      parse(
        "token-command: [/usr/local/bin/gh-token, --app]\ntoken-ttl-minutes: 30\nrepos: [zmij/teleclaude]",
      ).access?.token,
    ).toEqual({ kind: "command", argv: ["/usr/local/bin/gh-token", "--app"], ttlMs: 30 * 60_000 });
  });

  it("takes no token and no App: the extension runs with no access yet", () => {
    expect(parse("repos: [zmij/teleclaude]").access).toEqual({
      apps: [],
      repos: ["zmij/teleclaude"],
    });
    // No access written at all: the same, with nothing listed.
    expect(parseGithubSection({}, PLACE).access).toEqual({ apps: [], repos: [] });
    expect(parseGithubSection(undefined, PLACE)).toEqual({
      access: { apps: [], repos: [] },
      apps: [],
    });
  });

  it.each([
    [
      "two token sources",
      "token-env: GH\ntoken-file: /x\nrepos: [zmij/teleclaude]",
      /one of token-env, token-file or token-command, not several/,
    ],
    ["repositories that aren't a list", "token-env: GH\nrepos: zmij/teleclaude", /repos/],
    ["the older app key", "app: slave", /extensions\.github\.apps/],
    ["an empty apps list", "apps: []", /apps/],
    ["apps that aren't a list", "apps: { name: a, app-id: 1, key: /k.pem }", /apps/],
    ["a bad repository", 'token-env: GH\nrepos: ["../x"]', /repos/],
    [
      "a command found on PATH",
      "token-command: gh-token\nrepos: [zmij/teleclaude]",
      /token-command/,
    ],
    [
      "a lifetime without a command",
      "token-env: GH\ntoken-ttl-minutes: 5\nrepos: [zmij/teleclaude]",
      /token-ttl-minutes/,
    ],
    ["an unknown key", "token: abc\ntoken-env: GH\nrepos: [zmij/teleclaude]", /token/],
    ["a relative path", "token-file: gh-token\nrepos: [zmij/teleclaude]", /absolute/],
  ])("refuses %s, naming where", (_name, yaml, message) => {
    expect(() => parse(yaml)).toThrow(message);
    expect(() => parse(yaml)).toThrow(/telegram\.a\.extensions\.github/);
  });

  const APPS =
    "apps:\n" +
    "  - name: teleclaude\n" +
    "    app-id: 6177466\n" +
    "    key: ~/.config/teleclaude/github-app.pem\n" +
    "    client-id: Iv23liFAKEFAKE00\n" +
    "    client-secret-file: ~/.config/teleclaude/gh-app-secret\n" +
    "  - name: slave\n" +
    '    app-id: "366444116"\n' +
    "    key: /etc/slave.pem\n";

  it("takes the bot's GitHub Apps from its apps list, in the order written", () => {
    const parsed = parse(`${APPS}repos: [zmij/teleclaude]`);
    // The Apps alone are enough: no token source.
    expect(parsed.access?.token).toBeUndefined();
    expect(parsed.apps).toEqual([
      {
        name: "teleclaude",
        appId: "6177466",
        keyFile: path.join(homedir(), ".config/teleclaude/github-app.pem"),
        clientId: "Iv23liFAKEFAKE00",
        clientSecretFile: path.join(homedir(), ".config/teleclaude/gh-app-secret"),
      },
      { name: "slave", appId: "366444116", keyFile: "/etc/slave.pem" },
    ]);
    expect(parsed.access?.apps).toEqual(parsed.apps);
    // Next to a personal token too; repos default to none.
    expect(parse(`${APPS}token-env: GH`).access?.repos).toEqual([]);
  });

  it.each([
    ["no name", "apps: [{ app-id: 1, key: /k.pem }]", /name/],
    ["a bad name", "apps: [{ name: Not_An_App, app-id: 1, key: /k.pem }]", /name/],
    [
      "two Apps of one name",
      "apps: [{ name: a, app-id: 1, key: /k.pem }, { name: a, app-id: 2, key: /l.pem }]",
      /two Apps are named a/,
    ],
    ["a bad app-id", "apps: [{ name: a, app-id: abc, key: /k.pem }]", /app-id/],
    [
      "neither a key nor a client id and secret",
      "apps: [{ name: a, app-id: 1 }]",
      /give key \(the App's private key, \.pem\) for installation tokens, or client-id and client-secret-file for a sign-in-only App/,
    ],
    [
      "no key and only a client id",
      "apps: [{ name: a, client-id: Iv23liFAKEFAKE00 }]",
      /go together/,
    ],
    [
      "a key and no app-id",
      "apps: [{ name: a, key: /k.pem, client-id: Iv23liFAKEFAKE00, client-secret-file: /s }]",
      /app-id/,
    ],
    [
      "an empty key",
      "apps: [{ name: a, app-id: 1, key: '', client-id: Iv23liFAKEFAKE00, client-secret-file: /s }]",
      /key must be the path/,
    ],
    [
      "a bad app-id on a sign-in-only App",
      "apps: [{ name: a, app-id: x, client-id: Iv23liFAKEFAKE00, client-secret-file: /s }]",
      /app-id/,
    ],
    ["a relative key", "apps: [{ name: a, app-id: 1, key: k.pem }]", /absolute/],
    ["an unknown key", "apps: [{ name: a, app-id: 1, key: /k.pem, secret: x }]", /secret/],
    [
      "a client id without its secret",
      "apps: [{ name: a, app-id: 1, key: /k.pem, client-id: Iv23liFAKEFAKE00 }]",
      /go together/,
    ],
  ])("refuses an App with %s, naming where", (_name, yaml, message) => {
    expect(() => parse(yaml)).toThrow(message);
    expect(() => parse(yaml)).toThrow(/telegram\.a\.extensions\.github\.apps/);
  });

  it("takes a sign-in-only App: no key, a client id and secret, app-id optional", () => {
    const parsed = parse(
      "apps:\n" +
        "  - name: envoy\n" +
        "    client-id: Iv23liENVOYFAKE0\n" +
        "    client-secret-file: /srv/envoy-secret\n" +
        "  - name: board\n" +
        "    app-id: 77\n" +
        "    client-id: Iv23liBOARDFAKE0\n" +
        "    client-secret-file: /srv/board-secret\n" +
        "repos: [zmij/teleclaude]\n" +
        "user-auth:\n  key-file: /srv/user-key\n",
    );
    expect(parsed.apps).toEqual([
      { name: "envoy", clientId: "Iv23liENVOYFAKE0", clientSecretFile: "/srv/envoy-secret" },
      {
        name: "board",
        appId: "77",
        clientId: "Iv23liBOARDFAKE0",
        clientSecretFile: "/srv/board-secret",
      },
    ]);
    // People sign in through them as through any App with a client id.
    expect(parsed.access.userAuth?.apps.map((app) => app.name)).toEqual(["envoy", "board"]);
    // They give the extension no GitHub access of its own: no key to mint a token with.
    expect(hasGithubAccess(parsed.access)).toBe(false);
    expect(hasGithubAccess(parse(APPS).access)).toBe(true);
  });

  const userAuth = (body: string, apps = APPS) =>
    parse(`${apps}repos: [zmij/teleclaude]\nuser-auth:\n${body}`);

  it("takes user-auth: a key file and the actions; people sign in through the Apps with a client id", () => {
    expect(
      userAuth("  key-file: /srv/keys/gh-user-key\n  actions: [approve, approve]\n").access
        ?.userAuth,
    ).toEqual({
      apps: [
        {
          name: "teleclaude",
          clientId: "Iv23liFAKEFAKE00",
          clientSecretFile: path.join(homedir(), ".config/teleclaude/gh-app-secret"),
        },
      ],
      keyFile: "/srv/keys/gh-user-key",
      actions: ["approve"],
      comments: [],
    });
    expect(userAuth("  key-file: /b\n").access?.userAuth?.actions).toEqual([]);
  });

  it("takes the comments apps may post, as written, once each", () => {
    const auth = userAuth(
      "  key-file: /b\n  actions: [approve, comment]\n  comments: [approve, continue, approve, 'Looks good!']\n",
    ).access?.userAuth;
    expect(auth?.actions).toEqual(["approve", "comment"]);
    expect(auth?.comments).toEqual(["approve", "continue", "Looks good!"]);
    expect(userAuth("  key-file: /b\n  actions: [comment]\n").access?.userAuth?.comments).toEqual(
      [],
    );
  });

  it("still reads the older client-id and client-secret-file in user-auth, as an App of its own", () => {
    const older = parse(
      "token-env: GH\nrepos: [zmij/teleclaude]\nuser-auth:\n" +
        "  client-id: Iv23liOLDOLDOLD0\n  client-secret-file: /a\n  key-file: /b\n",
    );
    expect(older.access?.userAuth?.apps).toEqual([
      { name: "user-auth", clientId: "Iv23liOLDOLDOLD0", clientSecretFile: "/a" },
    ]);
    // The same App written in both places is one.
    expect(
      userAuth(
        "  client-id: Iv23liFAKEFAKE00\n  client-secret-file: /a\n  key-file: /b\n",
      ).access?.userAuth?.apps.map((app) => app.name),
    ).toEqual(["teleclaude"]);
  });

  it.each([
    [
      "no App with a client id",
      "  key-file: /b\n",
      "apps: [{ name: a, app-id: 1, key: /k.pem }]\n",
      /none has them/,
    ],
    ["no key file", "  actions: [approve]\n", APPS, /key-file/],
    [
      "the key file an App's secret is in",
      "  key-file: ~/.config/teleclaude/gh-app-secret\n",
      APPS,
      /differ/,
    ],
    ["an action that doesn't exist", "  key-file: /b\n  actions: [merge]\n", APPS, /merge/],
    ["comments that aren't a list", "  key-file: /b\n  comments: approve\n", APPS, /comments/],
    ["an empty comment", "  key-file: /b\n  comments: ['  ']\n", APPS, /comments/],
    ["a comment that isn't text", "  key-file: /b\n  comments: [{ a: 1 }]\n", APPS, /comments/],
    [
      "a comment too long",
      `  key-file: /b\n  comments: [${"x".repeat(1001)}]\n`,
      APPS,
      /1 to 1000/,
    ],
    [
      "a secret in the config",
      "  client-secret: abc\n  key-file: /b\n",
      APPS,
      /unknown client-secret/,
    ],
    ["the older app key", "  app: teleclaude\n  key-file: /b\n", APPS, /unknown app/],
  ])("refuses user-auth with %s", (_name, body, apps, message) => {
    expect(() => userAuth(body, apps)).toThrow(message);
  });
});

describe("watch.github approve-button", () => {
  const watch = (approve: boolean): GithubWatchConfig => ({
    intervalMs: 5 * 60_000,
    budgetPerHour: 50,
    repos: [
      {
        repo: "zmij/teleclaude",
        route: "deterministic",
        events: ["pr-opened"],
        chat: -100123,
        text: "{icon} {repo}#{number}",
        ...(approve && { approveButton: { app: "github-board" } }),
      },
    ],
  });
  const section = (approve: boolean, access?: string) =>
    parseGithubSection(
      {
        watch: watch(approve),
        ...(access !== undefined && { access: parseYaml(access), accessAt: PLACE.where }),
      },
      PLACE,
    );
  const access = (actions: string, repos = "zmij/teleclaude") =>
    `apps: [{ name: a, app-id: 1, key: /k.pem, client-id: Iv23liFAKEFAKE00, client-secret-file: /a }]\nrepos: [${repos}]\nuser-auth: { key-file: /b${actions} }`;

  it("needs user-auth with actions: [approve] and the repository in repos", () => {
    expect(section(false).watch?.repos).toHaveLength(1);
    expect(() => section(true)).toThrow(/actions: \[approve\]/);
    expect(() => section(true, access(""))).toThrow(/actions: \[approve\]/);
    expect(() => section(true, access(", actions: [approve]", "a/b"))).toThrow(
      /doesn't list zmij\/teleclaude/,
    );
    expect(section(true, access(", actions: [approve]")).watch?.repos[0]?.approveButton).toEqual({
      app: "github-board",
    });
  });
});
