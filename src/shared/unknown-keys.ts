/**
 * Unknown keys in the owner's files (the config, a bot's settings file, the
 * project file) are ignored with a warning, so a file written for a newer
 * teleclaude still loads on an older one. Requests (a session's tool call,
 * IPC) stay strict: they are checked outside {@link collectUnknownKeys}.
 */

/** The warnings of the parse in progress, while {@link collectUnknownKeys} runs. */
let sink: string[] | undefined;

/** Runs `parse` with unknown keys collected as warnings instead of thrown. */
export function collectUnknownKeys<T>(parse: () => T): { value: T; warnings: string[] } {
  const outer = sink;
  const warnings: string[] = [];
  sink = warnings;
  try {
    return { value: parse(), warnings };
  } finally {
    sink = outer;
  }
}

/**
 * Notes a warning about the owner's file (a value no longer supported, say)
 * while {@link collectUnknownKeys} runs; dropped outside it.
 */
export function noteWarning(message: string): void {
  sink?.push(message);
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
    sink.push(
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
