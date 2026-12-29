/**
 * The owner's control of a runner session from its own topic
 * (docs/design/headless-runner.md#session-control): `/model` (a picker of the runner's models,
 * or a switch to one), `/restart_session` (claude again, `--resume`d), `/clear` (a new
 * conversation), and stopping and starting its claude. Each takes effect at the end of the
 * turn. The conversation (conversion.ts) decides when; the runner does it through
 * {@link SessionControl}. `/progress` (how much tool activity the session shows) is the
 * conversation's own: it needs nothing of the runner.
 */

import { RUNNER_PROGRESS, type RunnerProgress } from "../shared/config.js";
import type { ProviderModels } from "../shared/spawn.js";
import type { AskButton } from "./asks.js";

/** What the runner does for a session's control: the conversation calls it at a turn boundary. */
export interface SessionControl {
  /** The model its next launch takes (absent: the config's, or claude's own) and its provider. */
  model(): { name?: string; provider: string };
  /** The models to pick from, by provider (the runner's catalog, after `spawn.models`). */
  models(): ProviderModels[];
  /** The provider that offers `model` here (the session's own first), else why none does. */
  choose(model: string): Promise<{ provider: string } | { error: string }>;
  /**
   * The session runs `model` on `provider` from now on: its next launches take it, and it is
   * kept (a spawn's record; the runner's config for its own session). Resolves with a note for
   * the owner when keeping it failed or won't last.
   */
  setModel(model: string, provider: string): Promise<string | undefined>;
  /** Starts claude again now, on its next launch's settings; `fresh`: a new conversation. */
  relaunch(fresh: boolean): void;
  /** Stops its claude, kept stopped (a restart of the runner too) until {@link start}. */
  stop(): void;
  /** Starts its claude again, `--resume`d. */
  start(): void;
  /**
   * `/restart_runner`: the whole runner restarts in its own place at every session's edge
   * (`now` when they are), on the installed plugin version, its config read again; `stopping`
   * when it is stopping already.
   */
  restartRunner(): "now" | "later" | "stopping";
}

/** The stdin line that switches claude's model (stream-json control request, Claude Code 2.1.341). */
export function setModelLine(requestId: string, model: string): string {
  return JSON.stringify({
    type: "control_request",
    request_id: requestId,
    request: { subtype: "set_model", model },
  });
}

/** The prefix of a set_model request's id: its answer is the runner's. */
export const SET_MODEL_REQUEST = "teleclaude-model-";

/** The model a `system`/`init` record reports, if any. */
export function initModelOf(record: Record<string, unknown>): string | undefined {
  return typeof record.model === "string" && record.model !== "" ? record.model : undefined;
}

/** A provider's name as the picker shows it. */
export function providerName(provider: string): string {
  return provider === "anthropic" ? "Anthropic" : provider === "codex" ? "Codex" : provider;
}

/** Telegram's most buttons under one message. */
export const MAX_BUTTONS = 100;
/** Buttons per row in the picker. */
const ROW = 2;

/** One model of the picker, and the button that picks it. */
export interface ModelChoice {
  provider: string;
  model: string;
}

/** The label of the button that picks `model` on `provider`. */
export function modelLabel(choice: ModelChoice): string {
  return `model:${choice.provider}:${choice.model}`;
}

/** The choice a picker button's label names, if it is one. */
export function modelOfLabel(label: string): ModelChoice | undefined {
  const match = /^model:([a-z]+):(.+)$/.exec(label);
  return match === null ? undefined : { provider: match[1] ?? "", model: match[2] ?? "" };
}

/**
 * What `/model` shows: the model the session is on, and the models to pick from, grouped by
 * provider; a provider that can't be used here says why.
 */
