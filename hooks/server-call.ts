/**
 * Pure helpers for the calls of the MCP server's tools (`teleclaude mcp call`), kept apart from
 * the plugin module so they can be unit-tested (the plugin itself runs only inside Claude Code).
 */

/** What `teleclaude mcp call` answers: its last line of output. */
export interface ServerReply {
  ok?: boolean;
  text?: string;
  isError?: boolean;
  message?: string;
  metered?: { bot?: string; error?: string };
}

/** The reply on the last line of a call's output, or undefined when it gave none. */
export function serverReplyOf(stdout: string): ServerReply | undefined {
  const line = stdout.trim().split("\n").pop() ?? "";
  try {
    const reply = JSON.parse(line) as unknown;
    return reply !== null && typeof reply === "object" && !Array.isArray(reply)
      ? (reply as ServerReply)
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The tool's result when its call gave no answer (it was cut off, ended without one, or could not
 * be waited on). `why` says what happened. For a tool that makes a Telegram message (`sends`) the
 * request may well have reached the switchboard, which carries it out whatever happens to the
 * call: that is never a failure, but an unknown, and the session is told how to check before it
 * sends again, so that a retry does not post the message twice.
 */
export function noAnswer(name: string, why: string, sends: boolean): string {
  if (sends) {
    return (
      `teleclaude: ${name} gave no answer (${why}), so it is not known whether it went out: ` +
      "the switchboard may have sent it, or may still be sending it. Do not send it again " +
      "before checking: read the chat's latest messages with history (for example last: 5) a " +
      "little later, and send again only if it is not there."
    );
  }
  if (/still running after/.test(why)) {
    return `teleclaude: ${name} gave no answer in time (${why}); what it does may still finish.`;
  }
  return `teleclaude: ${why}`;
}
