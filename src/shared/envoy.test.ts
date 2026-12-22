import { describe, expect, it } from "vitest";
import {
  accountFiles,
  addAccountToEnvoyFile,
  envoyLine,
  envoyPaths,
  envoyRuntimePaths,
  mergeAccountInEnvoyFile,
  parseEnvoyFile,
  parseEnvoyReply,
  parseEnvoyRequest,
  removeAccountFromEnvoyFile,
  renameAccountInEnvoyFile,
  unknownEnvoyRequestOf,
} from "./envoy.js";

describe("envoy.yaml", () => {
  it("reads accounts with their api_id and bots, warning of unknown keys", () => {
    const file = parseEnvoyFile(
      "accounts:\n  personal:\n    api-id: 1234567\n    bots: [my_bot, test:other_bot]\n    colour: red\nextra: 1\n",
      "envoy.yaml",
    );
    expect([...file.accounts.values()]).toEqual([
      { name: "personal", apiId: 1234567, bots: ["my_bot", "test:other_bot"] },
    ]);
    expect(file.warnings).toEqual([
      "envoy.yaml: unknown key extra, ignored",
      "envoy.yaml: unknown key accounts.personal.colour, ignored",
    ]);
  });

  it("takes an empty file as no accounts", () => {
    expect(parseEnvoyFile("", "envoy.yaml").accounts.size).toBe(0);
  });

  it("refuses a bad name, api_id or bot, and a bot two accounts serve", () => {
    expect(() => parseEnvoyFile("accounts:\n  ../x:\n    api-id: 1\n", "f")).toThrow(
      /not an account name/,
    );
    expect(() => parseEnvoyFile("accounts:\n  a:\n    api-id: abc\n", "f")).toThrow(/api-id/);
    expect(() => parseEnvoyFile("accounts:\n  a:\n    api-id: 1\n    bots: [1]\n", "f")).toThrow(
      /not a bot's name/,
    );
    expect(() =>
      parseEnvoyFile(
        "accounts:\n  a:\n    api-id: 1\n    bots: [b]\n  c:\n    api-id: 2\n    bots: [b]\n",
        "f",
      ),
    ).toThrow(/served by account a already/);
  });
});

describe("the envoy's paths", () => {
  it("keeps its files next to the central config, its socket in the runtime folder", () => {
    const paths = envoyPaths("/home/me", {});
    expect(paths).toEqual({
      file: "/home/me/.config/teleclaude/envoy.yaml",
      dir: "/home/me/.config/teleclaude/envoy",
    });
    expect(envoyPaths("/home/me", { XDG_CONFIG_HOME: "/cfg" }).file).toBe(
      "/cfg/teleclaude/envoy.yaml",
    );
    expect(accountFiles(paths, "personal")).toEqual({
      dir: "/home/me/.config/teleclaude/envoy/personal",
      apiHash: "/home/me/.config/teleclaude/envoy/personal/api-hash",
      database: "/home/me/.config/teleclaude/envoy/personal/session.sqlite",
      audit: "/home/me/.config/teleclaude/envoy/personal/audit.jsonl",
    });
    expect(envoyRuntimePaths("/run/user/1/teleclaude").socket).toBe(
      "/run/user/1/teleclaude/envoy.sock",
    );
  });
});

