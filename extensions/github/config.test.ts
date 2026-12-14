import { homedir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import type { GithubWatchConfig } from "../../src/shared/watch.js";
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

  it.each([
    ["no token source", "repos: [zmij/teleclaude]", /needs one o|only one/],
    [
      "two token sources",
      "token-env: GH\ntoken-file: /x\nrepos: [zmij/teleclaude]",
      /needs one o|only one/,
    ],
    ["repositories that aren't a list", "token-env: GH\nrepos: zmij/teleclaude", /repos/],
    ["a bad app name", "app: Not_An_App", /app/],
    ["an empty app list", "app: []", /app/],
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

  it("takes the bot's GitHub Apps from the config's github.apps, in the bot's order", () => {
    const apps = {
      slave: { "app-id": 366444116, key: "~/.config/teleclaude/slave.pem" },
      other: { "app-id": "42", key: "/etc/other.pem" },
      unused: { "app-id": "not checked", key: 7 },
    };
    const parsed = parseGithubSection(
      {
        access: parseYaml("app: [other, slave]"),
        accessAt: PLACE.where,
        apps,
        appsAt: "config: github.apps",
      },
      PLACE,
    );
    // Only the token source is optional: the Apps alone are enough, and repos default to none.
    expect(parsed.access).toEqual({ apps: ["other", "slave"], repos: [] });
    expect(parsed.apps).toEqual([
      { name: "other", appId: "42", keyFile: "/etc/other.pem" },
      {
        name: "slave",
        appId: "366444116",
        keyFile: path.join(homedir(), ".config/teleclaude/slave.pem"),
      },
    ]);
    // A single name is a list of one, next to a token source too.
    expect(
      parseGithubSection(
        { access: { app: "slave", "token-env": "GH" }, accessAt: PLACE.where, apps },
        PLACE,
      ).apps.map((app) => app.name),
    ).toEqual(["slave"]);
  });

  it.each([
    ["an App github.apps lacks", { slave: { "app-id": 1, key: "/k.pem" } }, /names other/],
    ["no github.apps at all", undefined, /names other/],
    ["a bad app-id", { other: { "app-id": "abc", key: "/k.pem" } }, /app-id/],
    ["no key", { other: { "app-id": 1 } }, /key/],
    ["a relative key", { other: { "app-id": 1, key: "k.pem" } }, /absolute/],
    ["an unknown key", { other: { "app-id": 1, key: "/k.pem", secret: "x" } }, /secret/],
  ])("refuses %s, naming the App", (_name, apps, message) => {
    const run = () =>
      parseGithubSection(
        { access: { app: "other" }, accessAt: PLACE.where, apps, appsAt: "config: github.apps" },
        PLACE,
      );
    expect(run).toThrow(message);
    expect(run).toThrow(/github\.apps\.other/);
  });

  const userAuth = (body: string) =>
    parse(`token-env: GH\nrepos: [zmij/teleclaude]\nuser-auth:\n${body}`);

  it("takes user-auth: the GitHub App's client id, its secret's file, a key file and the actions", () => {
    expect(
      userAuth(
        "  client-id: Iv23liFAKEFAKE00\n" +
          "  client-secret-file: ~/.config/teleclaude/gh-app-secret\n" +
          "  key-file: /srv/keys/gh-user-key\n" +
          "  actions: [approve, approve]\n",
      ).access?.userAuth,
    ).toEqual({
      clientId: "Iv23liFAKEFAKE00",
      clientSecretFile: path.join(homedir(), ".config/teleclaude/gh-app-secret"),
      keyFile: "/srv/keys/gh-user-key",
      actions: ["approve"],
    });
    expect(
      userAuth("  client-id: Iv23liFAKEFAKE00\n  client-secret-file: /a\n  key-file: /b\n").access
        ?.userAuth?.actions,
    ).toEqual([]);
  });

  it.each([
    ["no client id", "  client-secret-file: /a\n  key-file: /b\n", /client-id/],
    ["no secret file", "  client-id: Iv23liFAKEFAKE00\n  key-file: /b\n", /client-secret-file/],
    [
      "the same file twice",
      "  client-id: Iv23liFAKEFAKE00\n  client-secret-file: /a\n  key-file: /a\n",
      /different/,
    ],
    [
      "an action that doesn't exist",
      "  client-id: Iv23liFAKEFAKE00\n  client-secret-file: /a\n  key-file: /b\n  actions: [merge]\n",
      /merge/,
    ],
    [
      "a secret in the config",
      "  client-id: Iv23liFAKEFAKE00\n  client-secret: abc\n  client-secret-file: /a\n  key-file: /b\n",
      /unknown client-secret/,
    ],
  ])("refuses user-auth with %s", (_name, body, message) => {
    expect(() => userAuth(body)).toThrow(message);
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
    `token-env: GH\nrepos: [${repos}]\nuser-auth: { client-id: Iv23liFAKEFAKE00, client-secret-file: /a, key-file: /b${actions} }`;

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
