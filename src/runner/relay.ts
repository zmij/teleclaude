import path from "node:path";
import type { Duplex, Readable, Writable } from "node:stream";
import type { SwitchboardConnection } from "../shared/client.js";
import { sandboxSocketPath } from "../shared/sandboxes.js";
import type { SwitchboardTarget } from "../shared/switchboard.js";

/**
 * `teleclaude relay <bot>` (#225, step 13): what a session on another host
 * runs here over SSH (`ssh <account>@<this host> teleclaude relay <bot>`).
 * It connects to the bot's switchboard as the account SSH logged into, the way a
 * session of that account here would: the owner's own socket for the owner
 * (starting the switchboard if none runs), the shared socket with the proof of
 * the OS user for anyone else (`teleclaude join <bot> --socket` set that up).
 * Then it passes bytes between its stdin/stdout and the socket until either
 * side ends. The session on the other end names its own user and host next
 * (`auth-remote`); the relay reads none of it.
 *
 * `--sandbox <profile>` (docs/design/sandboxes.md): it connects to that
 * sandbox profile's socket instead, so whatever comes over it is a sandbox
 * link of the profile; the SSH key's `authorized_keys` entry forces the
 * command, so the other end can't choose another. The switchboard is started
 * first if none runs.
 */

export interface RelayDeps {
  /** The bot, from this account's config. */
  resolve: (bot: string) => Promise<SwitchboardTarget>;
  /** Connects (and proves this account on a shared socket). */
  connect: (target: SwitchboardTarget) => Promise<SwitchboardConnection>;
  stdin: Readable;
  stdout: Writable;
  /** Errors, for ssh's stderr on the other host. */
  err: (line: string) => void;
  /** Connects to a sandbox profile's socket, once the bot's switchboard runs. */
  connectSandbox?: (target: SwitchboardTarget, socket: string) => Promise<SwitchboardConnection>;
}

/** Runs the relay; resolves with the exit code once the connection is over. */
export async function relay(bot: string, deps: RelayDeps, sandbox?: string): Promise<number> {
  let target: SwitchboardTarget;
  try {
    target = await deps.resolve(bot);
  } catch (error) {
    deps.err(`teleclaude relay: ${(error as Error).message}`);
    return 1;
  }
  if (target.bot.remote?.ssh !== undefined) {
    deps.err(
      `teleclaude relay: ${target.bot.name} is reached over ssh from this account too; ` +
        "run the relay on the switchboard's host",
    );
    return 1;
  }
  let sandboxSocket: string | undefined;
  if (sandbox !== undefined) {
    const profile = target.bot.sandboxes?.profiles.get(sandbox);
    if (target.bot.remote !== undefined || profile === undefined) {
      deps.err(
        `teleclaude relay: ${target.bot.name} has no sandbox profile ${sandbox} on this account's switchboard`,
      );
      return 1;
    }
    sandboxSocket = sandboxSocketPath(
      target.bot.fileKey,
      profile,
      path.dirname(target.paths.socket),
    );
  }
  let connection: SwitchboardConnection;
  try {
    connection =
      sandboxSocket === undefined || deps.connectSandbox === undefined
        ? await deps.connect(target)
        : await deps.connectSandbox(target, sandboxSocket);
  } catch (error) {
    deps.err(
      `teleclaude relay: can't reach ${target.bot.name}'s switchboard: ${(error as Error).message}`,
    );
    return 1;
  }
  const socket = connection.release();
  await pipeBoth(deps.stdin, deps.stdout, socket);
  return 0;
}

/** Passes bytes both ways until the socket closes or the input ends. */
function pipeBoth(stdin: Readable, stdout: Writable, socket: Duplex): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (): void => {
      if (done) {
        return;
      }
      done = true;
      stdin.unpipe(socket);
      socket.unpipe(stdout);
      socket.destroy();
      resolve();
    };
    socket.pipe(stdout, { end: false });
    stdin.pipe(socket, { end: false });
    socket.on("close", finish);
    socket.on("error", finish);
    // The other end went away: so does this connection.
    stdin.on("end", finish);
    stdin.on("close", finish);
    stdin.on("error", finish);
  });
}
