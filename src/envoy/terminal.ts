/**
 * Reading a secret in a terminal without echo (a login's code, the 2FA password): the prompt on
 * stderr, the characters read raw and never written back. Ctrl-C ends the process as an
 * interrupt; piped input is read a line at a time.
 */
import { createInterface } from "node:readline";

/** What a raw keystroke chunk does to the answer being typed. */
export function applyKeys(
  typed: string,
  chunk: string,
): { typed: string; done?: boolean; interrupted?: boolean } {
  let text = typed;
  for (const char of chunk) {
    if (char === "\u0003") {
      return { typed: text, interrupted: true };
    }
    if (char === "\r" || char === "\n" || char === "\u0004") {
      return { typed: text, done: true };
    }
    if (char === "\u007f" || char === "\b") {
      text = text.slice(0, -1);
      continue;
    }
    if (char >= " ") {
      text += char;
    }
  }
  return { typed: text };
}

export function readSecret(
  prompt: string,
  input: NodeJS.ReadStream = process.stdin,
  output: NodeJS.WriteStream = process.stderr,
): Promise<string> {
  output.write(prompt);
  if (!input.isTTY) {
    return new Promise((resolve, reject) => {
      const lines = createInterface({ input, terminal: false });
      lines.once("line", (line) => {
        lines.close();
        resolve(line.trim());
      });
      lines.once("close", () => reject(new Error("no answer: the input ended")));
    });
  }
  return new Promise((resolve) => {
    let typed = "";
    input.setRawMode(true);
    input.setEncoding("utf8");
    input.resume();
    const onData = (chunk: string): void => {
      const next = applyKeys(typed, chunk);
      typed = next.typed;
      if (next.interrupted === true) {
        finish();
        output.write("\n");
        process.kill(process.pid, "SIGINT");
        return;
      }
      if (next.done === true) {
        finish();
        output.write("\n");
        resolve(typed.trim());
      }
    };
    const finish = (): void => {
      input.off("data", onData);
      input.setRawMode(false);
      input.pause();
    };
    input.on("data", onData);
  });
}
