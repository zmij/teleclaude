import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  codeButtonLabel,
  DEFAULT_CODE_STORAGE_BYTES,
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
      /access, limits, inline and dialog are for commands with a handler/,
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
        storageBytes: DEFAULT_CODE_STORAGE_BYTES,
      },
    });
    expect(
      parse({
        handler: { type: "code", dir, run: "cat.mjs", args: ["--fast"] },
        access: [42],
        limits: { rate: "2/min", timeout: "2m", "storage-bytes": "1MiB" },
      })?.code,
    ).toMatchObject({
      handler: { args: ["--fast"] },
      access: [42],
      limits: { rate: { count: 2, windowMs: 60_000 }, timeoutMs: 120_000, storageBytes: 1048576 },
    });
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
