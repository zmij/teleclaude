import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ctlArgv, ctlReplyOf, readProjectFile, sessionOf } from "./session.js";

describe("sessionOf", () => {
  it("takes Claude Code's session id, else the runner's, with the name", () => {
    expect(sessionOf({ CLAUDE_CODE_SESSION_ID: "c1", TELECLAUDE_NAME: "api" }, "/p")).toEqual({
      id: "c1",
      project: "/p",
      name: "api",
    });
    expect(sessionOf({ TELECLAUDE_SESSION_ID: "r1", TELECLAUDE_NAME: "" }, "/p")).toEqual({
      id: "r1",
      project: "/p",
    });
    expect(sessionOf({}, "/p")).toBeUndefined();
  });
});

describe("ctlArgv", () => {
  it("names the session, its project and name, and the bot as --key=value", () => {
    expect(
      ctlArgv(
        "/d/ctl.mjs",
        { id: "s", project: "/p", name: "n" },
        ["contacts", "--kind=all"],
        "-bot",
      ),
    ).toEqual([
      "/d/ctl.mjs",
      "contacts",
      "--kind=all",
      "--session=s",
      "--project=/p",
      "--name=n",
      "--bot=-bot",
    ]);
  });
});

describe("ctlReplyOf", () => {
  it("reads the last line, and fails on anything else", () => {
    expect(ctlReplyOf('noise\n{"ok":true,"x":1}\n')).toEqual({ ok: true, x: 1 });
    expect(ctlReplyOf("")).toMatchObject({ ok: false, error: "failed" });
    expect(ctlReplyOf('{"x":1}')).toMatchObject({ ok: false });
  });
});

describe("readProjectFile", () => {
  it("reads the default file, or the one named, and none when it is missing", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "teleclaude-mcp-project-"));
    try {
      const session = { id: "s", project: dir };
      expect(await readProjectFile(session)).toEqual({
        where: path.join(dir, ".claude/teleclaude.md"),
      });
      await mkdir(path.join(dir, ".claude"));
      await writeFile(path.join(dir, ".claude/teleclaude.md"), "# default");
      expect((await readProjectFile(session)).text).toBe("# default");
      await writeFile(path.join(dir, "other.md"), "# other");
      expect(await readProjectFile({ ...session, projectFile: "other.md" })).toEqual({
        where: path.join(dir, "other.md"),
        text: "# other",
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
