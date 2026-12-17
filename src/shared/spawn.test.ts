import { describe, expect, it } from "vitest";
import { parseRequest } from "./protocol.js";
import {
  needsSpawnProtocol,
  parseBusyReport,
  parseProviderModels,
  parseSpawnSpec,
  parseSpawnStarted,
  slugOf,
} from "./spawn.js";

describe("slugOf", () => {
  it("makes a name of the message's first words", () => {
    expect(slugOf("Fix the flaky login test, please")).toBe("fix-the-flaky-login-test");
    expect(slugOf("Café: résumé builder!")).toBe("cafe-resume-builder");
    expect(slugOf("   ")).toBeUndefined();
    expect(slugOf("Привет мир")).toBeUndefined();
  });

  it("keeps it short, cut at a word", () => {
    const slug = slugOf("refactor everything inside the enormous configuration module today");
    expect(slug).toBe("refactor-everything-inside-the");
    expect((slug ?? "").length).toBeLessThanOrEqual(30);
  });
});

describe("parseSpawnSpec", () => {
  it("takes a folder, a name, roles, a message and a lifetime", () => {
    expect(
      parseSpawnSpec({
        folder: { kind: "path", path: "/work/x" },
        name: "x-1",
        roles: ["coder", "coder", "reviewer"],
        message: "go",
        lifetime: "transient",
      }),
    ).toEqual({
      folder: { kind: "path", path: "/work/x" },
      name: "x-1",
      roles: ["coder", "reviewer"],
      message: "go",
      lifetime: "transient",
    });
    expect(parseSpawnSpec({ folder: { kind: "same" } })).toEqual({ folder: { kind: "same" } });
  });

  it("refuses what is not one", () => {
    const refuses = (value: unknown, message: RegExp) =>
      expect(() => parseSpawnSpec(value)).toThrowError(message);
    refuses(undefined, /spec must be an object/);
    refuses({ folder: { kind: "home" } }, /folder.kind must be same, root, path or extension/);
    refuses({ folder: { kind: "path", path: "relative" } }, /absolute path/);
    refuses({ folder: { kind: "path", path: "/work/../etc" } }, /absolute path/);
    refuses({ folder: { kind: "root" }, name: "Bad Name" }, /name must be lowercase/);
    refuses({ folder: { kind: "root" }, roles: ["Coder"] }, /roles must be a list/);
    refuses({ folder: { kind: "root" }, message: " " }, /message must be a non-empty text/);
    refuses({ folder: { kind: "root" }, message: "x".repeat(16_001) }, /too long/);
    refuses({ folder: { kind: "root" }, lifetime: "forever" }, /lifetime must be one of/);
    refuses({ folder: { kind: "same" }, resume: "../etc" }, /resume must be a conversation's id/);
  });

  it("takes a conversation to continue", () => {
    expect(parseSpawnSpec({ folder: { kind: "same" }, resume: "0b6e1c2a-9f3d" })).toEqual({
      folder: { kind: "same" },
      resume: "0b6e1c2a-9f3d",
    });
  });

  it("checks what a runner started", () => {
    expect(parseSpawnStarted({ name: "a", folder: "/w/a", lifetime: "persistent" })).toEqual({
      name: "a",
      folder: "/w/a",
      lifetime: "persistent",
    });
    expect(() => parseSpawnStarted({ name: "a", folder: "/w/a" })).toThrowError(
      /lifetime is required/,
    );
  });
});

describe("the spawn requests", () => {
  it("parse a spawn and its answer", () => {
    expect(
      parseRequest({
        id: 1,
        type: "spawn",
        sessionId: "s",
        runner: " front ",
        spec: { folder: { kind: "root" } },
      }),
    ).toEqual({
      id: 1,
      type: "spawn",
      sessionId: "s",
      runner: "front",
      spec: { folder: { kind: "root" } },
    });
    expect(() =>
      parseRequest({ id: 1, type: "spawn", sessionId: "s", spec: { folder: {} } }),
    ).toThrowError(/folder.kind/);
    expect(
      parseRequest({ id: 2, type: "spawn-answer", sessionId: "s", request: "s1", error: "no" }),
    ).toEqual({ id: 2, type: "spawn-answer", sessionId: "s", request: "s1", error: "no" });
    expect(() =>
      parseRequest({ id: 2, type: "spawn-answer", sessionId: "s", request: "s1" }),
    ).toThrowError(/give started/);
    expect(() =>
      parseRequest({ id: 2, type: "spawn-answer", sessionId: "s", request: "a b", error: "x" }),
    ).toThrowError(/request must be the id/);
  });
});

describe("the extended spawn request (docs/design/runner-extensions.md)", () => {
  it("carries an extension's folder opaquely, and a model", () => {
    const spec = parseSpawnSpec({
      folder: { kind: "extension", extension: "github", spec: { option: "issue", number: 292 } },
      model: "claude-opus-4-1[1m]",
    });
    expect(spec).toEqual({
      folder: { kind: "extension", extension: "github", spec: { option: "issue", number: 292 } },
      model: "claude-opus-4-1[1m]",
    });
    expect(needsSpawnProtocol(spec)).toBe(true);
    expect(needsSpawnProtocol({ folder: { kind: "root" } })).toBe(false);
    expect(needsSpawnProtocol({ folder: { kind: "root" }, model: "opus" })).toBe(true);
  });

  it("refuses a bad extension name, an oversized or missing spec, and a model that is no name", () => {
    const refuses = (value: unknown, message: RegExp) =>
      expect(() => parseSpawnSpec(value)).toThrowError(message);
    refuses({ folder: { kind: "extension", extension: "Git Hub", spec: {} } }, /extension's name/);
    refuses({ folder: { kind: "extension", extension: "github" } }, /folder.spec is required/);
    refuses(
      { folder: { kind: "extension", extension: "github", spec: { x: "y".repeat(5000) } } },
      /up to 4096/,
    );
    refuses({ folder: { kind: "root" }, model: "opus; rm -rf /" }, /model must be a model name/);
    refuses({ folder: { kind: "root" }, model: "x".repeat(101) }, /model must be a model name/);
  });

  it("takes a provider's label in the answer", () => {
    expect(
      parseSpawnStarted({ name: "a", folder: "/w/a", lifetime: "persistent", label: "worktree" }),
    ).toEqual({ name: "a", folder: "/w/a", lifetime: "persistent", label: "worktree" });
    expect(() =>
      parseSpawnStarted({ name: "a", folder: "/w/a", lifetime: "persistent", label: "" }),
    ).toThrowError(/label/);
  });

  it("parses runner with the spawn protocol, the runner parts and the busy folders", () => {
    const busy = {
      instance: "abc",
      runner: "front",
      seq: 1,
      folders: [{ name: "front", folder: "/work/front" }],
    };
    expect(
      parseRequest({
        id: 1,
        type: "runner",
        sessionId: "s",
        name: "front",
        spawnProtocol: 2,
        extensions: [{ name: "github", version: 1 }],
        busy,
      }),
    ).toEqual({
      id: 1,
      type: "runner",
      sessionId: "s",
      name: "front",
      spawnProtocol: 2,
      extensions: [{ name: "github", version: 1 }],
      busy,
    });
    expect(parseRequest({ id: 2, type: "busy-folders", sessionId: "s", busy })).toEqual({
      id: 2,
      type: "busy-folders",
      sessionId: "s",
      busy,
    });
    expect(() =>
      parseRequest({
        id: 2,
        type: "busy-folders",
        sessionId: "s",
        busy: { ...busy, folders: [{ name: "x", folder: "relative" }] },
      }),
    ).toThrowError(/absolute folder/);
    expect(() =>
      parseRequest({ id: 1, type: "runner", sessionId: "s", name: "f", spawnProtocol: "2" }),
    ).toThrowError(/spawnProtocol/);
    expect(() => parseBusyReport({ ...busy, instance: "a b" })).toThrowError(/instance/);
  });

  it("parses the models a runner offers, in runner and spawn-models, bounded", () => {
    const models = [
      { provider: "anthropic", available: true, models: ["opus", "claude-haiku-4-5"] },
      {
        provider: "codex",
        available: false,
        reason: "the Codex proxy isn't installed",
        models: [],
      },
      { provider: "other", available: true, models: ["m"], fallback: true },
    ];
    expect(parseRequest({ id: 1, type: "runner", sessionId: "s", name: "front", models })).toEqual({
      id: 1,
      type: "runner",
      sessionId: "s",
      name: "front",
      models,
    });
    expect(parseRequest({ id: 2, type: "spawn-models", sessionId: "s", models })).toEqual({
      id: 2,
      type: "spawn-models",
      sessionId: "s",
      models,
    });
    expect(() => parseRequest({ id: 2, type: "spawn-models", sessionId: "s" })).toThrowError(
      /models/,
    );
    const entry = { provider: "anthropic", available: true, models: [] };
    expect(() => parseProviderModels(Array.from({ length: 9 }, () => entry))).toThrowError(
      /up to 8 providers/,
    );
    expect(() =>
      parseProviderModels([{ ...entry, models: Array.from({ length: 65 }, (_, i) => `m${i}`) }]),
    ).toThrowError(/up to 64 model names/);
    expect(() => parseProviderModels([{ ...entry, models: ["a b"] }])).toThrowError(/model names/);
    expect(() => parseProviderModels([{ ...entry, reason: "x".repeat(201) }])).toThrowError(
      /reason/,
    );
    expect(() => parseProviderModels([{ ...entry, provider: "Bad Name" }])).toThrowError(
      /provider/,
    );
    expect(() => parseProviderModels([{ ...entry, available: "yes" }])).toThrowError(/available/);
    expect(() => parseProviderModels([{ ...entry, fallback: false }])).toThrowError(/fallback/);
  });
});