describe("the envoy's protocol", () => {
  it("parses its requests, with their trace context", () => {
    const traceparent = "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01";
    expect(
      parseEnvoyRequest({
        id: 1,
        type: "login-start",
        login: "abc",
        account: "personal",
        method: "qr",
        traceparent,
      }),
    ).toEqual({
      id: 1,
      type: "login-start",
      login: "abc",
      account: "personal",
      method: "qr",
      traceparent,
    });
    expect(
      parseEnvoyRequest({ id: 2, type: "login-answer", login: "abc", answer: "12345" }),
    ).toEqual({ id: 2, type: "login-answer", login: "abc", answer: "12345" });
    expect(
      parseEnvoyRequest({ id: 3, type: "login-start", login: "a", account: "x", method: "sms" }),
    ).toBe(undefined);
    expect(parseEnvoyRequest({ id: 4, type: "logout", account: "../x" })).toBe(undefined);
    expect(parseEnvoyRequest({ id: 5, type: "login-answer", login: "a", answer: "a\nb" })).toBe(
      undefined,
    );
  });

  it("answers a newer client's request with its id", () => {
    expect(unknownEnvoyRequestOf({ id: 7, type: "history" })).toEqual({ id: 7, type: "history" });
    expect(unknownEnvoyRequestOf({ id: 7, type: "status" })).toBe(undefined);
  });

  it("parses its replies back as written", () => {
    const replies = [
      { id: 1, ok: true, type: "version", version: "1.0.0" },
      {
        id: 2,
        ok: true,
        type: "status",
        version: "1.0.0",
        library: "not installed",
        accounts: [
          {
            name: "personal",
            apiId: 1,
            bots: ["b"],
            state: "flood-wait",
            until: 5,
            userId: 42,
            links: [{ bot: "b", state: "refused", reason: "no" }],
          },
        ],
        warnings: ["w"],
      },
      {
        id: 3,
        ok: true,
        type: "login-step",
        login: "l",
        step: { kind: "qr", url: "tg://x", expires: 1 },
      },
      {
        id: 4,
        ok: true,
        type: "login-step",
        login: "l",
        step: { kind: "ask", ask: "code", hint: "app" },
      },
      { id: 5, ok: true, type: "logged-out", account: "personal" },
      { id: 6, ok: false, error: "no" },
    ];
    for (const reply of replies) {
      expect(parseEnvoyReply(JSON.parse(envoyLine(reply as never)))).toEqual(reply);
    }
    expect(
      parseEnvoyReply({
        id: 1,
        ok: true,
        type: "status",
        version: "1",
        accounts: [{}],
        warnings: [],
      }),
    ).toBe(undefined);
  });
});

describe("envoy.yaml, written back", () => {
  // As a person keeps it: padded flow lists, aligned comments, comments on keys, a folded text.
  const ENVOY = `# my accounts
accounts:
  personal:                  # the phone's
    api-id: 12345
    bots: [ alpha_bot ]      # served
    note: >-
      kept as
      it is.
  work:                      # the laptop's
    api-id: 67890
    bots: [ beta_bot ]
`;
  const changed = (before: string, after: string) => {
    const a = before.split("\n");
    const b = after.split("\n");
    return { removed: a.filter((l) => !b.includes(l)), added: b.filter((l) => !a.includes(l)) };
  };

  it("adds a bot to an account's list, and nothing else", () => {
    const { text } = addAccountToEnvoyFile(ENVOY, "envoy.yaml", {
      account: "personal",
      bot: "gamma_bot",
    });
    expect(changed(ENVOY, text)).toEqual({
      removed: ["    bots: [ alpha_bot ]      # served"],
      added: ["    bots: [ alpha_bot, gamma_bot ]      # served"],
    });
  });

  it("adds an account at the end, the rest as it was", () => {
    const { text } = addAccountToEnvoyFile(ENVOY, "envoy.yaml", {
      account: "third",
      bot: "gamma_bot",
      apiId: 1,
    });
    expect(text.startsWith(ENVOY)).toBe(true);
  });

  it("renames an account's key alone, its comment kept", () => {
    const text = renameAccountInEnvoyFile(ENVOY, "envoy.yaml", "personal", "anna");
    expect(changed(ENVOY, text)).toEqual({
      removed: ["  personal:                  # the phone's"],
      added: ["  anna:                  # the phone's"],
    });
  });

  it("removes an account's lines only, and merges one into another", () => {
    expect(removeAccountFromEnvoyFile(ENVOY, "envoy.yaml", "work")).toBe(
      ENVOY.slice(0, ENVOY.indexOf("  work:")),
    );
    const merged = mergeAccountInEnvoyFile(ENVOY, "envoy.yaml", "work", "personal");
    expect(changed(ENVOY, merged)).toEqual({
      removed: [
        "    bots: [ alpha_bot ]      # served",
        "  work:                      # the laptop's",
        "    api-id: 67890",
        "    bots: [ beta_bot ]",
      ],
      added: ["    bots: [ alpha_bot, beta_bot ]      # served"],
    });
  });
});
