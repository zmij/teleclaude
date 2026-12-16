import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConfigError, parseConfig, resolveBot, withRemoteFromEnv } from "./config.js";
import { type DoctorDeps, runDoctor } from "./doctor.js";
import { parseRequest } from "./protocol.js";
import {
  describeTrusted,
  folderGivesGroup,
  isTrustedUser,
  matchesShareEntry,
  shareDirProblems,
} from "./share.js";

const TOKEN = "111111:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

describe("share: and remote: in the config", () => {
  it("reads a bot's shared socket, group and users", () => {
    const config = parseConfig(
      [
        "telegram:",
        "  tcl:",
        `    api-key: "${TOKEN}"`,
        "    owner-id: 1",
        "    share: { socket: /srv/teleclaude/tcl.sock, group: teleclaude, users: [alice] }",
      ].join("\n"),
    );
    expect(config.bots.get("tcl")?.share).toEqual({
      socket: "/srv/teleclaude/tcl.sock",
      group: "teleclaude",
      users: ["alice"],
    });
  });

  it("refuses a relative socket, a bad group and an empty users list", () => {
    const bot = (share: string) =>
      `telegram:\n  tcl:\n    api-key: "${TOKEN}"\n    owner-id: 1\n    share: ${share}\n`;
    expect(() => parseConfig(bot("{ socket: tcl.sock, group: g }"))).toThrow(ConfigError);
    expect(() => parseConfig(bot("{ socket: /s/tcl.sock, group: 'a b' }"))).toThrow(/group/);
    expect(() => parseConfig(bot("{ socket: /s/tcl.sock, group: g, users: [] }"))).toThrow(/users/);
  });

  it("reads trusted users, who must be among users when users is set", () => {
    const bot = (share: string) =>
      `telegram:\n  tcl:\n    api-key: "${TOKEN}"\n    owner-id: 1\n    share: ${share}\n`;
    expect(
      parseConfig(bot("{ socket: /s/tcl.sock, group: g, trusted: [alice] }")).bots.get("tcl")
        ?.share,
    ).toEqual({ socket: "/s/tcl.sock", group: "g", trusted: ["alice"] });
    expect(() =>
      parseConfig(bot("{ socket: /s/tcl.sock, group: g, users: [bob], trusted: [alice] }")),
    ).toThrow(/trusted users must be among users/);
    expect(() => parseConfig(bot("{ socket: /s/tcl.sock, group: g, trusted: ['a b'] }"))).toThrow(
      /trusted/,
    );
  });

  it("takes user, user@host and * in either part in users and trusted", () => {
    const bot = (share: string) =>
      `telegram:\n  tcl:\n    api-key: "${TOKEN}"\n    owner-id: 1\n    share: ${share}\n`;
    const read = (share: string) => parseConfig(bot(share)).bots.get("tcl")?.share;
    expect(
      read(
        '{ socket: /s/t.sock, group: g, users: [carol, "dave@laptop", "erin@*", "*@lab"], trusted: ["dave@laptop", "*@lab"] }',
      ),
    ).toMatchObject({
      users: ["carol", "dave@laptop", "erin@*", "*@lab"],
      trusted: ["dave@laptop", "*@lab"],
    });
    expect(
      read('{ socket: /s/t.sock, group: g, users: ["dave@*"], trusted: [dave@laptop] }')?.trusted,
    ).toEqual(["dave@laptop"]);
    // A plain trusted user is from any host, which dave@laptop doesn't cover.
    expect(() =>
      read('{ socket: /s/t.sock, group: g, users: ["dave@laptop"], trusted: [dave] }'),
    ).toThrow(/trusted users must be among users/);
    for (const bad of ['"a b"', '"alice@@x"', '"@laptop"', '"alice@"', '"al/ice"']) {
      expect(() => read(`{ socket: /s/t.sock, group: g, users: [${bad}] }`)).toThrow(/users/);
      expect(() => read(`{ socket: /s/t.sock, group: g, trusted: [${bad}] }`)).toThrow(/trusted/);
    }
  });

  it("matches entries: a plain user from any host, hosts ignoring case, * for anything", () => {
    expect(matchesShareEntry("alice", "alice", "anywhere")).toBe(true);
    expect(matchesShareEntry("alice", "alicia", "anywhere")).toBe(false);
    expect(matchesShareEntry("alice@laptop", "alice", "Laptop")).toBe(true);
    expect(matchesShareEntry("alice@laptop", "alice", "desk")).toBe(false);
    expect(matchesShareEntry("alice@*", "alice", "desk")).toBe(true);
    expect(matchesShareEntry("*@laptop", "bob", "laptop")).toBe(true);
    expect(matchesShareEntry("*@*.lab", "bob", "a.lab")).toBe(true);
    expect(matchesShareEntry("*@*.lab", "bob", "alab")).toBe(false);
    expect(matchesShareEntry("*", "anyone", "anywhere")).toBe(true);
    expect(isTrustedUser(["*@lab"], "bob", "lab")).toBe(true);
  });

  it('reads trusted: "*" (or ["*"]) as everyone the share lets in, and refuses "*" among names', () => {
    const bot = (share: string) =>
      `telegram:\n  tcl:\n    api-key: "${TOKEN}"\n    owner-id: 1\n    share: ${share}\n`;
    for (const value of ['"*"', '["*"]']) {
      expect(
        parseConfig(
          bot(`{ socket: /s/tcl.sock, group: g, users: [bob], trusted: ${value} }`),
        ).bots.get("tcl")?.share?.trusted,
      ).toBe("*");
    }
    expect(() =>
      parseConfig(bot('{ socket: /s/tcl.sock, group: g, trusted: ["*", alice] }')),
    ).toThrow(/"\*" or a list/);
    expect(describeTrusted("*")).toBe("everyone the share lets in");
    expect(isTrustedUser("*", "anyone", "box")).toBe(true);
    expect(isTrustedUser(["alice"], "bob", "box")).toBe(false);
  });

  it("reads a remote bot: no token, its switchboard's socket, its runner settings", () => {
    const config = parseConfig(
      [
        "telegram:",
        "  tcl:",
        "    remote: { socket: /srv/teleclaude/tcl.sock }",
        "    runner: { progress: none }",
      ].join("\n"),
    );
    const bot = config.bots.get("tcl");
    expect(bot?.remote).toEqual({ socket: "/srv/teleclaude/tcl.sock" });
    expect(bot?.token.reveal()).toBe("");
    expect(bot?.runner?.progress).toBe("none");
    expect(resolveBot(config, { env: {} }).name).toBe("tcl");
  });

  it("refuses a remote bot with a token, and ignores the owner's settings on it", () => {
    expect(() =>
      parseConfig(
        `telegram:\n  tcl:\n    remote: { socket: /s/t.sock }\n    api-key: "${TOKEN}"\n`,
      ),
    ).toThrow(/no api-key/);
    const config = parseConfig(
      "telegram:\n  tcl:\n    remote: { socket: /s/t.sock }\n    owner-id: 5\n",
    );
    expect(config.warnings).toEqual([expect.stringMatching(/owner-id/)]);
  });

  it("takes a remote bot from TELECLAUDE_SOCKET and TELECLAUDE_BOT, with or without a config", () => {
    const env = { TELECLAUDE_SOCKET: "/srv/teleclaude/x.sock", TELECLAUDE_BOT: "test:x" };
    const alone = withRemoteFromEnv(undefined, env);
    expect(alone.bots.get("test:x")?.remote?.socket).toBe("/srv/teleclaude/x.sock");
    expect(alone.bots.get("test:x")?.fileKey).toBe("test.x");
    expect(() => withRemoteFromEnv(undefined, { TELECLAUDE_SOCKET: "/s.sock" })).toThrow(
      /TELECLAUDE_BOT/,
    );
    expect(() => withRemoteFromEnv(undefined, {})).toThrow(ConfigError);
  });

  it("takes a sandbox profile's socket, or its SSH, from TELECLAUDE_SANDBOX", () => {
    const socket = withRemoteFromEnv(undefined, {
      TELECLAUDE_SOCKET: "/run/teleclaude/p.sock",
      TELECLAUDE_BOT: "mybot",
      TELECLAUDE_SANDBOX: "playground",
    });
    expect(socket.bots.get("mybot")?.remote).toEqual({
      socket: "/run/teleclaude/p.sock",
      sandbox: "playground",
    });
    const ssh = withRemoteFromEnv(undefined, {
      TELECLAUDE_SSH: "me@host",
      TELECLAUDE_BOT: "mybot",
      TELECLAUDE_SANDBOX: "playground",
    });
    expect(ssh.bots.get("mybot")?.remote).toEqual({
      ssh: { destination: "me@host", command: "~/.local/bin/teleclaude" },
      sandbox: "playground",
    });
    // SSH alone is no remote bot: only a sandbox's runner hands it to its sessions.
    expect(() =>
      withRemoteFromEnv(undefined, { TELECLAUDE_SSH: "me@host", TELECLAUDE_BOT: "b" }),
    ).toThrow(ConfigError);
    expect(() =>
      withRemoteFromEnv(undefined, {
        TELECLAUDE_SOCKET: "/s.sock",
        TELECLAUDE_BOT: "b",
        TELECLAUDE_SANDBOX: "Not One",
      }),
    ).toThrow(/TELECLAUDE_SANDBOX/);
  });
});

