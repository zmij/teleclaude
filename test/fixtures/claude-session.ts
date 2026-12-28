/**
 * Claude Code's side of a conversation in tests: the conversation is attached to a real
 * {@link ClaudeConnection}, whose stdin lines a test collects, and claude's stdout records are
 * read through it as the neutral events the conversation takes. The records tests write stay
 * claude's own, so the adapter is covered with them.
 */

import type { Conversation } from "../../src/runner/conversion.js";
import { ClaudeConnection } from "../../src/runner/harness/claude.js";

const sessions = new WeakMap<Conversation, { connection: ClaudeConnection; now: () => number }>();

/**
 * Attaches `conversation` to a claude process whose stdin lines go to `write`; `gate`: its tool
 * calls ask the runner first, as the runner's sessions' do.
 */
export function attachClaude(
  conversation: Conversation,
  write: (line: string) => void,
  options: Parameters<Conversation["attach"]>[1],
  now?: () => number,
  connection: { gate?: boolean } = {},
): ClaudeConnection {
  // A later process keeps the clock the first one was given.
  const clock = now ?? sessions.get(conversation)?.now ?? Date.now;
  const claude = new ClaudeConnection(
    write,
    { now: clock, log: () => {}, debug: () => {} },
    connection,
  );
  sessions.set(conversation, { connection: claude, now: clock });
  conversation.attach(claude, options);
  return claude;
}

/** One record of claude's stdout, read by the attached connection and given to `conversation`. */
export function feed(conversation: Conversation, record: Record<string, unknown>): void {
  const attached = sessions.get(conversation);
  if (attached === undefined) {
    throw new Error("feed: the conversation was never attached to claude");
  }
  for (const event of attached.connection.events(record)) {
    conversation.onEvent(event);
  }
}
