import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ctlArgv, ctlReplyOf, ctlRunner, readProjectFile, sessionOf } from "./session.js";

describe("ctlRunner", () => {
  it("passes the span current at each run to ctl through TRACEPARENT", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "tc-ctl-runner-"));
    try {
      const script = path.join(dir, "ctl.mjs");
      await writeFile(
        script,
        "process.stdout.write(JSON.stringify({ ok: true, traceparent: process.env.TRACEPARENT ?? null, tracestate: process.env.TRACESTATE ?? null }));\n",
      );
      const session = { id: "s1", project: dir };
      const parent = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";
      const traced = ctlRunner(script, session, () => ({ traceparent: parent, tracestate: "a=b" }));
      expect(await traced(["status"])).toEqual({
        ok: true,
        traceparent: parent,
        tracestate: "a=b",
      });
      const plain = ctlRunner(script, session, () => undefined);
      expect((await plain(["status"])).traceparent).toBe(process.env.TRACEPARENT ?? null);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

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
