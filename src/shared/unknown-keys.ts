/**
 * Unknown keys in the owner's files (the config, a bot's settings file, the
 * project file) are ignored with a warning, so a file written for a newer
 * teleclaude still loads on an older one. Requests (a session's tool call,
 * IPC) stay strict: they are checked outside {@link collectUnknownKeys}.
 */

/** The warnings of the parse in progress, while {@link collectUnknownKeys} runs. */
let sink: string[] | undefined;
/** The warnings noted in a {@link setWarningScope}, by scope (a bot's name). */
let scopedSink: Map<string, string[]> | undefined;
/** The scope warnings are noted in now ({@link setWarningScope}). */
let scope: string | undefined;

/**
 * Runs `parse` with unknown keys collected as warnings instead of thrown.
 * `warnings` has them all; `scoped` has those noted in a
 * {@link setWarningScope}, by scope (a bot's own section, say).
 */
export function collectUnknownKeys<T>(parse: () => T): {
  value: T;
  warnings: string[];
  scoped: Map<string, string[]>;
} {
  const outer = sink;
  const outerScoped = scopedSink;
  const warnings: string[] = [];
  const scoped = new Map<string, string[]>();
  sink = warnings;
  scopedSink = scoped;
  try {
    return { value: parse(), warnings, scoped };
  } finally {
    sink = outer;
    scopedSink = outerScoped;
  }
}

/**
 * Sets the scope warnings are noted in from now on (a bot's own section), or
 * none; returns the one before, to restore. Warnings noted in a scope are kept
 * under it in {@link collectUnknownKeys}'s `scoped` too.
 */
export function setWarningScope(name: string | undefined): string | undefined {
  const outer = scope;
  scope = name;
  return outer;
}

function note(message: string): void {
  if (sink === undefined) {
    return;
  }
  sink.push(message);
  if (scope !== undefined && scopedSink !== undefined) {
    const list = scopedSink.get(scope) ?? [];
    list.push(message);
    scopedSink.set(scope, list);
  }
}

/**
 * Notes a warning about the owner's file (a value no longer supported, say)
 * while {@link collectUnknownKeys} runs; dropped outside it.
 */
export function noteWarning(message: string): void {
  note(message);
}

/**
 * Checks `map`'s keys against `known`. Inside {@link collectUnknownKeys} each
 * unknown key is removed from `map` and noted (its path, never its value);
 * outside, the first one is thrown through `fail`.
 */
export function checkUnknownKeys(
  map: Record<string, unknown>,
  known: readonly string[],
  where: string,
  fail: (message: string) => Error,
): void {
  for (const key of Object.keys(map)) {
    if (known.includes(key)) {
      continue;
    }
    const near = closest(key, known);
    if (sink === undefined) {
      throw fail(
        `${where}: unknown key "${key}"${near === undefined ? "" : ` (did you mean "${near}"?)`} (expected: ${known.join(", ")})`,
      );
    }
    delete map[key];
    note(
      `${where}: ignored unknown key "${key}"${near === undefined ? " (written for a newer teleclaude?)" : ` (did you mean "${near}"?)`}`,
    );
  }
}

/** The known key closest to `key`, when it is a likely typo (a small edit distance). */
export function closest(key: string, known: readonly string[]): string | undefined {
  const limit = key.length <= 4 ? 1 : 2;
  let best: string | undefined;
  let bestDistance = limit + 1;
  for (const candidate of known) {
    const distance = editDistance(key.toLowerCase(), candidate.toLowerCase());
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}

function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(
        (previous[j] ?? 0) + 1,
        (current[j - 1] ?? 0) + 1,
        (previous[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[b.length] ?? 0;
}
