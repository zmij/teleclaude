import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { parseArgs } from "../runner/args.js";
import { ConfigError, parseConfig } from "./config.js";
import { parseRequest } from "./protocol.js";
import { DEFAULT_RELAY_COMMAND, sshArgs } from "./share.js";
import { connectOverSsh, localIdentity } from "./ssh-relay.js";

/** Sessions on other hosts (#225, step 13): the config, the command line, ssh's arguments. */

function bot(remote: string): string {
  return `telegram:\n  tcl:\n    remote: ${remote}\n`;
}

describe("remote: { ssh } in the config", () => {
  it("reads a bot on another host: ssh's destination, and the relay command", () => {
    expect(parseConfig(bot("{ ssh: zmij@box }")).bots.get("tcl")?.remote).toEqual({
      ssh: { destination: "zmij@box", command: DEFAULT_RELAY_COMMAND },
    });
    expect(
      parseConfig(bot("{ ssh: box, command: /opt/teleclaude/bin/teleclaude }")).bots.get("tcl")
        ?.remote,
    ).toEqual({ ssh: { destination: "box", command: "/opt/teleclaude/bin/teleclaude" } });
  });

  it("refuses an option for a destination, both socket and ssh, and command without ssh", () => {
    expect(() => parseConfig(bot("{ ssh: -oProxyCommand=x }"))).toThrow(ConfigError);
    expect(() => parseConfig(bot("{ ssh: 'a b' }"))).toThrow(/destination/);
    expect(() => parseConfig(bot("{ ssh: box, socket: /s/t.sock }"))).toThrow(/not both/);
    expect(() => parseConfig(bot("{ socket: /s/t.sock, command: x }"))).toThrow(/goes with ssh/);
  });
});

describe("ssh's arguments", () => {
  it("never prompts, keeps the connection alive, and runs the relay for the bot", () => {
    const args = sshArgs({ destination: "zmij@box", command: "~/.local/bin/teleclaude" }, "tcl");
    expect(args).toEqual([
      "-T",
      "-o",
      "BatchMode=yes",
      "-o",
      "ServerAliveInterval=30",
      "zmij@box",
      "~/.local/bin/teleclaude relay tcl",
    ]);
  });
});

describe("the command line", () => {
  it("parses relay and join --ssh", () => {
    expect(parseArgs(["relay", "tcl"])).toEqual({ kind: "relay", bot: "tcl" });
    expect(parseArgs(["relay"]).kind).toBe("error");
    expect(parseArgs(["relay", "tcl", "extra"]).kind).toBe("error");
    expect(parseArgs(["join", "tcl", "--ssh", "zmij@box"])).toEqual({
      kind: "join",
      join: { bot: "tcl", ssh: "zmij@box" },
    });
    expect(parseArgs(["join", "tcl", "--ssh=box", "--command=/opt/tc"])).toEqual({
      kind: "join",
      join: { bot: "tcl", ssh: "box", command: "/opt/tc" },
    });
    expect(parseArgs(["join", "tcl", "--ssh", "box", "--socket", "/s/t.sock"]).kind).toBe("error");
    expect(parseArgs(["join", "tcl", "--command", "x", "--socket", "/s/t.sock"]).kind).toBe(
      "error",
    );
  });
});

describe("auth-remote", () => {
  it("takes a user and host name, nothing else", () => {
    expect(
      parseRequest({ id: 1, type: "auth-remote", sessionId: "a", user: "carol", host: "laptop" }),
    ).toEqual({ id: 1, type: "auth-remote", sessionId: "a", user: "carol", host: "laptop" });
    expect(() =>
      parseRequest({ id: 1, type: "auth-remote", sessionId: "a", user: "a b", host: "laptop" }),
    ).toThrow(/user/);
    expect(() =>
      parseRequest({ id: 1, type: "auth-remote", sessionId: "a", user: "carol", host: "-x" }),
    ).toThrow(/host/);
  });

  it("names this process's user and a valid host", () => {
    const { user, host } = localIdentity();
    expect(user).not.toBe("");
    expect(host).toMatch(/^[A-Za-z0-9][A-Za-z0-9.-]*$/);
  });
});

/** A fake ssh: its pipes, which the test plays the far side of. */
function fakeSsh(): ChildProcess & {
  stdin: PassThrough;
  stdout: PassThrough;
  stderr: PassThrough;
} {
  const child = new EventEmitter() as ChildProcess & {
    stdin: PassThrough;
    stdout: PassThrough;
    stderr: PassThrough;
  };
  Object.assign(child, {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    exitCode: null,
    signalCode: null,
    kill: () => {
      child.emit("exit", null, "SIGTERM");
      return true;
    },
  });
  return child;
}

describe("connecting over ssh", () => {
  it("says why when ssh gives up before the switchboard answers", async () => {
    const child = fakeSsh();
    const spawned: (readonly string[])[] = [];
    const connecting = connectOverSsh({ destination: "zmij@box", command: "tc" }, "tcl", {
      spawn: (args) => {
        spawned.push(args);
        return child;
      },
      identity: { user: "carol", host: "laptop" },
    });
    child.stderr.write("zmij@box: Permission denied (publickey).\n");
    setImmediate(() => {
      child.stdout.end();
      Object.assign(child, { exitCode: 255 });
      child.emit("exit", 255, null);
    });
    await expect(connecting).rejects.toThrow(/zmij@box.*exit 255.*Permission denied/);
    expect(spawned[0]?.at(-1)).toBe("tc relay tcl");
  });

  it("names its user and host first, and is a connection once the switchboard agrees", async () => {
    const child = fakeSsh();
    const connecting = connectOverSsh({ destination: "box", command: "tc" }, "tcl", {
      spawn: () => child,
      identity: { user: "carol", host: "laptop" },
    });
    const first = await new Promise<string>((resolve) =>
      child.stdin.once("data", (chunk: Buffer) => resolve(chunk.toString())),
    );
    const request = JSON.parse(first) as { id: number; type: string; user: string; host: string };
    expect(request).toMatchObject({ type: "auth-remote", user: "carol", host: "laptop" });
    child.stdout.write(
      `${JSON.stringify({ type: "response", id: request.id, ok: true, principal: { uid: 1, user: "carol", host: "laptop" } })}\n`,
    );
    const connection = await connecting;
    expect(connection.closed).toBe(false);
    connection.close();
  });
});
