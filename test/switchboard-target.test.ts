import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { delegateSettings, listBots, resolveTarget } from "../src/shared/switchboard.js";

const TOKEN = (n: number) => `${n}${n}${n}:${"A".repeat(35)}`;

describe("choosing a bot", () => {
  let dir: string;
  const saved = { ...process.env };

  async function writeConfig(text: string): Promise<void> {
    const file = path.join(dir, "config.yaml");
    await writeFile(file, text);
    await chmod(file, 0o600);
    process.env.TELECLAUDE_CONFIG = file;
  }

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-target-"));
    process.env.XDG_RUNTIME_DIR = dir;
    delete process.env.TELECLAUDE_BOT;
    await writeConfig(`telegram:
  alpha:
    api-key: "${TOKEN(1)}"
    owner-id: 1
  beta:
    api-key: "${TOKEN(2)}"
    owner-id: 1
default-bot: alpha
`);
  });

  afterEach(async () => {
    process.env = { ...saved };
    await rm(dir, { recursive: true, force: true });
  });

  it("uses the project's default bot unless one is named", async () => {
    expect((await resolveTarget(undefined)).bot.name).toBe("alpha");
    expect((await resolveTarget(undefined, "beta")).bot.name).toBe("beta");
  });

  it("names the configured bots when an unknown one is asked for", async () => {
    await expect(resolveTarget(undefined, "gamma")).rejects.toThrow(
      'no bot "gamma" is configured; configured: alpha, beta',
    );
  });

  it("lists bot names and the default, and nothing secret", async () => {
    const listing = await listBots(undefined);
    expect(listing).toEqual({ bots: ["alpha", "beta"], default: "alpha", test: [], setup: [] });
    expect(JSON.stringify(listing)).not.toContain(TOKEN(1));
  });

  it("returns delegation defaults with the instruction text, and nothing secret", async () => {
    const instructions = path.join(dir, "beta.md");
    await writeFile(instructions, "Answer status questions yourself.\n");
    await writeConfig(`telegram:
  alpha:
    api-key: "${TOKEN(1)}"
    owner-id: 1
  beta:
    api-key: "${TOKEN(2)}"
    owner-id: 1
    delegation:
      mode: triage
      triage: { model: sonnet, instructions-file: ${instructions} }
default-bot: alpha
`);
    const beta = await delegateSettings(undefined, "beta");
    expect(beta).toEqual({
      bot: "beta",
      mode: "triage",
      configured: true,
      triage: { model: "sonnet", instructions: "Answer status questions yourself." },
      delegate: { model: "haiku" },
      instructionSources: ["the bot's config (delegation.triage)"],
    });
    expect(JSON.stringify(beta)).not.toContain(TOKEN(2));
    expect(await delegateSettings(undefined)).toEqual({
      bot: "alpha",
      mode: "delegate",
      configured: false,
      triage: { model: "haiku" },
      delegate: { model: "haiku" },
      instructionSources: [],
    });

    // The project file's text, as the plugin read it, adds to the bot's instructions.
    const where = "/somewhere/project/.claude/teleclaude.md";
    const text =
      "---\ncommands:\n  deploy: {description: Deploy}\n---\n" +
      "<!-- a note for people, not the model -->\nRelease dates are on the wiki.\n";
    expect(await delegateSettings(undefined, "beta", { text, where })).toMatchObject({
      triage: {
        instructions: "Answer status questions yourself.\n\nRelease dates are on the wiki.",
      },
      delegate: { instructions: "Release dates are on the wiki." },
      instructionSources: ["the bot's config (delegation.triage)", where],
    });
    expect(
      (await delegateSettings(undefined, "beta", { text: "<!-- notes only -->", where }))
        .instructionSources,
    ).toEqual(["the bot's config (delegation.triage)"]);
  });

  it("passes the triage helper's hand-offs to the plugin", async () => {
    await writeConfig(`telegram:
  alpha:
    api-key: "${TOKEN(1)}"
    owner-id: 1
    roles:
      artist: { dispatch: first-available }
    delegation:
      mode: triage
      triage:
        handoff:
          artist: Requests to draw a picture.
`);
    expect((await delegateSettings(undefined)).triage).toEqual({
      model: "haiku",
      handoff: [{ role: "artist", description: "Requests to draw a picture." }],
      // The default look at the conversation: the last 5 minutes, at most 10 messages.
      history: { withinMs: 300_000, max: 10 },
    });
  });

  it("reports an unreadable instructions file", async () => {
    await writeConfig(`telegram:
  alpha:
    api-key: "${TOKEN(1)}"
    owner-id: 1
    delegation:
      delegate: { instructions-file: ${path.join(dir, "missing.md")} }
`);
    await expect(delegateSettings(undefined)).rejects.toThrow(
      /delegation\.delegate\.instructions-file: cannot read/,
    );
  });

  it("reports no default when the project has none", async () => {
    await writeConfig(`telegram:
  alpha:
    api-key: "${TOKEN(1)}"
    owner-id: 1
  beta:
    api-key: "${TOKEN(2)}"
    owner-id: 1
`);
    expect(await listBots(undefined)).toEqual({
      bots: ["alpha", "beta"],
      default: null,
      test: [],
      setup: [],
    });
  });
});