describe("shareDirProblems", () => {
  const facts = { isDirectory: true, isSymbolicLink: false, uid: 10, gid: 20, mode: 0o3770 };

  it("passes the owner's sticky group folder", () => {
    expect(shareDirProblems(facts, 10, 20)).toEqual([]);
  });

  it("names every problem", () => {
    expect(shareDirProblems({ ...facts, uid: 11, gid: 21, mode: 0o755 }, 10, 20)).toEqual([
      expect.stringMatching(/another user/),
      expect.stringMatching(/another group/),
      expect.stringMatching(/g\+rwx/),
      expect.stringMatching(/o-rwx/),
      expect.stringMatching(/sticky/),
    ]);
    expect(shareDirProblems({ ...facts, isSymbolicLink: true }, 10, 20)).toEqual([
      "is not a folder",
    ]);
  });

  it("names what it found and what it expected for the owner and the group", () => {
    expect(
      shareDirProblems({ ...facts, uid: 11, gid: 21 }, 10, 20, {
        group: "teleclaude",
        foundGroup: "zmij",
      }),
    ).toEqual([
      "belongs to another user (uid 11, not the switchboard's uid 10; the switchboard's user must own it)",
      "belongs to another group (zmij (21), not teleclaude (20))",
    ]);
    expect(shareDirProblems({ ...facts, gid: 21 }, 10, 20)).toEqual([
      "belongs to another group (gid 21, not gid 20)",
    ]);
  });
});

