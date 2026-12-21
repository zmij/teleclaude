/**
 * The runner's side of the envoy (docs/envoy.md): `teleclaude envoy <action>` hands over to the
 * envoy's own bundle (`dist/envoy.mjs`, next to the runner's), and a runner whose bots use an
 * account (`envoy:` in a bot's config) makes sure the envoy runs, as it does the custodian.
 */
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { Config } from "../shared/config.js";
import { traceContextEnv } from "../shared/telemetry/process.js";
import type { TraceContext } from "../shared/telemetry/traces.js";

/** The envoy's bundle, next to the bundle that imports this module (`dist/`). */
export function envoyScript(): string {
  return fileURLToPath(new URL("./envoy.mjs", import.meta.url));
}

/**
 * Runs the envoy's bundle with these arguments, its input and output the terminal's; its exit
 * code. `trace`: the span it runs in, passed on in its environment.
 */
export function runEnvoyCommand(
  args: readonly string[],
  options: { trace?: TraceContext; quiet?: boolean } = {},
): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["--no-deprecation", envoyScript(), ...args], {
      stdio: options.quiet === true ? ["ignore", "ignore", "pipe"] : "inherit",
      env: { ...process.env, ...traceContextEnv(options.trace) },
    });
    let errors = "";
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      errors += chunk;
    });
    child.once("error", (error) => {
      process.stderr.write(`teleclaude: the envoy's bundle can't be run: ${error.message}\n`);
      resolve(1);
    });
    child.once("exit", (code) => {
      if (code !== 0 && errors !== "" && options.quiet === true) {
        process.stderr.write(errors);
      }
      resolve(code ?? 1);
    });
  });
}

/** Whether any of these bots uses an account through the envoy. */
export function botsUseEnvoy(config: Config, bots: readonly (string | undefined)[]): boolean {
  return bots.some((name) => name !== undefined && config.bots.get(name)?.envoy !== undefined);
}
