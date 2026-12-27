import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  codeButtonLabel,
  DEFAULT_CODE_TIMEOUT_MS,
  parseCodeButtonLabel,
  parseCommandAnswer,
  parseTimeout,
} from "./code-commands.js";
import { parseCommandEntries } from "./config.js";

describe("commands handled by code in the config", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-code-config-"));
    await writeFile(path.join(dir, "cat.mjs"), "");
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const parse = (entry: Record<string, unknown>, baseDir?: string) =>
    parseCommandEntries({ cat: { description: "A cat", ...entry } }, "commands", {
      baseDir,
    }).get("cat");

  it("reads the inline keyword a command answers under", () => {
    const handler = { type: "code", dir, run: "cat.mjs" };
    expect(parse({ handler, inline: true })?.inline).toBe("cat");
    expect(parse({ handler, inline: "kitty" })?.inline).toBe("kitty");
    expect(parse({ handler })?.inline).toBeUndefined();
    expect(() => parse({ handler, inline: "Kitty!" })).toThrow(/inline must be true/);
    expect(() => parse({ response: "x", inline: true })).toThrow(
      /limits, inline and dialog are for commands with a handler/,
    );
  });

  it("reads what a second dialog start does, on the config and on the wire", () => {
    const handler = { type: "code", dir, run: "cat.mjs" };
    expect(parse({ handler })?.code?.dialog).toBeUndefined();
    const concurrent = parse({ handler, dialog: "concurrent" })?.code;
    expect(concurrent?.dialog).toBe("concurrent");
    expect(parse({ handler, dialog: "restart" })?.code?.dialog).toBe("restart");
    expect(() => parse({ handler, dialog: "shared" })).toThrow(/planned, not available/);
    expect(() => parse({ handler, dialog: "many" })).toThrow(
      /must be restart \(the default\) or concurrent/,
    );
    expect(() => parse({ response: "x", dialog: "restart" })).toThrow(
      /are for commands with a handler/,
    );
    const wire = parseCommandEntries(
      { cat: { description: "A cat", code: JSON.parse(JSON.stringify(concurrent)) } },
      "commands",
      { wire: true },
    ).get("cat");
    expect(wire?.code?.dialog).toBe("concurrent");
  });

  it("reads the handler, access and limits, with defaults", () => {
    expect(parse({ handler: { type: "code", dir, run: "cat.mjs" } })?.code).toEqual({
      handler: { type: "code", dir, run: "cat.mjs", args: [] },
      access: "access",
      limits: {
        rate: { count: 10, windowMs: 60_000 },
        timeoutMs: DEFAULT_CODE_TIMEOUT_MS,
      },
    });
    expect(
      parse({
        handler: { type: "code", dir, run: "cat.mjs", args: ["--fast"] },
        access: [42],
        // storage-bytes is no longer used (programs keep their own data): ignored.
        limits: { rate: "2/min", timeout: "2m", "storage-bytes": "1MiB" },
      })?.code,
    ).toMatchObject({
      handler: { args: ["--fast"] },
      access: [42],
      limits: { rate: { count: 2, windowMs: 60_000 }, timeoutMs: 120_000 },
    });
  });

  it("opens commands answered without a session or a model to anyone, and no others", () => {
    const handler = { type: "code", dir, run: "cat.mjs" };
    expect(parse({ handler, access: "any" })).toMatchObject({
      access: "any",
      code: { access: "any" },
    });
    expect(parse({ response: "Hi", access: "any" })?.access).toBe("any");
    expect(parse({ response: "Hi" })?.access).toBeUndefined();
    expect(parse({ handler })?.access).toBeUndefined();
    const app = parseCommandEntries(
      { play: { description: "Play", app: "dice", access: "any" } },
      "commands",
      { apps: true },
    ).get("play");
    expect(app?.access).toBe("any");
    // A session answers it: refused.
    expect(() => parse({ access: "any" })).toThrow(/a session answers this one/);
    expect(() => parse({ response: "Hi", access: "owner" })).toThrow(/takes only access: any/);
    expect(() =>
      parseCommandEntries({ start: { description: "Hi", access: "any" } }, "commands"),
    ).toThrow(/a session answers this one/);
    expect(
      parseCommandEntries(
        { start: { description: "Hi", response: "Hi!", access: "any" } },
        "commands",
      ).get("start")?.access,
    ).toBe("any");
    // On the wire, as ctl sends a project's commands.
    const wired = parse({ handler, access: "any" });
    const again = parseCommandEntries({ cat: JSON.parse(JSON.stringify(wired)) }, "commands", {
      wire: true,
    }).get("cat");
    expect(again).toMatchObject({ access: "any", code: { access: "any" } });
    expect(
      parseCommandEntries(
        { hi: { description: "Hi", response: "Hi", access: "any" } },
        "commands",
        {
          wire: true,
        },
      ).get("hi")?.access,
    ).toBe("any");
  });

  it("reads who may press its buttons, on the config and on the wire", () => {
    const handler = { type: "code", dir, run: "cat.mjs" };
    const open = parse({ handler, access: "any", where: "all", presses: "any" });
    expect(open?.code?.presses).toBe("any");
    expect(parse({ handler, access: "any", presses: "starter" })?.code?.presses).toBeUndefined();
    expect(() => parse({ handler, presses: "any" })).toThrow(/presses is only for/);
    expect(() => parse({ response: "Hi", access: "any", presses: "any" })).toThrow(
      /presses is only for/,
    );
    const again = parseCommandEntries({ cat: JSON.parse(JSON.stringify(open)) }, "commands", {
      wire: true,
    }).get("cat");
    expect(again?.code?.presses).toBe("any");
    // On the wire too: only with access any.
    expect(() =>
      parseCommandEntries(
        {
          cat: {
            description: "A cat",
            code: { ...JSON.parse(JSON.stringify(open?.code)), access: "access" },
          },
        },
        "commands",
        { wire: true },
      ),
    ).toThrow(/presses is only for/);
  });

  it("reads where a command may be used, for commands the switchboard answers", () => {
    const handler = { type: "code", dir, run: "cat.mjs" };
    expect(parse({ handler })?.where).toBeUndefined();
    expect(parse({ handler, where: "private" })?.where).toBe("private");
    expect(parse({ handler, where: ["groups"] })?.where).toBe("groups");
    expect(parse({ handler, where: ["private", "groups"] })?.where).toBe("all");
    expect(parse({ response: "Hi", where: "all" })?.where).toBe("all");
    expect(() => parse({ handler, where: "channels" })).toThrow(
      /where must be private, groups, all, or a list/,
    );
    expect(() => parse({ handler, where: [] })).toThrow(/where must be/);
    expect(() => parse({ where: "private" })).toThrow(/a session answers this one/);
    const again = parseCommandEntries(
      { cat: JSON.parse(JSON.stringify(parse({ handler, where: "groups" }))) },
      "commands",
      { wire: true },
    ).get("cat");
    expect(again?.where).toBe("groups");
  });

  it("resolves a relative folder against the project file's folder only", () => {
    expect(
      parse({ handler: { type: "code", dir: ".", run: "cat.mjs" } }, dir)?.code?.handler.dir,
    ).toBe(dir);
    expect(() => parse({ handler: { type: "code", dir: ".", run: "cat.mjs" } })).toThrow(
      /absolute/,
    );
  });

  it("refuses what cannot work", () => {
    const handler = { type: "code", dir, run: "cat.mjs" };
    expect(() => parse({ handler: { ...handler, run: "../cat.mjs" } })).toThrow(/run must be/);
    expect(() => parse({ handler: { ...handler, run: "dog.mjs" } })).toThrow(/cannot read/);
    expect(() => parse({ handler: { ...handler, type: "shell" } })).toThrow(/must be code/);
    expect(() => parse({ handler, response: "Hi" })).toThrow();
    expect(() => parse({ handler, limits: { timeout: "1h" } })).toThrow(/timeout/);
    expect(() => parse({ access: "owner" })).toThrow();
    expect(() =>
      parseCommandEntries({ start: { description: "Hi", handler } }, "commands"),
    ).toThrow();
  });

  it("takes a parsed handler again from the wire, checked", () => {
    const code = parse({ handler: { type: "code", dir, run: "cat.mjs" } })?.code;
    const again = parseCommandEntries({ cat: { description: "A cat", code } }, "commands", {
      wire: true,
    });
    expect(again.get("cat")?.code).toEqual(code);
    expect(() =>
      parseCommandEntries(
        {
          cat: {
            description: "A cat",
            code: { ...code, handler: { ...code?.handler, dir: "rel" } },
          },
        },
        "commands",
        { wire: true },
      ),
    ).toThrow();
  });
});