describe("folderGivesGroup", () => {
  const facts = { isDirectory: true, isSymbolicLink: false, uid: 10, gid: 20, mode: 0o3770 };

  it("holds for the owner's folder setgid to the group, and nothing else", () => {
    expect(folderGivesGroup(facts, 10, 20)).toBe(true);
    expect(folderGivesGroup({ ...facts, mode: 0o1770 }, 10, 20)).toBe(false);
    expect(folderGivesGroup({ ...facts, gid: 21 }, 10, 20)).toBe(false);
    expect(folderGivesGroup({ ...facts, uid: 11 }, 10, 20)).toBe(false);
    expect(folderGivesGroup({ ...facts, isSymbolicLink: true }, 10, 20)).toBe(false);
  });
});

describe("the contents requests", () => {
  it("reads uploads, fetches and downloads as contents", () => {
    expect(
      parseRequest({ id: 1, type: "upload", sessionId: "s", name: "a.png", data: "aGk=" }),
    ).toMatchObject({ type: "upload", name: "a.png" });
    expect(() => parseRequest({ id: 1, type: "upload", sessionId: "s", data: "aGk=" })).toThrow(
      /names the file/,
    );
    expect(() =>
      parseRequest({ id: 1, type: "upload", sessionId: "s", name: "../x", data: "aGk=" }),
    ).toThrow();
    expect(() =>
      parseRequest({ id: 1, type: "upload", sessionId: "s", upload: "zz", data: "aGk=" }),
    ).toThrow(/upload id/);
    expect(() =>
      parseRequest({ id: 1, type: "upload", sessionId: "s", name: "a", data: "not base64!" }),
    ).toThrow(/base64/);
    expect(
      parseRequest({ id: 1, type: "fetch", sessionId: "s", transfer: "ab".repeat(16), offset: 0 }),
    ).toMatchObject({ type: "fetch" });
    expect(
      parseRequest({ id: 1, type: "download", sessionId: "s", messageId: 3, contents: true }),
    ).toEqual({ id: 1, type: "download", sessionId: "s", messageId: 3, contents: true });
    expect(() => parseRequest({ id: 1, type: "download", sessionId: "s", messageId: 3 })).toThrow(
      /dir/,
    );
  });

  it("takes a sent file by path or by upload, not both", () => {
    const upload = "cd".repeat(16);
    expect(
      parseRequest({ id: 1, type: "send-media", sessionId: "s", files: [{ upload }] }),
    ).toMatchObject({ files: [{ upload }] });
    expect(() =>
      parseRequest({
        id: 1,
        type: "send-media",
        sessionId: "s",
        files: [{ upload, path: "/x" }],
      }),
    ).toThrow(/either/);
  });
});

