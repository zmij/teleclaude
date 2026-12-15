/**
 * The wrapper's side of Codex (docs/codex.md): when a session runs with Codex models, the
 * wrapper checks the proxy once it is linked to the owner's chat. A proxy that isn't
 * signed in to ChatGPT gets signed in there: the wrapper runs the device-code sign-in and
 * sends the owner the URL and the code. A proxy that is down or missing, or a sign-in that
 * fails, is a warning with a button to try again; the session itself goes on (its turns
 * fail until the proxy answers).
 */

import type { AskButton } from "./asks.js";
import { DEVICE_CODE_HINT, type ProxyHealth } from "./proxy.js";

/** The press labels of the wrapper's Codex messages. */
const PRESS = /^codex:(\d+):(retry)$/;

export interface CodexSignInDeps {
  health: () => Promise<ProxyHealth>;
  signIn: (
    onCode: (url: string, code: string) => void,
  ) => Promise<{ ok: true } | { ok: false; why: string }>;
  send: (
    text: string,
    options: { markdown?: boolean; silent?: boolean; buttons?: AskButton[][] },
  ) => Promise<unknown>;
  log: (line: string) => void;
}

export class CodexSignIn {
  readonly #deps: CodexSignInDeps;
  /** Numbers the messages with a button, so only the latest one's press counts. */
  #offer = 0;
  #busy = false;

  constructor(deps: CodexSignInDeps) {
    this.#deps = deps;
  }

  /** Whether a press is one of these messages' (handled, then). */
  onPress(label: string): boolean {
    const match = PRESS.exec(label);
    if (match === null) {
      return false;
    }
    if (Number(match[1]) !== this.#offer) {
      this.#deps.log("a press under an earlier Codex message; ignored");
      return true;
    }
    void this.check();
    return true;
  }

  /** Checks the proxy and signs it in if it has to; never throws. */
  async check(): Promise<void> {
    if (this.#busy) {
      return;
    }
    this.#busy = true;
    try {
      await this.#check();
    } catch (error) {
      this.#deps.log(`checking the Codex proxy failed: ${(error as Error).message}`);
    } finally {
      this.#busy = false;
    }
  }

  async #check(): Promise<void> {
    const health = await this.#deps.health();
    switch (health.state) {
      case "ready":
        this.#deps.log("the Codex proxy answers and is signed in");
        return;
      case "not-installed":
        await this.#warn(
          "⚠ This session uses Codex models, but the Codex proxy isn't installed. On this machine, run:\n`teleclaude proxy install`",
        );
        return;
      case "down":
        this.#deps.log(`the Codex proxy doesn't answer: ${health.why}`);
        await this.#warn(
          `⚠ This session uses Codex models, but the Codex proxy doesn't answer (${health.why}). On this machine: \`teleclaude proxy status\``,
        );
        return;
      case "signed-out":
        await this.#signIn();
        return;
    }
  }

  async #signIn(): Promise<void> {
    this.#deps.log("the Codex proxy isn't signed in: asking the owner to sign in");
    const result = await this.#deps.signIn((url, code) => {
      void this.#deps.send(
        `🔑 This session uses Codex models: sign the Codex proxy in to your ChatGPT account.\nOpen ${url} and enter the code \`${code}\`\n${DEVICE_CODE_HINT}`,
        { markdown: true },
      );
    });
    if (result.ok) {
      this.#deps.log("the Codex proxy signed in");
      await this.#deps.send("✓ Codex proxy signed in to ChatGPT.", { silent: true });
      return;
    }
    this.#deps.log(`the Codex sign-in failed: ${result.why}`);
    await this.#warn(`⚠ The Codex sign-in didn't complete: ${result.why}`);
  }

  async #warn(text: string): Promise<void> {
    this.#offer += 1;
    await this.#deps.send(text, {
      markdown: true,
      buttons: [[{ text: "Try again", label: `codex:${this.#offer}:retry` }]],
    });
  }
}