describe("code command helpers", () => {
  it("ties button labels to a command", () => {
    expect(parseCodeButtonLabel(codeButtonLabel("cat", "more:1"))).toEqual({
      command: "cat",
      label: "more:1",
    });
    expect(parseCodeButtonLabel("more")).toBeUndefined();
  });

  it("reads timeouts from 1s to 10m", () => {
    expect(parseTimeout("30s")).toBe(30_000);
    expect(parseTimeout("10m")).toBe(600_000);
    expect(parseTimeout("11m")).toBeUndefined();
    expect(parseTimeout("0s")).toBeUndefined();
    expect(parseTimeout(30)).toBeUndefined();
  });

  it("checks an answer to a push", () => {
    expect(parseCommandAnswer({ request: "cabcdefgh12", text: "Hi" })).toEqual({
      request: "cabcdefgh12",
      text: "Hi",
    });
    expect(() => parseCommandAnswer({ request: "cabcdefgh12" })).toThrow(/text, data/);
    expect(() => parseCommandAnswer({ request: "x", text: "Hi" })).toThrow(/request/);
  });

  it("takes why a push has no answer, alone", () => {
    expect(parseCommandAnswer({ request: "cabcdefgh12", error: "no JSON" })).toEqual({
      request: "cabcdefgh12",
      error: "no JSON",
    });
    expect(() =>
      parseCommandAnswer({ request: "cabcdefgh12", error: "no JSON", text: "Hi" }),
    ).toThrow(/not both/);
    expect(() => parseCommandAnswer({ request: "cabcdefgh12", error: " " })).toThrow(/error/);
    expect(() => parseCommandAnswer({ request: "cabcdefgh12", error: 5 })).toThrow(/error/);
  });
});
