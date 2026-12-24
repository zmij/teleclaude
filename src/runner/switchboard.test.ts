import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { runSwitchboard, switchboardCommand } from "./switchboard.js";

/** A child process that records the signals it gets, and exits when told. */
function fakeChild() {
  const child = new EventEmitter() as EventEmitter & { killed: string[] };
  child.killed = [];
  (child as unknown as { kill: (signal: string) => boolean }).kill = (signal) => {
    child.killed.push(signal);
    return true;
  };
  return child;
}

describe("teleclaude switchboard", () => {
  it("runs this build's switchboard bundle as its service's", () => {
    expect(switchboardCommand("mybot", "/opt/tc/dist/switchboard.mjs")).toEqual([
      process.execPath,
      "--no-deprecation",
      "/opt/tc/dist/switchboard.mjs",
      "--bot",
      "mybot",
      "--service",
    ]);
  });

  it("passes on the signals that stop it, and exits with the switchboard's code", async () => {
    const child = fakeChild();
    const signals = new EventEmitter();
    let started: { command: string; args: readonly string[]; env: NodeJS.ProcessEnv } | undefined;
    const done = runSwitchboard("mybot", {
      spawn: (command, args, env) => {
        started = { command, args, env };
        return child as unknown as ChildProcess;
      },
      signals: signals as unknown as Pick<NodeJS.Process, "on" | "off">,
    });
    expect(started?.args.slice(-3)).toEqual(["--bot", "mybot", "--service"]);
    // Only what a switchboard needs: a session's own variables stay out.
    expect(Object.keys(started?.env ?? {})).not.toContain("CLAUDE_CODE_SESSION_ID");
    signals.emit("SIGTERM", "SIGTERM");
    expect(child.killed).toEqual(["SIGTERM"]);
    child.emit("exit", 0, null);
    expect(await done).toBe(0);
    expect(signals.listenerCount("SIGTERM")).toBe(0);
  });

  it("fails when the bundle can't be run", async () => {
    const child = fakeChild();
    const errors: string[] = [];
    const done = runSwitchboard("mybot", {
      spawn: () => child as unknown as ChildProcess,
      signals: new EventEmitter() as unknown as Pick<NodeJS.Process, "on" | "off">,
      err: (line) => errors.push(line),
    });
    child.emit("error", new Error("ENOENT"));
    expect(await done).toBe(1);
    expect(errors[0]).toContain("ENOENT");
  });
});
