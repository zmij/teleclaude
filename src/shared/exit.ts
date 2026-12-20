/**
 * Ending a command-line process without losing its output.
 *
 * `process.exit` ends the process at once, and output written to a pipe is written
 * asynchronously: whatever the pipe hasn't taken yet (beyond its 64 KiB buffer) is lost. A
 * reader then sees cut-off output, such as `teleclaude mcp list`'s tool list read by the plugin.
 */

/** The streams to flush: stdout and stderr, or stand-ins in tests. */
export interface Flushable {
  write(chunk: string, callback: (error?: Error | null) => void): boolean;
}

/** Waits until everything written to each stream so far has been handed on. */
export function flushed(streams: readonly Flushable[]): Promise<void> {
  return Promise.all(
    streams.map(
      (stream) =>
        new Promise<void>((resolve) => {
          // An empty write's callback runs once the writes queued before it are done (or failed:
          // a closed pipe has no reader left to lose output for).
          stream.write("", () => resolve());
        }),
    ),
  ).then(() => undefined);
}

/** Exits with `code` once stdout and stderr have been flushed. */
export async function exitFlushed(code: number): Promise<never> {
  await flushed([process.stdout, process.stderr]);
  process.exit(code);
}
