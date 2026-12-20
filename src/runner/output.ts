/**
 * The output part of the runner (docs/design/harness-adapters.md): the session's output as a
 * stream of neutral events, handed to each of its consumers in turn (the conversation that
 * renders it into the owner's chats, the briefs). Nothing here knows which harness runs, nor
 * anything of Telegram.
 */

import type { HarnessEvent } from "./harness/events.js";

/** One consumer of the session's output. */
export type OutputConsumer = (event: HarnessEvent) => void;

/** The session's output, fanned out to its consumers. */
export class SessionOutput {
  readonly #consumers: { name: string; consume: OutputConsumer }[] = [];
  readonly #log: (line: string) => void;

  constructor(log: (line: string) => void) {
    this.#log = log;
  }

  /** Adds a consumer: it gets each event after those added before it. */
  add(name: string, consume: OutputConsumer): this {
    this.#consumers.push({ name, consume });
    return this;
  }

  /** One event of the session's output, to every consumer; one that fails stops no other. */
  emit(event: HarnessEvent): void {
    for (const { name, consume } of this.#consumers) {
      try {
        consume(event);
      } catch (error) {
        this.#log(`${name} failed on the session's ${event.type}: ${(error as Error).message}`);
      }
    }
  }
}
