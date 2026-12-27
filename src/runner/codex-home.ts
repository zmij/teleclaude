/**
 * The `CODEX_HOME` of a Codex session on a sign-in plan (`codex-home`; docs/codex.md#on-a-codex-sign-in-plan):
 * the session's own folder, next to its state file, where Codex keeps its threads, history and
 * caches, with the sign-in linked from the plan's folder. The CLI follows the links: it resolves
 * `auth.json` to the plan's file, locks it there (`auth.json.lock` beside it) and replaces it
 * there by a rename, and it locks `auth.lock` through its link, so every process on the plan (its
 * sessions, and the model calls that run with the plan's folder as their `CODEX_HOME`) reads and
 * refreshes one sign-in under the same locks. A copy per session would sign the others out at
 * the first refresh (it rotates the refresh token).
 *
 * The owner's own Codex settings (`config.toml`, `AGENTS.md`) are linked from the Codex home the
 * session would have had (`$CODEX_HOME`, else `~/.codex`); the CLI writes `config.toml` through
 * the link too. A session keeps its folder across plan switches (only the links change), so it
 * goes on with its thread.
 */
import { lstat, mkdir, readlink, rename, rm, stat, symlink } from "node:fs/promises";
import path from "node:path";
import { CODEX_AUTH_FILE } from "../shared/custody.js";
import { CODEX_HOME_ENV } from "./custody.js";

/** The sign-in's files, linked to the plan's folder: the file, and the CLI's lock beside it. */
export const SIGN_IN_FILES: readonly string[] = [CODEX_AUTH_FILE, "auth.lock"];

/** The owner's Codex settings, linked from the session's usual Codex home when it has them. */
export const SHARED_FILES: readonly string[] = ["config.toml", "AGENTS.md"];

/** A session's Codex home for sign-in plans, beside its state file (`runner-<key>.json`). */
export function sessionCodexHome(stateFile: string): string {
  const base = path.basename(stateFile, ".json").replace(/^runner-/, "");
  return path.join(path.dirname(stateFile), `codex-home-${base}`);
}

/** The Codex home a session has without a plan: `$CODEX_HOME`, else `~/.codex`. */
export function usualCodexHome(
  env: Readonly<Record<string, string | undefined>>,
  home: string,
): string {
  return env[CODEX_HOME_ENV] || path.join(home, ".codex");
}

/**
 * Makes the session's Codex home (`home`) run on the sign-in in a plan's folder (`plan`): the
 * folder made (only its user may enter), the sign-in's files linked to the plan's, the owner's
 * settings linked from `usual`. Returns the session's environment for it. A link already right
 * stays; another is replaced at once (a new link renamed over it), so a process never finds
 * none.
 */
export async function linkCodexHome(
  home: string,
  plan: string,
  usual: string,
): Promise<Record<string, string>> {
  await mkdir(home, { recursive: true, mode: 0o700 });
  for (const file of SIGN_IN_FILES) {
    await pointAt(path.join(home, file), path.join(plan, file));
  }
  if (path.resolve(usual) !== path.resolve(home)) {
    for (const file of SHARED_FILES) {
      const link = path.join(home, file);
      const own = await lstat(link).catch(() => undefined);
      if (own !== undefined && !own.isSymbolicLink()) {
        // The session's own: the owner put it there.
        continue;
      }
      const target = path.join(usual, file);
      if (
        await stat(target).then(
          (found) => found.isFile(),
          () => false,
        )
      ) {
        await pointAt(link, target);
      } else if (own !== undefined) {
        await rm(link, { force: true });
      }
    }
  }
  return { [CODEX_HOME_ENV]: home };
}

/** Makes `link` a symbolic link to `target`, replacing what is there in one rename. */
async function pointAt(link: string, target: string): Promise<void> {
  const now = await readlink(link).catch(() => undefined);
  if (now === target) {
    return;
  }
  const fresh = `${link}.${process.pid}.${Date.now()}.link`;
  await symlink(target, fresh);
  try {
    await rename(fresh, link);
  } catch (error) {
    await rm(fresh, { force: true });
    throw error;
  }
}