describe("doctor on a shared switchboard", () => {
  let dir: string;
  const uid = process.getuid?.() ?? 0;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-share-doctor-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function deps(config: string, overrides: Partial<DoctorDeps>): Promise<DoctorDeps> {
    const file = path.join(dir, "config.yaml");
    await writeFile(file, config);
    await chmod(file, 0o600);
    return {
      configFile: file,
      nodeVersion: "24.1.0",
      pluginRoot: dir,
      build: { version: "0.1.60" },
      runtimeDir: path.join(dir, "run"),
      dataDir: path.join(dir, "data"),
      telemetryDir: () => path.join(dir, "otel"),
      startupLog: path.join(dir, "start.log"),
      ask: async () => undefined,
      transcription: async () => ({ kind: "not-configured" }),
      now: () => 0,
      uid,
      env: {},
      canUseScope: () => false,
      ...overrides,
    };
  }

  it("checks the owner's group, folder and listening switchboard", async () => {
    const shared = path.join(dir, "shared");
    await mkdir(shared);
    await chmod(shared, 0o1770);
    const config = `telegram:\n  tcl:\n    api-key: "${TOKEN}"\n    owner-id: 1\n    share: { socket: ${shared}/tcl.sock, group: tlc }\n`;
    const share = { groupId: async () => process.getgid?.() ?? 0, ownGroups: async () => [] };
    const notMember = await runDoctor(await deps(config, { share }));
    expect(notMember.checks.find((check) => check.name === "share")?.detail).toMatch(/not in tlc/);

    const member = { ...share, ownGroups: async () => [process.getgid?.() ?? 0] };
    const stopped = await runDoctor(await deps(config, { share: member }));
    expect(stopped.checks.find((check) => check.name === "share")).toMatchObject({
      status: "warn",
    });
    const listening = await runDoctor(
      await deps(config, {
        share: member,
        ask: async () => ({
          status: { registered: false, attached: false, sharedSocket: `${shared}/tcl.sock` },
        }),
      }),
    );
    expect(listening.checks.find((check) => check.name === "share")).toMatchObject({
      status: "pass",
    });
  });

  it("takes a folder setgid to the group for the membership (a login from before usermod)", async () => {
    const shared = path.join(dir, "shared");
    await mkdir(shared);
    await chmod(shared, 0o3770);
    const gid = process.getgid?.() ?? 0;
    const config = `telegram:\n  tcl:\n    api-key: "${TOKEN}"\n    owner-id: 1\n    share: { socket: ${shared}/tcl.sock, group: tlc }\n`;
    const result = await runDoctor(
      await deps(config, {
        share: { groupId: async () => gid, ownGroups: async () => [] },
        ask: async () => ({
          status: { registered: false, attached: false, sharedSocket: `${shared}/tcl.sock` },
        }),
      }),
    );
    expect(result.checks.filter((check) => check.name === "share")).toEqual([
      expect.objectContaining({ status: "pass" }),
    ]);
  });

  it("checks a session user's remote bot: reachable, and answering", async () => {
    const config = "telegram:\n  tcl:\n    remote: { socket: /srv/teleclaude/tcl.sock }\n";
    const closed = await runDoctor(
      await deps(config, { share: { canConnect: async () => false } }),
    );
    expect(closed.checks.find((check) => check.name === "remote switchboard")).toMatchObject({
      status: "fail",
    });
    expect(closed.checks.some((check) => check.name === "switchboard")).toBe(false);
    const fine = await runDoctor(
      await deps(config, {
        share: { canConnect: async () => true },
        ask: async () => ({
          status: { registered: false, attached: false, sharedAs: "alice", version: "0.1.60" },
        }),
      }),
    );
    expect(fine.checks.find((check) => check.name === "remote switchboard")?.detail).toMatch(
      /as alice, teleclaude 0\.1\.60/,
    );
  });
});
