import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  conversationsDir,
  listConversations,
  openingLine,
  resumeProblem,
} from "./conversations.js";

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

const line = (value: unknown): string => `${JSON.stringify(value)}\n`;

describe("a folder's conversations", () => {
  it("names Claude Code's folder for a working folder", () => {
    expect(conversationsDir("/home/me/work.x", "/c")).toBe("/c/projects/-home-me-work-x");
  });

  it("takes the first thing typed as the opening line, past commands and notes", () => {
    expect(
      openingLine(
        [
          line({ type: "summary", summary: "x" }),
          line({ type: "user", isMeta: true, message: { content: "meta" } }),
          line({ type: "user", message: { content: "<command-name>/clear</command-name>" } }),
          line({ type: "user", message: { content: [{ type: "text", text: "Fix  the\ntests" }] } }),
        ].join(""),
      ),
    ).toBe("Fix the tests");
    expect(openingLine("not json\n")).toBeUndefined();
  });

  it("lists them most recent first, locks a running one, and checks a resume", async () => {
    const config = await mkdtemp(path.join(tmpdir(), "tc-conv-"));
    dirs.push(config);
    const folder = "/w/project";
    const dir = conversationsDir(folder, config);
    await mkdir(dir, { recursive: true });
    const write = async (id: string, text: string, at: number) => {
      const file = path.join(dir, `${id}.jsonl`);
      await writeFile(file, line({ type: "user", message: { content: text } }));
      await utimes(file, at, at);
    };
    await write("aaaaaaaa-1", "older work", 1_700_000_000);
    await write("bbbbbbbb-2", "newer work", 1_800_000_000);
    await writeFile(path.join(dir, "notes.txt"), "not a conversation");
    const deps = {
      configDir: config,
      inUse: (id: string) => (id === "bbbbbbbb-2" ? "helper" : undefined),
    };
    const page = await listConversations(folder, { offset: 0, limit: 8 }, deps);
    expect(page).toMatchObject({ more: false, total: 2 });
    expect(page.items.map((item) => [item.id, item.detail, item.unavailable])).toEqual([
      ["bbbbbbbb-2", "newer work", "running in helper"],
      ["aaaaaaaa-1", "older work", undefined],
    ]);
    expect(page.items[0]?.label).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d$/);
    expect(await listConversations("/w/none", { offset: 0, limit: 8 }, deps)).toEqual({
      items: [],
      more: false,
      total: 0,
    });
    expect(await resumeProblem(folder, "aaaaaaaa-1", deps)).toBeUndefined();
    expect(await resumeProblem(folder, "bbbbbbbb-2", deps)).toMatch(/running in helper/);
    expect(await resumeProblem(folder, "cccccccc-3", deps)).toMatch(/has no conversation/);
    expect(await resumeProblem(folder, "../x", deps)).toMatch(/not a conversation's id/);
  });
});
