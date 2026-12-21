import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { askOver, claudeCredentials } from "../runner/custody.js";
import type { CustodianReply } from "../shared/custody.js";
import { custodyPaths } from "../shared/custody.js";
import {
  Custodian,
  type CustodyFiles,
  custodianServer,
  type PathFacts,
  serveCustodian,
} from "./custodian.js";
import { diskCustodyFiles } from "./run.js";

const UID = 1000;
const PATHS = custodyPaths("/home/u", {});
const TOKEN = "sk-ant-oat01-FAKE-TOKEN-FOR-TESTS";
const YAML = `plans:
  sfp:
    provider: claude
    kind: setup-token        # custody/sfp/setup-token
    created: 2026-12-16
  codexy:
    provider: codex
    kind: proxy
`;

/** Custody files in memory: every path the user's own, closed to others, unless a test says. */
function fakeFiles(
  overrides: {
    texts?: Record<string, string | undefined>;
    facts?: Record<string, PathFacts | undefined>;
  } = {},
): CustodyFiles {
  const texts: Record<string, string | undefined> = {
    [PATHS.file]: YAML,
    [`${PATHS.dir}/sfp/setup-token`]: `${TOKEN}\n`,
    ...overrides.texts,
  };
  const facts: Record<string, PathFacts | undefined> = {
    [PATHS.file]: { kind: "file", mode: 0o600, uid: UID },
    [PATHS.dir]: { kind: "dir", mode: 0o700, uid: UID },
    [`${PATHS.dir}/sfp`]: { kind: "dir", mode: 0o700, uid: UID },
    [`${PATHS.dir}/sfp/setup-token`]: { kind: "file", mode: 0o600, uid: UID },
    ...overrides.facts,
  };
  return {
    read: async (file) => texts[file],
    facts: async (file) => facts[file],
    write: async (file, text) => {
      texts[file] = text;
    },
    remove: async (dir) => {
      for (const key of [...Object.keys(texts), ...Object.keys(facts)]) {
        if (key === dir || key.startsWith(`${dir}/`)) {
          delete texts[key];
          delete facts[key];
        }
      }
    },
  };
}

function custodian(files: CustodyFiles, logs: string[] = []): Custodian {
  return new Custodian({
    paths: PATHS,
    files,
    uid: UID,
    version: "1.2.3",
    log: (line) => logs.push(line),
  });
}

