/**
 * The `claude plugin` CLI as the runner runs it for the owner's plugin
 * commands (docs/design/headless-runner.md#harness-commands): the
 * runner's own claude, with the session's environment, its arguments as
 * given (no shell), and its input, when there is one, on stdin.
 *
 * It runs as the owner's tool, not as something inside the Claude Code
 * session: the variables Claude Code puts in a session's shell are left out
 * of its environment ({@link SESSION_MARKERS}). The CLI refuses
 * `--accept-command` inside a session so that the model can't accept a
 * marketplace's install command by itself; here the acceptance is the
 * owner's own press in Telegram, which reaches the runner only through the
 * switchboard's owner-only buttons, the same kind of approval the permission
 * relay gives. Only these calls drop the markers: nothing the model runs
 * goes through here.
 */
import { execFile } from "node:child_process";
import type { PluginCli } from "./harness-commands.js";

/**
 * What Claude Code sets in the environment of a session's shell, and so of
 * anything started from it (Claude Code 2.1.341): `CLAUDECODE=1` and
 * `CLAUDE_CODE_CHILD_SESSION` mark a process as inside a session (the CLI
 * names the latter when it ignores an offer "started from a Claude Code
 * session's shell"); the others tie it to that session (its id, process,
 * entry point, messaging socket and token, bridge, worker). None is
 * configuration: `CLAUDE_CONFIG_DIR`, the providers' and the account's
 * variables stay.
 */
export const SESSION_MARKERS: readonly string[] = [
  "CLAUDECODE",
  "CLAUDE_CODE_CHILD_SESSION",
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_CODE_SESSION_ID",
  "CLAUDE_CODE_SESSION_ATTENDED",
  "CLAUDE_CODE_EXECPATH",
  "CLAUDE_CODE_ENVIRONMENT_KIND",
  "CLAUDE_CODE_MESSAGING_SOCKET",
  "CLAUDE_CODE_MESSAGING_TOKEN",
  "CLAUDE_CODE_CHILD_NOTES_DIR",
  "CLAUDE_CODE_WORKER_EPOCH",
  "CLAUDE_CODE_STARTER_READS_FOLDER_SETTINGS",
  "CLAUDE_CODE_BRIDGE_MCP_CARRIER",
  "CLAUDE_CODE_BRIDGE_OWNER_ACCOUNT_UUID",
  "CLAUDE_CODE_BRIDGE_OWNER_ORG_UUID",
  "CLAUDE_PID",
  "CLAUDE_EFFORT",
];

/** An environment for the owner's tool: this one without {@link SESSION_MARKERS}. */
export function ownerToolEnv(
  env: Record<string, string | undefined>,
): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(env)) {
    if (!SESSION_MARKERS.includes(key) && value !== undefined) {
      out[key] = value;
    }
  }
  return out;
}

/** How a program is run: node's execFile, or a fake in tests. */
export type ExecFile = (
  file: string,
  args: string[],
  options: {
    cwd: string;
    env: Record<string, string | undefined>;
    timeout: number;
    maxBuffer: number;
  },
  callback: (error: Error | null, stdout: string, stderr: string) => void,
) => { stdin?: { on(event: "error", listener: () => void): void; end(data: string): void } | null };

/** The `claude plugin` CLI for the owner's plugin commands. */
export function pluginCli(
  claude: string,
  cwd: string,
  env: Record<string, string | undefined> | undefined,
  exec: ExecFile = execFile as unknown as ExecFile,
): PluginCli {
  return {
    run: (args, input) =>
      new Promise((resolve) => {
        const child = exec(
          claude,
          args,
          {
            cwd,
            env: ownerToolEnv({ ...process.env, ...env }),
            timeout: 5 * 60_000,
            // The plugins on offer (`list --available`) run to megabytes.
            maxBuffer: 32 * 1024 * 1024,
          },
          (error, stdout, stderr) => {
            const code =
              error === null
                ? 0
                : typeof (error as NodeJS.ErrnoException & { code?: unknown }).code === "number"
                  ? (error as unknown as { code: number }).code
                  : 1;
            resolve({
              code,
              stdout: String(stdout),
              stderr: error !== null && String(stderr) === "" ? error.message : String(stderr),
            });
          },
        );
        // A value (a secret, maybe) goes on stdin, never in the arguments; no input closes it,
        // so the CLI never waits on it.
        child.stdin?.on("error", () => {});
        child.stdin?.end(input ?? "");
      }),
  };
}
