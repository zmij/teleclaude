import { mkdir, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig, parseConfig } from "../shared/config.js";
import { parseArgs } from "./args.js";
import { join, type ShareDeps, share } from "./share.js";

const TOKEN = "111111:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const uid = process.getuid?.() ?? 0;
const gid = process.getgid?.() ?? 0;

let dir: string;
let lines: string[];

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "teleclaude-share-cli-"));
  lines = [];
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function deps(config: string | undefined, overrides: Partial<ShareDeps> = {}): ShareDeps {
  return {
    configFile: path.join(dir, "config.yaml"),
    loadConfig: async () => (config === undefined ? undefined : parseConfig(config)),
    uid,
    userName: "owner",
    groupId: async () => gid,
    ownGroups: async () => [gid],
    status: async () => undefined,
    out: (line) => lines.push(line),
    ...overrides,
  };
}

describe("teleclaude share", () => {
  it("makes the folder the group's and sticky, then prints the config and the other side's steps", async () => {
    const socket = path.join(dir, "shared", "tcl.sock");
    const config = `telegram:\n  tcl:\n    api-key: "${TOKEN}"\n    owner-id: 1\n`;
    const code = await share({ bot: "tcl", socket, group: "tlc", users: ["alice"] }, deps(config));
    expect(code).toBe(1);
    const info = await stat(path.dirname(socket));
    expect(info.mode & 0o7777).toBe(0o3770);
    const text = lines.join("\n");
    expect(text).toMatch(/Add share: to tcl/);
    expect(text).toMatch(/group: tlc/);
    expect(text).toMatch(/sudo usermod -aG tlc alice/);
    expect(text).toMatch(`teleclaude join tcl --socket ${socket}`);
  });

  it("is done when the config shares the bot and the switchboard listens", async () => {
    const shared = path.join(dir, "shared");
    await mkdir(shared);
    const socket = path.join(shared, "tcl.sock");
    const config = `telegram:\n  tcl:\n    api-key: "${TOKEN}"\n    owner-id: 1\n    share: { socket: ${socket}, group: tlc }\n`;
    const code = await share(
      { bot: "tcl" },
      deps(config, {
        status: async () => ({ registered: false, attached: false, sharedSocket: socket }),
      }),
    );
    expect(code).toBe(0);
    expect(lines.join("\n")).toMatch(/✓ the switchboard listens/);
  });

  it("says why the switchboard's shared socket is not open", async () => {
    const shared = path.join(dir, "shared");
    await mkdir(shared);
    const socket = path.join(shared, "tcl.sock");
    const config = `telegram:\n  tcl:\n    api-key: "${TOKEN}"\n    owner-id: 1\n    share: { socket: ${socket}, group: tlc }\n`;
    const code = await share(
      { bot: "tcl" },
      deps(config, {
        status: async () => ({
          registered: false,
          attached: false,
          sharedSocketError: "share: /srv/x belongs to another group (gid 5, not tlc (6))",
        }),
      }),
    );
    expect(code).toBe(1);
    expect(lines.join("\n")).toMatch(
      /Shared socket not open: share: \/srv\/x belongs to another group \(gid 5, not tlc \(6\)\)\. The switchboard tries again every minute/,
    );
  });

  it("prints the root steps for a missing group, or a user outside it", async () => {
    const config = `telegram:\n  tcl:\n    api-key: "${TOKEN}"\n    owner-id: 1\n`;
    expect(await share({ bot: "tcl" }, deps(config, { groupId: async () => undefined }))).toBe(1);
    expect(lines.join("\n")).toMatch(/sudo groupadd teleclaude/);
    lines = [];
    const plain = { isDirectory: true, isSymbolicLink: false, uid, gid, mode: 0o1770 };
    expect(
      await share(
        { bot: "tcl" },
        deps(config, { ownGroups: async () => [], dirFacts: async () => plain }),
      ),
    ).toBe(1);
    expect(lines.join("\n")).toMatch(/sudo usermod -aG teleclaude owner/);
  });

  it("goes on without the membership when the folder is setgid to the group", async () => {
    const shared = path.join(dir, "shared");
    await mkdir(shared, { mode: 0o3770 });
    const socket = path.join(shared, "tcl.sock");
    const config = `telegram:\n  tcl:\n    api-key: "${TOKEN}"\n    owner-id: 1\n    share: { socket: ${socket}, group: tlc, users: [alice, bob] }\n`;
    const code = await share(
      { bot: "tcl" },
      deps(config, {
        ownGroups: async () => [],
        dirFacts: async () => ({
          isDirectory: true,
          isSymbolicLink: false,
          uid,
          gid,
          mode: 0o3770,
        }),
        status: async () => ({ registered: false, attached: false, sharedSocket: socket }),
      }),
    );
    expect(code).toBe(0);
    const text = lines.join("\n");
    expect(text).toMatch(/is setgid to it, so the socket gets the group anyway/);
    expect(text).not.toMatch(/✗/);
    // usermod takes one login at a time.
    expect(text).toMatch(/for u in alice bob; do sudo usermod -aG tlc "\$u"; done/);
  });
});