describe("Custodian", () => {
  it("gives a Claude plan's token, read from its own file, and logs only the plan's name", async () => {
    const logs: string[] = [];
    const reply = await custodian(fakeFiles(), logs).handle({
      id: 7,
      type: "credentials",
      plan: "sfp",
    });
    expect(reply).toEqual({
      id: 7,
      ok: true,
      type: "credentials",
      plan: "sfp",
      provider: "claude",
      token: TOKEN,
    });
    expect(logs).toEqual(["gave plan sfp's credentials"]);
  });

  it("refuses a plan it doesn't have, a Codex plan, and a missing custody.yaml", async () => {
    const files = fakeFiles();
    expect(await custodian(files).handle({ id: 1, type: "credentials", plan: "nope" })).toEqual({
      id: 1,
      ok: false,
      error: `there is no plan nope in ${PATHS.file} (its plans: sfp, codexy)`,
    });
    expect(await custodian(files).handle({ id: 2, type: "credentials", plan: "codexy" })).toEqual({
      id: 2,
      ok: false,
      error: "plan codexy is a codex plan: not served yet",
    });
    const none = fakeFiles({
      texts: { [PATHS.file]: undefined },
      facts: { [PATHS.file]: undefined },
    });
    expect(await custodian(none).handle({ id: 3, type: "credentials", plan: "sfp" })).toMatchObject(
      {
        ok: false,
        error: expect.stringContaining("there is no"),
      },
    );
  });

  it("refuses a token others could read or swap, never quoting it", async () => {
    const token = `${PATHS.dir}/sfp/setup-token`;
    const cases: [Record<string, PathFacts | undefined>, RegExp][] = [
      [
        { [token]: { kind: "file", mode: 0o644, uid: UID } },
        /setup-token is open to other users \(chmod 600/,
      ],
      [{ [token]: { kind: "link", mode: 0o777, uid: UID } }, /is not a plain file/],
      [{ [token]: { kind: "file", mode: 0o600, uid: 0 } }, /belongs to another user/],
      [{ [token]: undefined }, /there is no .*setup-token/],
      [
        { [`${PATHS.dir}/sfp`]: { kind: "dir", mode: 0o750, uid: UID } },
        /sfp is open to other users \(chmod 700/,
      ],
      [
        { [PATHS.dir]: { kind: "dir", mode: 0o777, uid: UID } },
        /custody can be changed by other users/,
      ],
      [
        { [PATHS.file]: { kind: "file", mode: 0o666, uid: UID } },
        /custody.yaml can be changed by other users/,
      ],
    ];
    for (const [facts, error] of cases) {
      const reply = await custodian(fakeFiles({ facts })).handle({
        id: 1,
        type: "credentials",
        plan: "sfp",
      });
      expect(reply.ok).toBe(false);
      expect(JSON.stringify(reply)).toMatch(error);
      expect(JSON.stringify(reply)).not.toContain(TOKEN);
    }
  });

  it("refuses a token file that holds no single token", async () => {
    for (const text of ["", "  \n", "two words"]) {
      const reply = await custodian(
        fakeFiles({ texts: { [`${PATHS.dir}/sfp/setup-token`]: text } }),
      ).handle({ id: 1, type: "credentials", plan: "sfp" });
      expect(reply).toMatchObject({ ok: false, error: expect.stringContaining("holds no token") });
    }
  });

  it("lists the plans, each ready or what is wrong, without a secret", async () => {
    const reply = await custodian(
      fakeFiles({
        texts: { [PATHS.file]: `${YAML}  spare:\n    provider: claude\n    kind: setup-token\n` },
      }),
    ).handle({ id: 4, type: "plans" });
    expect(reply).toEqual({
      id: 4,
      ok: true,
      type: "plans",
      plans: [
        { name: "sfp", provider: "claude", kind: "setup-token", created: "2026-12-16" },
        {
          name: "codexy",
          provider: "codex",
          kind: "proxy",
          problem: "not served yet (Claude plans, and Codex plans of kind codex-home)",
        },
        {
          name: "spare",
          provider: "claude",
          kind: "setup-token",
          problem: `there is no ${PATHS.dir}/spare`,
        },
      ],
      warnings: [],
    });
    expect(JSON.stringify(reply)).not.toContain(TOKEN);
  });

  it("gives a codex-home plan's sign-in folder, never the sign-in, once its files are closed", async () => {
    const yaml = `plans:
  images:
    provider: codex
    kind: codex-home
    allow: [images.generate]
`;
    const home = `${PATHS.dir}/images`;
    const closed = fakeFiles({
      texts: { [PATHS.file]: yaml, [`${home}/auth.json`]: '{"tokens":{"access_token":"x"}}' },
      facts: {
        [home]: { kind: "dir", mode: 0o700, uid: UID },
        [`${home}/auth.json`]: { kind: "file", mode: 0o600, uid: UID },
      },
    });
    const logs: string[] = [];
    expect(
      await custodian(closed, logs).handle({ id: 5, type: "credentials", plan: "images" }),
    ).toEqual({
      id: 5,
      ok: true,
      type: "credentials",
      plan: "images",
      provider: "codex",
      codexHome: home,
    });
    expect(logs).toEqual(["gave plan images's sign-in folder"]);
    expect(await custodian(closed).handle({ id: 6, type: "plans" })).toEqual({
      id: 6,
      ok: true,
      type: "plans",
      plans: [
        { name: "images", provider: "codex", kind: "codex-home", allow: ["images.generate"] },
      ],
      warnings: [],
    });
    const open = fakeFiles({
      texts: { [PATHS.file]: yaml },
      facts: {
        [home]: { kind: "dir", mode: 0o755, uid: UID },
        [`${home}/auth.json`]: { kind: "file", mode: 0o600, uid: UID },
      },
    });
    expect(await custodian(open).handle({ id: 7, type: "credentials", plan: "images" })).toEqual({
      id: 7,
      ok: false,
      error: `plan images: ${home} is open to other users (chmod 700 ${home})`,
    });
    const signedOut = fakeFiles({
      texts: { [PATHS.file]: yaml },
      facts: { [home]: { kind: "dir", mode: 0o700, uid: UID } },
    });
    expect(await custodian(signedOut).handle({ id: 8, type: "plans" })).toMatchObject({
      plans: [{ name: "images", problem: `there is no ${home}/auth.json` }],
    });
  });

  it("deletes a plan: its entry first, keeping the file's comments, then its folder", async () => {
    const files = fakeFiles();
    const logs: string[] = [];
    expect(await custodian(files, logs).handle({ id: 1, type: "delete", plan: "sfp" })).toEqual({
      id: 1,
      ok: true,
      type: "deleted",
      plan: "sfp",
    });
    const text = (await files.read(PATHS.file)) ?? "";
    expect(text).not.toContain("sfp");
    expect(text).toContain("codexy:");
    expect(await files.read(`${PATHS.dir}/sfp/setup-token`)).toBeUndefined();
    expect(await files.facts(`${PATHS.dir}/sfp`)).toBeUndefined();
    expect(logs).toEqual(["removed plan sfp"]);
    expect(await custodian(files).handle({ id: 2, type: "delete", plan: "sfp" })).toEqual({
      id: 2,
      ok: false,
      error: `there is no plan sfp in ${PATHS.file}`,
    });
  });

  it("turns a model tool on and off in a plan's allow:, keeping comments", async () => {
    const files = fakeFiles();
    expect(
      await custodian(files).handle({
        id: 1,
        type: "allow",
        plan: "sfp",
        capability: "images.generate",
        on: true,
      }),
    ).toEqual({ id: 1, ok: true, type: "allowed", plan: "sfp", allow: ["images.generate"] });
    const on = (await files.read(PATHS.file)) ?? "";
    expect(on).toContain("allow: [images.generate]");
    expect(on).toContain("# custody/sfp/setup-token");
    expect(
      await custodian(files).handle({
        id: 2,
        type: "allow",
        plan: "sfp",
        capability: "images.generate",
        on: false,
      }),
    ).toEqual({ id: 2, ok: true, type: "allowed", plan: "sfp", allow: [] });
    expect(await files.read(PATHS.file)).not.toContain("allow");
    expect(
      await custodian(files).handle({
        id: 3,
        type: "allow",
        plan: "nope",
        capability: "images.generate",
        on: true,
      }),
    ).toMatchObject({ ok: false });
  });
});

describe("the custodian's socket", () => {
  let dir: string | undefined;
  afterEach(async () => {
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
      dir = undefined;
    }
  });

  it("serves a plan's token from files on disk to a runner that asks", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "tc-custody-"));
    const paths = custodyPaths(dir, { XDG_CONFIG_HOME: path.join(dir, "config") });
    await mkdir(path.join(paths.dir, "sfp"), { recursive: true, mode: 0o700 });
    await chmod(paths.dir, 0o700);
    await writeFile(paths.file, YAML, { mode: 0o600 });
    await writeFile(path.join(paths.dir, "sfp", "setup-token"), `${TOKEN}\n`, { mode: 0o600 });
    const uid = process.getuid?.();
    if (uid === undefined) {
      return;
    }
    const logs: string[] = [];
    const server = custodianServer();
    let stopped = false;
    serveCustodian(
      server,
      new Custodian({
        paths,
        files: diskCustodyFiles,
        uid,
        version: "1.2.3",
        log: (line) => logs.push(line),
      }),
      { log: (line) => logs.push(line), onStop: () => (stopped = true) },
    );
    const socket = path.join(dir, "c.sock");
    await new Promise<void>((resolve) => server.listen(socket, resolve));
    const ask = async (request: Parameters<typeof askOver>[1]): Promise<CustodianReply> => {
      const client = connect(socket);
      await new Promise((resolve) => client.once("connect", resolve));
      return askOver(client, request);
    };
    try {
      const env = await claudeCredentials("sfp", ask);
      expect(env.CLAUDE_CODE_OAUTH_TOKEN?.reveal()).toBe(TOKEN);
      // A Secret: printed, logged or serialised, it shows nothing.
      expect(String(env.CLAUDE_CODE_OAUTH_TOKEN)).toBe("[redacted]");
      expect(JSON.stringify(env)).not.toContain(TOKEN);
      await expect(claudeCredentials("nope", ask)).rejects.toThrow(/there is no plan nope/);
      expect(logs.join("\n")).not.toContain(TOKEN);
      expect(await ask({ id: 8, type: "version" })).toEqual({
        id: 8,
        ok: true,
        type: "version",
        version: "1.2.3",
      });
      expect(await ask({ id: 9, type: "stop" })).toEqual({ id: 9, ok: true, type: "stop" });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(stopped).toBe(true);
    } finally {
      server.close();
    }
  });

  it("stops only once no request is in flight, and refuses the ones after", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "tc-custody-"));
    // The token's read waits until the test lets it go.
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const files = fakeFiles();
    const slow: CustodyFiles = {
      ...files,
      read: async (file) => {
        if (file.endsWith("setup-token")) {
          await gate;
        }
        return files.read(file);
      },
    };
    const server = custodianServer();
    const events: string[] = [];
    const served = custodian(slow);
    const handle = served.handle.bind(served);
    served.handle = async (request) => {
      const reply = await handle(request);
      events.push(`handled ${request.type}`);
      return reply;
    };
    serveCustodian(server, served, {
      log: () => {},
      onStop: () => events.push("stopped"),
    });
    const socket = path.join(dir, "c.sock");
    await new Promise<void>((resolve) => server.listen(socket, resolve));
    const ask = async (request: Parameters<typeof askOver>[1]): Promise<CustodianReply> => {
      const client = connect(socket);
      await new Promise((resolve) => client.once("connect", resolve));
      return askOver(client, request);
    };
    try {
      const credentials = ask({ id: 1, type: "credentials", plan: "sfp" });
      await new Promise((resolve) => setTimeout(resolve, 20));
      const stop = ask({ id: 2, type: "stop" });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(await ask({ id: 3, type: "plans" })).toEqual({
        id: 3,
        ok: false,
        error: "the custodian is stopping",
      });
      expect(events).toEqual([]);
      release();
      expect((await credentials).ok).toBe(true);
      expect(await stop).toEqual({ id: 2, ok: true, type: "stop" });
      await new Promise((resolve) => setTimeout(resolve, 20));
      // The stop waited for the credentials in flight.
      expect(events).toEqual(["handled credentials", "stopped"]);
    } finally {
      server.close();
    }
  });
});
