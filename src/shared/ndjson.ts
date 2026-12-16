/**
 * Newline-delimited JSON framing for the switchboard IPC protocol.
 *
 * Each message is one JSON value followed by `\n`. The decoder accepts input in
 * arbitrary chunks and yields one value per complete line.
 */

/** Default upper bound for a single line, in UTF-16 code units. */
export const DEFAULT_MAX_LINE_LENGTH = 1024 * 1024;

export class NdjsonError extends Error {
  override name = "NdjsonError";
}

/** Serialises one message as a single NDJSON line. */
export function encode(message: unknown): string {
  return `${JSON.stringify(message)}\n`;
}

/** Incremental NDJSON decoder for a single stream. */
export class NdjsonDecoder {
  #buffer = "";
  readonly #maxLineLength: number;

  constructor(maxLineLength = DEFAULT_MAX_LINE_LENGTH) {
    this.#maxLineLength = maxLineLength;
  }

  /**
   * Feeds a chunk and returns the values of every line it completes.
   * Blank lines are skipped. Throws {@link NdjsonError} on a malformed line or
   * when a line exceeds the length limit; the decoder must then be discarded.
   */
  push(chunk: string): unknown[] {
    this.#buffer += chunk;
    const values: unknown[] = [];
    let newline = this.#buffer.indexOf("\n");
    while (newline !== -1) {
      const line = this.#buffer.slice(0, newline).trim();
      this.#buffer = this.#buffer.slice(newline + 1);
      if (line.length > this.#maxLineLength) {
        throw new NdjsonError(`line exceeds ${this.#maxLineLength} characters`);
      }
      if (line !== "") {
        values.push(parseLine(line));
      }
      newline = this.#buffer.indexOf("\n");
    }
    if (this.#buffer.length > this.#maxLineLength) {
      throw new NdjsonError(`line exceeds ${this.#maxLineLength} characters`);
    }
    return values;
  }

  /** True when a partial line is buffered (the stream ended mid-message). */
  get hasPartialLine(): boolean {
    return this.#buffer.trim() !== "";
  }
}

function parseLine(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch (error) {
    throw new NdjsonError(`malformed JSON line: ${(error as Error).message}`);
  }
}
