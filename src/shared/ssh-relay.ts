import { type ChildProcess, spawn } from "node:child_process";
import { hostname, userInfo } from "node:os";
import { Duplex } from "node:stream";
import { SidecarConnection, SidecarError } from "./client.js";
import { type SshRemote, sshArgs } from "./share.js";

/**
 * Sessions on other hosts (#225, step 13). The sidecar listens on Unix
 * sockets only, and proves who connects with a file in its shared folder,
 * which no other host can make. So a session elsewhere dials in over SSH:
 * each connection runs `ssh <destination> <command> relay <bot>`, and
 * `teleclaude relay` on the sidecar's host connects to the bot's socket as
 * the account SSH logged into (proving it there, as a local session of that
 * account would), then passes bytes between the socket and SSH. The session
 * then names its own OS user and host (`auth-remote`), which is whose it is
 * from then on.
 *
 * One SSH process per connection, started by the client itself, rather than a
 * long-lived tunnel unit: nothing to install or keep up on the remote host,
 * no local socket file, the same on Linux and macOS, and a broken connection
 * is simply a new one. (ControlMaster in ~/.ssh/config makes them quick.)
 */

/** Starts ssh; injectable for tests (never a real ssh). */
export type SshSpawner = (args: readonly string[]) => ChildProcess;

const defaultSpawner: SshSpawner = (args) =>
  spawn("ssh", args, { stdio: ["pipe", "pipe", "pipe"] });

/** What a session on another host says it is: this process's OS user and host. */
export function localIdentity(): { user: string; host: string } {
  const host = hostname()
    .replace(/[^A-Za-z0-9.-]/g, "-")
    .replace(/^[.-]+/, "")
    .slice(0, 253);
  return { user: userInfo().username, host: host || "localhost" };
}

/** At most this much of ssh's stderr is kept, for an error message. */
const MAX_STDERR = 4096;

/**
 * Connects to a bot's sidecar on another host over SSH, and names this
 * session's OS user and host to it.
 */
export async function connectOverSsh(
  ssh: SshRemote,
  bot: string,
  deps: { spawn?: SshSpawner; identity?: { user: string; host: string } } = {},
): Promise<SidecarConnection> {
  const child = (deps.spawn ?? defaultSpawner)(sshArgs(ssh, bot));
  const { stdin, stdout, stderr } = child;
  if (stdin === null || stdout === null) {
    child.kill();
    throw new Error("ssh started without pipes");
  }
  let errors = "";
  stderr?.setEncoding("utf8");
  stderr?.on("data", (chunk: string) => {
    errors = (errors + chunk).slice(-MAX_STDERR);
  });
  const exited = new Promise<number | null>((resolve) => {
    child.once("exit", (code) => resolve(code));
    child.once("error", (error) => {
      errors = (errors + (error as Error).message).slice(-MAX_STDERR);
      resolve(null);
    });
  });
  const stream = Duplex.from({ readable: stdout, writable: stdin });
  // Whichever way it ends, the stream ends with ssh.
  void exited.then(() => stream.destroy());
  stream.on("close", () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill();
    }
  });
  const connection = SidecarConnection.fromStream(stream);
  const identity = deps.identity ?? localIdentity();
  try {
    await connection.request({ type: "auth-remote", sessionId: "auth", ...identity });
  } catch (error) {
    connection.close();
    if (error instanceof SidecarError) {
      throw error;
    }
    // ssh (or the relay) gave up before the sidecar answered: say why.
    const code = await Promise.race([exited, delay(2000).then(() => undefined)]);
    const why = errors.trim().split("\n").filter(Boolean).slice(-3).join("; ");
    throw new Error(
      `ssh ${ssh.destination} could not reach the sidecar${code === undefined || code === null ? "" : ` (exit ${code})`}${why === "" ? "" : `: ${why}`}`,
    );
  }
  return connection;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms).unref());
}
