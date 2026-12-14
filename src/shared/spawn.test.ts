import { describe, expect, it } from "vitest";
import { parseRequest } from "./protocol.js";
import { parseSpawnSpec, parseSpawnStarted, slugOf, spawnPrompt } from "./spawn.js";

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
    refuses({ folder: { kind: "home" } }, /folder.kind must be same, root or path/);
    refuses({ folder: { kind: "path", path: "relative" } }, /absolute path/);
    refuses({ folder: { kind: "path", path: "/work/../etc" } }, /absolute path/);
    refuses({ folder: { kind: "root" }, name: "Bad Name" }, /name must be lowercase/);
    refuses({ folder: { kind: "root" }, roles: ["Coder"] }, /roles must be a list/);
    refuses({ folder: { kind: "root" }, message: " " }, /message must be a non-empty text/);
    refuses({ folder: { kind: "root" }, message: "x".repeat(16_001) }, /too long/);
    refuses({ folder: { kind: "root" }, lifetime: "forever" }, /lifetime must be one of/);
  });

  it("checks what a wrapper started", () => {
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
        wrapper: " front ",
        spec: { folder: { kind: "root" } },
      }),
    ).toEqual({
      id: 1,
      type: "spawn",
      sessionId: "s",
      wrapper: "front",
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

describe("spawnPrompt", () => {
  it("marks the first message as the asking session's", () => {
    expect(spawnPrompt("do it", { name: "front" })).toMatch(
      /^The teleclaude session "front" spawned you .*\n\ndo it$/s,
    );
  });
});
