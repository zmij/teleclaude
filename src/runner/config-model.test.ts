import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { saveModel } from "./config-model.js";
import { parseRunnerConfig } from "./runner-config.js";

describe("saveModel", () => {
  let dir: string;
  let file: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-config-model-"));
    file = path.join(dir, ".teleclaude.yaml");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("writes model.name, keeping the comments and a backup", async () => {
    const original = [
      "# The runner's config.",
      "model:",
      "  name: opus # the big one",
      "  effort: high",
      "teleclaude:",
      "  bots: {testbot: {roles: [dev]}}",
      "",
    ].join("\n");
    await writeFile(file, original, { mode: 0o600 });
    await saveModel({ file, home: dir, model: "sonnet" });
    const text = await readFile(file, "utf8");
    expect(text).toContain("# The runner's config.");
    expect(text).toContain("name: sonnet # the big one");
    expect(text).not.toContain("provider");
    const config = parseRunnerConfig(text, file, dir);
    expect(config.model).toBe("sonnet");
    expect(config.effort).toBe("high");
    const backups = (await readdir(dir)).filter((name) => name.includes(".bak-"));
    expect(backups).toHaveLength(1);
    expect(await readFile(path.join(dir, backups[0] ?? ""), "utf8")).toBe(original);
  });

  it("adds the model section", async () => {
    await writeFile(file, "dir: .\n", { mode: 0o600 });
    await saveModel({ file, home: dir, model: "opus" });
    const config = parseRunnerConfig(await readFile(file, "utf8"), file, dir);
    expect(config.model).toBe("opus");
  });

  it("leaves a config alone that wouldn't load after the change", async () => {
    const original = "model:\n  name: gpt-5.5\n  provider: codex\n";
    await writeFile(file, original, { mode: 0o600 });
    await expect(saveModel({ file, home: dir, model: "opus" })).rejects.toThrow(
      /the Codex proxy was retired/,
    );
    expect(await readFile(file, "utf8")).toBe(original);
  });
});
