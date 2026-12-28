import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  cleanSessionName,
  deleteIdentity,
  identityDir,
  identityPath,
  isUuid,
  nameGivenAtOf,
  readIdentity,
  sessionName,
  uuidv7,
  writeIdentity,
} from "./identity.js";
import { ProtocolError, parseRequest } from "./protocol.js";

describe("uuidv7", () => {
  it("puts the time first, then version 7 and the variant", () => {
    const id = uuidv7(0x0123456789ab, Buffer.alloc(10, 0xff));
    expect(id).toBe("01234567-89ab-7fff-bfff-ffffffffffff");
    expect(isUuid(id)).toBe(true);
    expect(uuidv7(1000) < uuidv7(2000)).toBe(true);
    expect(isUuid(uuidv7())).toBe(true);
  });

  it("tells a UUID from anything else", () => {
    expect(isUuid("not-a-uuid")).toBe(false);
    expect(isUuid("01234567-89AB-7FFF-BFFF-FFFFFFFFFFFF")).toBe(false);
    expect(isUuid(42)).toBe(false);
  });
});

describe("session names", () => {
  it("takes the given name, else the project folder's", () => {
    expect(sessionName("poc", "/work/proj")).toBe("poc");
    expect(sessionName(undefined, "/work/proj")).toBe("proj");
    expect(sessionName("  ", undefined)).toBe("session");
    expect(sessionName("a\n b", undefined)).toBe("a b");
    expect(sessionName("x".repeat(100), undefined)).toHaveLength(64);
  });

  it("checks a name given on purpose, dropping a status mark (#231)", () => {
    expect(cleanSessionName("  tlc   main ")).toBe("tlc main");
    expect(cleanSessionName("whq 🟢")).toBe("whq");
    expect(cleanSessionName("whq🔴 ⏳")).toBe("whq");
    expect(() => cleanSessionName("🟢")).toThrow(/1 to 64/);
    expect(() => cleanSessionName("x".repeat(65))).toThrow(/1 to 64/);
    expect(() => cleanSessionName("two\nlines")).toThrow(/one line/);
    expect(() => cleanSessionName("bell\u0007")).toThrow(/control/);
    expect(parseRequest({ id: 1, type: "rename", sessionId: "s", name: " a " })).toMatchObject({
      name: "a",
    });
    expect(() => parseRequest({ id: 1, type: "rename", sessionId: "s", name: "" })).toThrow(
      ProtocolError,
    );
  });
});

describe("identity files", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-identity-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("keeps one per bot, project and name", async () => {
    const base = identityDir({ XDG_STATE_HOME: dir });
    expect(base).toBe(path.join(dir, "teleclaude", "identities"));
    const file = identityPath(base, "tcldbot", "/work/proj", "proj");
    expect(identityPath(base, "tcldbot", "/work/proj", "proj")).toBe(file);
    expect(identityPath(base, "tcldbot", "/work/proj", "other")).not.toBe(file);
    expect(identityPath(base, "other_bot", "/work/proj", "proj")).not.toBe(file);
    expect(identityPath(base, "tcldbot", "/work/elsewhere", "proj")).not.toBe(file);
    expect(path.basename(identityPath(base, "../x", "/p", "a/b"))).not.toContain("/");

    expect(await readIdentity(file)).toBeUndefined();
    const id = uuidv7();
    await writeIdentity(file, { id, bot: "tcldbot", project: "/work/proj", name: "proj" });
    expect(await readIdentity(file)).toBe(id);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    await deleteIdentity(file);
    expect(await readIdentity(file)).toBeUndefined();
    await deleteIdentity(file);
  });
});

describe("attach and forget requests", () => {
  it("take an identity claim and a takeover", () => {
    const id = uuidv7();
    expect(
      parseRequest({
        id: 1,
        type: "attach",
        sessionId: "s",
        takeover: true,
        identity: { id, name: "proj", project: "/p", host: "box", user: "me" },
      }),
    ).toEqual({
      id: 1,
      type: "attach",
      sessionId: "s",
      takeover: true,
      identity: { id, name: "proj", project: "/p", host: "box", user: "me" },
    });
    expect(parseRequest({ id: 2, type: "forget", sessionId: "s", identity: id })).toEqual({
      id: 2,
      type: "forget",
      sessionId: "s",
      identity: id,
    });
  });

  it("refuse a malformed claim", () => {
    const attach = (identity: unknown) =>
      parseRequest({ id: 1, type: "attach", sessionId: "s", identity });
    expect(() => attach("x")).toThrow(ProtocolError);
    expect(() => attach({ id: "nope" })).toThrow(/identity\.id/);
    expect(() => attach({ name: "" })).toThrow(/identity\.name/);
    expect(() => attach({ name: "x".repeat(65) })).toThrow(/identity\.name/);
    expect(() => parseRequest({ id: 1, type: "attach", sessionId: "s", takeover: "yes" })).toThrow(
      /takeover/,
    );
    expect(() => parseRequest({ id: 1, type: "forget", sessionId: "s", identity: "x" })).toThrow(
      /identity/,
    );
  });
});

describe("nameGivenAtOf", () => {
  it("reads the runner's start time, and nothing else", () => {
    expect(nameGivenAtOf("1800000000000")).toBe(1_800_000_000_000);
    expect(nameGivenAtOf(undefined)).toBeUndefined();
    expect(nameGivenAtOf("")).toBeUndefined();
    expect(nameGivenAtOf("0")).toBeUndefined();
    expect(nameGivenAtOf("12abc")).toBeUndefined();
    expect(nameGivenAtOf("-5")).toBeUndefined();
  });
});