export function modelPickerText(
  current: { name?: string; provider: string },
  list: readonly ProviderModels[],
  switching?: ModelChoice,
): string {
  const on = `Model: ${current.name ?? "the default"} (${providerName(current.provider)})`;
  const head =
    switching === undefined
      ? `${on}.`
      : `${on}, switching to ${switching.model} (${providerName(switching.provider)}) at the end of the turn.`;
  const lines = list.map((entry) =>
    entry.available
      ? `${providerName(entry.provider)}: ${entry.models.length === 0 ? "no models" : entry.models.join(", ")}${entry.fallback === true ? " (built-in list)" : ""}`
      : `${providerName(entry.provider)}: unavailable (${entry.reason ?? "unknown"})`,
  );
  const shown = modelButtons(list, current).flat().length;
  const tail =
    shown < pickable(list, current).length
      ? "\nNot every model fits under this message: /model <name> picks any."
      : "\n/model <name> picks one too.";
  return [head, ...lines].join("\n") + tail;
}

/**
 * The buttons under `/model`: a row (or more) per available provider, its models in order, the
 * current one left out; no more than Telegram takes under one message.
 */
export function modelButtons(
  list: readonly ProviderModels[],
  current: { name?: string; provider: string },
): AskButton[][] {
  const choices = pickable(list, current).slice(0, MAX_BUTTONS);
  const several = new Set(choices.map((choice) => choice.provider)).size > 1;
  const rows: AskButton[][] = [];
  let row: AskButton[] = [];
  for (const choice of choices) {
    if (row.length === ROW || (row.length > 0 && row[0]?.label.split(":")[1] !== choice.provider)) {
      rows.push(row);
      row = [];
    }
    row.push({
      text: several ? `${choice.model} · ${providerName(choice.provider)}` : choice.model,
      label: modelLabel(choice),
    });
  }
  if (row.length > 0) {
    rows.push(row);
  }
  return rows;
}

/** The models the session may switch to: every available provider's, but the current one. */
function pickable(
  list: readonly ProviderModels[],
  current: { name?: string; provider: string },
): ModelChoice[] {
  return list.flatMap((entry) =>
    entry.available
      ? entry.models
          .filter((model) => !(model === current.name && entry.provider === current.provider))
          .map((model) => ({ provider: entry.provider, model }))
      : [],
  );
}

/** What each progress display shows, for `/progress`. */
const PROGRESS_ABOUT: Readonly<Record<RunnerProgress, string>> = {
  none: "no tool activity",
  line: "one line per turn, edited as tools run",
  throttled: "one line per turn, edited at most every progress-interval (15 s by default)",
  summary: "one line per turn when it ends, with its tool counts",
  each: "a message for each batch of tool calls",
};

/** The label of the button that switches the progress display to `mode`. */
export function progressLabel(mode: RunnerProgress): string {
  return `progress:${mode}`;
}

/** Whether `value` names a progress display: `none`, `line`, `throttled`, `summary` or `each`. */
export function isRunnerProgress(value: string | undefined): value is RunnerProgress {
  return value !== undefined && (RUNNER_PROGRESS as readonly string[]).includes(value);
}

/** The progress display a `/progress` button's label names, if it is one. */
export function progressOfLabel(label: string): RunnerProgress | undefined {
  const mode = /^progress:([a-z]+)$/.exec(label)?.[1];
  return isRunnerProgress(mode) ? mode : undefined;
}

/** What `/progress` shows: the session's progress display, and the others to switch to. */
export function progressText(current: RunnerProgress): string {
  const others = RUNNER_PROGRESS.filter((mode) => mode !== current).map(
    (mode) => `${mode}: ${PROGRESS_ABOUT[mode]}`,
  );
  return [
    `Progress: ${current} (${PROGRESS_ABOUT[current]}).`,
    ...others,
    `/progress ${RUNNER_PROGRESS.join("|")} switches; it holds until the runner restarts.`,
  ].join("\n");
}

/** The buttons under `/progress`: one per other display. */
export function progressButtons(current: RunnerProgress): AskButton[][] {
  return [
    RUNNER_PROGRESS.filter((mode) => mode !== current).map((mode) => ({
      text: mode,
      label: progressLabel(mode),
    })),
  ];
}
