/**
 * `teleclaude switchboard --bot <name>`: the bot's switchboard in the foreground, of this
 * version (`dist/switchboard.mjs`, next to the runner's bundle), as its service runs it
 * (`teleclaude service install --switchboard`). The service runs it through the
 * `~/.local/bin/teleclaude` launcher, so each start takes the plugin version installed then.
 *
 * The switchboard gets `--service`: it stays in the foreground, and when another switchboard
 * already serves the bot it waits for that one to exit and takes over, rather than exit and be
 * started again. This process passes on the signals that stop it (the unit's `KillMode=mixed`
 * and launchd signal only this one) and exits with the switchboard's code.
 */
import { type ChildProcess, spawn as nodeSpawn } from "node:child_process";
import { switchboardScript } from "../shared/switchboard.js";
import { switchboardEnv } from "../shared/switchboard-env.js";

export interface RunSwitchboardDeps {
  spawn?: (command: string, args: readonly string[], env: NodeJS.ProcessEnv) => ChildProcess;
  /** Where the signals come from (this process). */
  signals?: Pick<NodeJS.Process, "on" | "off">;
  err?: (line: string) => void;
}

/** Signals passed on to the switchboard. */
export const FORWARDED_SIGNALS = ["SIGTERM", "SIGINT", "SIGHUP"] as const;

/** The switchboard's command line, as run here. */
export function switchboardCommand(bot: string, script = switchboardScript()): string[] {
  return [process.execPath, "--no-deprecation", script, "--bot", bot, "--service"];
}

export function runSwitchboard(bot: string, deps: RunSwitchboardDeps = {}): Promise<number> {
  const spawn =
    deps.spawn ?? ((command, args, env) => nodeSpawn(command, args, { stdio: "inherit", env }));
  const signals = deps.signals ?? process;
  const err = deps.err ?? ((line: string) => process.stderr.write(`${line}\n`));
  const [command, ...args] = switchboardCommand(bot) as [string, ...string[]];
  return new Promise((resolve) => {
    const child = spawn(command, args, switchboardEnv(process.env));
    const forward = (signal: NodeJS.Signals) => {
      child.kill(signal);
    };
    for (const signal of FORWARDED_SIGNALS) {
      signals.on(signal, forward);
    }
    const done = (code: number) => {
      for (const signal of FORWARDED_SIGNALS) {
        signals.off(signal, forward);
      }
      resolve(code);
    };
    child.once("error", (error) => {
      err(`teleclaude switchboard: the switchboard's bundle can't be run: ${error.message}`);
      done(1);
    });
    child.once("exit", (code, signal) => {
      done(code ?? (signal === null ? 1 : 128 + signalNumber(signal)));
    });
  });
}

function signalNumber(signal: NodeJS.Signals): number {
  return signal === "SIGTERM" ? 15 : signal === "SIGINT" ? 2 : signal === "SIGHUP" ? 1 : 0;
}
