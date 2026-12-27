/**
 * The owner's control of a runner's sessions from the switchboard's `/sessions` dialogue
 * (docs/design/spawning.md#the-owners-control): what a `spawns` query lists (the runner's own
 * session and its spawns), and what a `spawn-control` event does to one of them. Stop, Start,
 * Restart, Clear and Model go to the session's conversation, which does them at the end of the
 * turn and says so in the session's topic; End drops a spawn's record and ends its claude at
 * once. The runner's wiring sits behind {@link SpawnControlDeps}, so the logic is tested with
 * fakes.
 */
import {
  clip,
  MAX_CHOICE_TEXT,
  parseSpawnControl,
  type SpawnControl,
  type SpawnControlAnswer,
  type SpawnEntry,
} from "../shared/spawn-query.js";
import type { LaunchPlan } from "./launch.js";
import type { SpawnRecord } from "./spawns.js";

/** What the control needs of a running session's conversation (conversion.ts). */
export interface ControlledConversation {
  readonly stopped: boolean;
  readonly stopping: boolean;
  readonly busy: boolean;
  readonly running: boolean;
  readonly reportedModel: string | undefined;
  restart(): void;
  clear(): void;
  stop(): void;
  start(): void;
  switchModel(model: string): Promise<string | undefined>;
}

/** A session the runner runs now. */
export interface ControlledSession {
  conversation: ControlledConversation;
  /** What its next launch takes: its model and provider. */
  launch: LaunchPlan;
}

export interface SpawnControlDeps {
  /** The runner's own session: its name and folder; none with `session: false`. */
  own?: { name: string; cwd: string };
  /** The sessions it runs now, by name (its own among them, while it runs). */
  sessions(): ReadonlyMap<string, ControlledSession>;
  /** Its spawns' records, in the order they were spawned. */
  records(): readonly SpawnRecord[];
  /** The model the config or the command line gives claude (`--model`), if any. */
  defaultModel?: string;
  /** The runner's provider (`model.provider`). */
  defaultProvider: string;
  /**
   * Ends a spawn: its record goes (persistent or transient), its claude ends, its folder stays.
   * Resolves with its spawn id, when it has one.
   */
  end(name: string): Promise<string | undefined>;
  /** Starts a recorded spawn that isn't running (it couldn't start); rejects with why not. */
  revive(name: string): Promise<void>;
  /** Removes the folder an ended spawn left (`/spawn clean`; leftovers.ts). */
  clean?(control: SpawnControl): Promise<SpawnControlAnswer>;
  /**
   * Restarts the whole runner in its own place (upgrade.ts, RunnerRestart): `idle` once every
   * session is idle, `now` at once, stopping its sessions as on SIGTERM (a running turn is cut
   * and offered again). What it did: `now`, `later`, or `stopping` (it was already).
   */
  restartRunner?(when: "idle" | "now", by: string): "now" | "later" | "stopping";
  log(line: string): void;
}

/** The runner's sessions, its own first: what a `spawns` query answers. */
export function listSpawns(deps: SpawnControlDeps): { sessions: SpawnEntry[] } {
  const sessions = deps.sessions();
  const entry = (
    name: string,
    folder: string,
    fallback: { model?: string; provider?: string },
  ): Omit<SpawnEntry, "lifetime" | "own" | "label"> => {
    const running = sessions.get(name);
    if (running === undefined) {
      const model = fallback.model ?? deps.defaultModel;
      return {
        name,
        running: false,
        ...(model !== undefined && { model }),
        provider: fallback.provider ?? deps.defaultProvider,
        folder,
      };
    }
    const { conversation, launch } = running;
    const model = launch.model ?? deps.defaultModel ?? conversation.reportedModel;
    return {
      name,
      running: conversation.running,
      ...(conversation.stopped && { stopped: true as const }),
      ...(conversation.busy && { busy: true as const }),
      ...(model !== undefined && { model }),
      provider: launch.provider,
      folder,
    };
  };
  return {
    sessions: [
      ...(deps.own === undefined
        ? []
        : [{ ...entry(deps.own.name, deps.own.cwd, {}), own: true as const }]),
      ...deps.records().map(
        (record): SpawnEntry => ({
          ...entry(record.name, record.cwd, {
            ...(record.model !== undefined && { model: record.model }),
            ...(record.provider !== undefined && { provider: record.provider }),
          }),
          lifetime: record.lifetime,
          ...(record.label !== undefined && { label: clip(record.label, MAX_CHOICE_TEXT) }),
        }),
      ),
    ],
  };
}

/** Does what a `spawn-control` event asks; the control is checked again here. */
export async function controlSpawn(
  deps: SpawnControlDeps,
  value: unknown,
): Promise<SpawnControlAnswer> {
  const control = parseSpawnControl(value);
  const { name, action } = control;
  if (action === "restart-runner") {
    // The whole runner, whichever of its sessions was named.
    if (deps.restartRunner === undefined) {
      return { ok: false, reason: "this runner can't restart itself on request" };
    }
    const when = control.when ?? "idle";
    const by = control.by ?? "the owner";
    deps.log(`restart asked by ${by} through runner_restart (when ${when})`);
    return { ok: true, restart: deps.restartRunner(when, by) };
  }
  if (action === "clean") {
    // An ended spawn's folder: no session of the runner's.
    return deps.clean === undefined
      ? { ok: false, reason: "this runner cleans up no folders" }
      : deps.clean(control);
  }
  const own = name === deps.own?.name;
  const record = own ? undefined : deps.records().find((candidate) => candidate.name === name);
  if (!own && record === undefined) {
    return { ok: false, reason: `this runner has no session ${name}` };
  }
  if (action === "end") {
    if (own) {
      return {
        ok: false,
        reason: "the runner's own session can't be ended: stop it instead",
      };
    }
    const ended = await deps.end(name);
    deps.log(`the owner ended spawn ${name}`);
    return { ok: true, ...(ended !== undefined && { ended }) };
  }
  const session = deps.sessions().get(name);
  if (session === undefined) {
    if (action === "start" || action === "restart") {
      try {
        await deps.revive(name);
      } catch (error) {
        return { ok: false, reason: clip((error as Error).message, MAX_CHOICE_TEXT) };
      }
      return { ok: true };
    }
    return {
      ok: false,
      reason: "it isn't running here: it couldn't start (Start tries again)",
    };
  }
  const { conversation } = session;
  switch (action) {
    case "stop":
      if (conversation.stopped || conversation.stopping) {
        return { ok: false, reason: "it is stopped already" };
      }
      conversation.stop();
      return { ok: true };
    case "start":
      if (!conversation.stopped && !conversation.stopping) {
        return { ok: false, reason: "it isn't stopped" };
      }
      conversation.start();
      return { ok: true };
    case "restart":
      conversation.restart();
      return { ok: true };
    case "clear":
      conversation.clear();
      return { ok: true };
    case "model": {
      const refused = await conversation.switchModel(control.model as string);
      return refused === undefined
        ? { ok: true }
        : { ok: false, reason: clip(refused, MAX_CHOICE_TEXT) };
    }
  }
}
