import { lstat, mkdir, mkdtemp, readFile, readlink, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { linkCodexHome, sessionCodexHome, usualCodexHome } from "./codex-home.js";

describe("sessionCodexHome", () => {
  it("is beside the session's state file, under its key", () => {
    expect(sessionCodexHome("/home/u/.local/state/teleclaude/runner-proj-abc.json")).toBe(
      "/home/u/.local/state/teleclaude/codex-home-proj-abc",
    );
  });
});

describe("usualCodexHome", () => {
  it("is CODEX_HOME, else ~/.codex", () => {
    expect(usualCodexHome({ CODEX_HOME: "/srv/codex" }, "/home/u")).toBe("/srv/codex");
    expect(usualCodexHome({ CODEX_HOME: "" }, "/home/u")).toBe("/home/u/.codex");
    expect(usualCodexHome({}, "/home/u")).toBe("/home/u/.codex");
  });
});

describe("linkCodexHome", () => {
  let dir: string;
  let home: string;
  let plan: string;
  let other: string;
  let usual: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "tc-codex-home-"));
    home = path.join(dir, "state", "codex-home-x");
    plan = path.join(dir, "custody", "work");
    other = path.join(dir, "custody", "other");
    usual = path.join(dir, "dot-codex");
    for (const folder of [plan, other, usual]) {
      await mkdir(folder, { recursive: true });
    }
    await writeFile(path.join(plan, "auth.json"), '{"fake":"work"}\n');
    await writeFile(path.join(other, "auth.json"), '{"fake":"other"}\n');
    await writeFile(path.join(usual, "config.toml"), 'model = "fake"\n');
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("makes the session's own home with the plan's sign-in and the owner's settings linked", async () => {
    expect(await linkCodexHome(home, plan, usual)).toEqual({ CODEX_HOME: home });
    expect((await stat(home)).mode & 0o777).toBe(0o700);
    expect(await readlink(path.join(home, "auth.json"))).toBe(path.join(plan, "auth.json"));
    expect(await readlink(path.join(home, "auth.lock"))).toBe(path.join(plan, "auth.lock"));
    expect(await readlink(path.join(home, "config.toml"))).toBe(path.join(usual, "config.toml"));
    // AGENTS.md: the owner has none, so none is linked.
    await expect(lstat(path.join(home, "AGENTS.md"))).rejects.toThrow();
    expect(await readFile(path.join(home, "auth.json"), "utf8")).toBe('{"fake":"work"}\n');
  });

  it("points the links at another plan on a switch, keeping the session's own files", async () => {
    await linkCodexHome(home, plan, usual);
    await mkdir(path.join(home, "sessions"));
    await writeFile(path.join(home, "sessions", "thread.jsonl"), "{}\n");
    await linkCodexHome(home, other, usual);
    expect(await readlink(path.join(home, "auth.json"))).toBe(path.join(other, "auth.json"));
    expect(await readlink(path.join(home, "auth.lock"))).toBe(path.join(other, "auth.lock"));
    expect(await readFile(path.join(home, "sessions", "thread.jsonl"), "utf8")).toBe("{}\n");
    // The plan's sign-in is untouched.
    expect(await readFile(path.join(plan, "auth.json"), "utf8")).toBe('{"fake":"work"}\n');
  });

  it("keeps a config.toml of the session's own, and drops a link to settings gone", async () => {
    await linkCodexHome(home, plan, usual);
    await rm(path.join(usual, "config.toml"));
    await linkCodexHome(home, plan, usual);
    await expect(lstat(path.join(home, "config.toml"))).rejects.toThrow();
    await writeFile(path.join(home, "config.toml"), 'model = "own"\n');
    await writeFile(path.join(usual, "config.toml"), 'model = "fake"\n');
    await linkCodexHome(home, plan, usual);
    expect((await lstat(path.join(home, "config.toml"))).isSymbolicLink()).toBe(false);
    expect(await readFile(path.join(home, "config.toml"), "utf8")).toBe('model = "own"\n');
  });

  it("replaces a sign-in file made in the session's home by the link", async () => {
    await mkdir(home, { recursive: true });
    await writeFile(path.join(home, "auth.json"), '{"fake":"stray"}\n');
    await linkCodexHome(home, plan, usual);
    expect(await readlink(path.join(home, "auth.json"))).toBe(path.join(plan, "auth.json"));
  });
});