describe("teleclaude join", () => {
  it("writes a private config with the remote bot when there is none, then checks the connection", async () => {
    const socket = "/srv/teleclaude/tcl.sock";
    const file = path.join(dir, "conf", "config.yaml");
    const code = await join(
      { bot: "tcl", socket },
      {
        ...deps(undefined, { configFile: file }),
        whoAmI: async () => "alice",
      },
    );
    expect(code).toBe(0);
    expect(((await stat(file)).mode & 0o777).toString(8)).toBe("600");
    const config = await loadConfig(file);
    expect(config.bots.get("tcl")?.remote?.socket).toBe(socket);
    expect(lines.join("\n")).toMatch(/connected as alice/);
    expect(await readFile(file, "utf8")).not.toMatch(/api-key/);
  });

  it("prints the lines to add to a config that exists, and never rewrites it", async () => {
    const config = `telegram:\n  mine:\n    api-key: "${TOKEN}"\n    owner-id: 1\n`;
    const code = await join(
      { bot: "test:tcl", socket: "/srv/t.sock" },
      { ...deps(config), whoAmI: async () => "alice" },
    );
    expect(code).toBe(1);
    expect(lines.join("\n")).toMatch(/telegram-test:\n\s+tcl:\n\s+remote:/);
  });

  it("refuses a socket path too long for a Unix socket", async () => {
    const code = await join(
      { bot: "tcl", socket: `/srv/${"x".repeat(120)}.sock` },
      { ...deps(undefined), whoAmI: async () => "alice" },
    );
    expect(code).toBe(1);
    expect(lines.join("\n")).toMatch(/longer than 100 bytes/);
  });

  it("says when nothing answers, or the switchboard refuses", async () => {
    const config = "telegram:\n  tcl:\n    remote: { socket: /srv/t.sock }\n";
    expect(
      await join(
        { bot: "tcl", socket: "/srv/t.sock" },
        { ...deps(config), whoAmI: async () => undefined },
      ),
    ).toBe(1);
    expect(lines.join("\n")).toMatch(/nothing answers/);
    expect(
      await join(
        { bot: "tcl", socket: "/srv/t.sock" },
        {
          ...deps(config),
          whoAmI: async () => {
            throw new Error("alice is not one of the bot's share.users");
          },
        },
      ),
    ).toBe(1);
    expect(lines.join("\n")).toMatch(/refused/);
  });

  it("writes a bot reached over ssh, with the relay's command when given", async () => {
    const file = path.join(dir, "conf", "config.yaml");
    const code = await join(
      { bot: "tcl", ssh: "alice@box", command: "/opt/tc/teleclaude" },
      {
        ...deps(undefined, { configFile: file }),
        whoAmI: async () => "carol@laptop via ssh",
      },
    );
    expect(code).toBe(0);
    const config = await loadConfig(file);
    expect(config.bots.get("tcl")?.remote).toEqual({
      ssh: { destination: "alice@box", command: "/opt/tc/teleclaude" },
    });
    expect(lines.join("\n")).toMatch(/connected as carol@laptop via ssh/);
  });

  it("refuses an ssh destination that is not [user@]host", async () => {
    const code = await join(
      { bot: "tcl", ssh: "-oProxyCommand=x" },
      { ...deps(undefined), whoAmI: async () => "x" },
    );
    expect(code).toBe(1);
    expect(lines.join("\n")).toMatch(/\[user@\]host/);
  });
});

describe("teleclaude share with users on other hosts", () => {
  it("adds to the group only the logins of this host among users:", async () => {
    const config = `telegram:\n  tcl:\n    api-key: "${TOKEN}"\n    owner-id: 1\n`;
    const socket = path.join(dir, "shared", "tcl.sock");
    await share(
      { bot: "tcl", socket, users: ["alice", "bob@laptop", "carol@box", "*@lab", "dave@*"] },
      deps(config, { hostName: "box" }),
    );
    expect(lines.join("\n")).toMatch(/for u in alice carol; do sudo usermod/);
  });
});

describe("teleclaude share's steps for other hosts", () => {
  it("prints the join --ssh line for this account and host", async () => {
    // Its own socket under the temp folder: the default /srv/teleclaude may not exist here.
    const socket = path.join(dir, "shared", "tcl.sock");
    const config = `telegram:\n  tcl:\n    api-key: "${TOKEN}"\n    owner-id: 1\n`;
    await share({ bot: "tcl", socket }, deps(config, { hostName: "box" }));
    const text = lines.join("\n");
    expect(text).toMatch(/dial in over SSH/);
    expect(text).toMatch("teleclaude join tcl --ssh owner@box");
  });
});

describe("parseArgs for share and join", () => {
  it("reads the bot and options", () => {
    expect(parseArgs(["share", "tcl", "--group=tlc", "--users", "alice, bob"])).toEqual({
      kind: "share",
      share: { bot: "tcl", group: "tlc", users: ["alice", "bob"] },
    });
    expect(parseArgs(["share", "tcl", "--trusted=alice"])).toEqual({
      kind: "share",
      share: { bot: "tcl", trusted: ["alice"] },
    });
    expect(parseArgs(["share", "tcl", "--trusted=*"])).toEqual({
      kind: "share",
      share: { bot: "tcl", trusted: ["*"] },
    });
    expect(parseArgs(["join", "tcl", "--socket", "/srv/t.sock"])).toEqual({
      kind: "join",
      join: { bot: "tcl", socket: "/srv/t.sock" },
    });
    expect(parseArgs(["join", "tcl"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["share"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["join", "tcl", "--group", "x", "--socket", "/s"])).toMatchObject({
      kind: "error",
    });
  });
});
