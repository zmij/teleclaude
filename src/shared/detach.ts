import { spawn } from "node:child_process";

const DETACHED = "TELECLAUDE_DETACHED";

/**
 * Re-launches this process as an independent one and exits the original, so
 * the survivor is no longer a descendant of whoever started it. Hosts may kill
 * a helper process together with all its descendants; a shared daemon must not
 * go with it. Returns in the re-launched process (and when already detached).
 */
export function detachFromParent(): void {
  if (process.env[DETACHED] === "1") {
    return;
  }
  const child = spawn(process.execPath, [...process.execArgv, ...process.argv.slice(1)], {
    detached: true,
    stdio: "inherit",
    env: { ...process.env, [DETACHED]: "1" },
  });
  child.unref();
  process.exit(0);
}
