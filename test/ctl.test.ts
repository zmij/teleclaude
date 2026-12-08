import { spawnSync } from "node:child_process";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * The bundled ctl as the mod runs it: options as --key=value, so negative
 * group chat ids and names starting with "-" are not taken for options.
 */
describe("ctl command line", () => {
  let dir: string;
  let ctl: string;
  let env: NodeJS.ProcessEnv;

  const run = (args: string[], input = "") => {
    const result = spawnSync(process.execPath, [ctl, ...args], { env, input, encoding: "utf8" });
    return { code: result.status, out: JSON.parse(result.stdout.trim().split("\n").pop() ?? "{}") };
  };

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-ctl-"));
    ctl = path.join(dir, "ctl.mjs");
    await build({
      entryPoints: [path.join(import.meta.dirname, "../src/ctl/main.ts")],
      outfile: ctl,
      bundle: true,
      platform: "node",
      format: "esm",
      logLevel: "silent",
      banner: {
        js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);',
      },
    });
    const config = path.join(dir, "config.yaml");
    await writeFile(
      config,
      `telegram:\n  "-dash_bot":\n    api-key: "111:${"A".repeat(35)}"\n    owner-id: 1\n`,
    );
    await chmod(config, 0o600);
    env = { ...process.env, TELECLAUDE_CONFIG: config, XDG_RUNTIME_DIR: dir };
    delete env.TELECLAUDE_BOT;
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("lists bots without a session", () => {
    expect(run(["bots"]).out).toEqual({ ok: true, bots: ["-dash_bot"], default: "-dash_bot" });
  });

  it("accepts a negative group chat id and a bot name starting with a dash", () => {
    const info = run(["info", "--session=s", "--bot=-dash_bot", "--chat=-1001894224892"]);
    expect(info.out).toMatchObject({ ok: false, error: "not-running" });

    const send = run(
      ["send", "--session=s", "--bot=-dash_bot", "--chat=-1001894224892", "--thread=7"],
      "hello",
    );
    expect(send.out).toMatchObject({ ok: false, error: "not-running" });
  });

  it("reports a malformed chat id instead of guessing", () => {
    expect(run(["info", "--session=s", "--chat=abc"]).out).toMatchObject({
      ok: false,
      message: "--chat must be an integer",
    });
  });

  it("parses the project file the plugin pipes in, naming it in errors", () => {
    const where = "--project-file=/p/.claude/teleclaude.md";
    expect(
      run(["commands", "--session=s", where], "---\ncommands:\n  deploy: {description: Go}\n---\n")
        .out,
    ).toMatchObject({ ok: false, error: "not-running" });
    expect(run(["commands", "--session=s", where], "---\nmodel: x\n---\n").out).toMatchObject({
      ok: false,
      message: "/p/.claude/teleclaude.md: unknown frontmatter key(s): model",
    });
    expect(run(["delegate-settings", where], "Be brief.\n").out).toMatchObject({
      ok: true,
      instructions: "Be brief.",
      instructionSources: ["/p/.claude/teleclaude.md"],
    });
  });
});
