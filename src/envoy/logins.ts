/**
 * Logins under way (docs/design/user-login.md#logging-in): each a conversation between the
 * envoy's flow (QR, or phone and code, then the 2FA password) and its client (`teleclaude envoy
 * login` in a terminal; the bot's login page later). The flow tells its steps (a QR link to show,
 * a question to answer) and waits for the answers; the client takes the steps one by one
 * (`login-next`) and answers (`login-answer`).
 *
 * The answers are secrets: they go into a {@link Secret} as they arrive and to the flow, never
 * into a step, a log line or a span.
 */
import { Secret } from "../shared/config.js";
import type { LoginAsk, LoginStep } from "../shared/envoy.js";

/** The flow's side of a login: what it tells, what it asks. */
export interface LoginChannel {
  /** Shows a QR link; an earlier one the client hasn't taken yet is replaced. */
  qr(url: string, expires: number): void;
  ask(ask: LoginAsk, hint?: string, retry?: boolean): Promise<Secret>;
  signal: AbortSignal;
}

class Conversation {
  readonly account: string;
  readonly controller = new AbortController();
  readonly #steps: LoginStep[] = [];
  #waiter: ((step: LoginStep) => void) | undefined;
  #answer: { resolve(value: Secret): void; reject(error: Error): void } | undefined;
  ended = false;

  constructor(account: string) {
    this.account = account;
  }

  push(step: LoginStep): void {
    if (this.#waiter !== undefined) {
      const waiter = this.#waiter;
      this.#waiter = undefined;
      waiter(step);
      return;
    }
    if (step.kind === "qr") {
      // Only the newest code is worth showing.
      const at = this.#steps.findIndex((each) => each.kind === "qr");
      if (at >= 0) {
        this.#steps.splice(at, 1);
      }
    }
    this.#steps.push(step);
  }

  next(): Promise<LoginStep> {
    const step = this.#steps.shift();
    if (step !== undefined) {
      return Promise.resolve(step);
    }
    if (this.ended) {
      return Promise.resolve({ kind: "failed", error: "the login has ended" });
    }
    if (this.#waiter !== undefined) {
      return Promise.reject(new Error("the login's next step is awaited already"));
    }
    return new Promise((resolve) => {
      this.#waiter = resolve;
    });
  }

  ask(ask: LoginAsk, hint?: string, retry?: boolean): Promise<Secret> {
    if (this.controller.signal.aborted) {
      return Promise.reject(new Error("the login was cancelled"));
    }
    return new Promise((resolve, reject) => {
      this.#answer = { resolve, reject };
      this.push({
        kind: "ask",
        ask,
        ...(hint !== undefined && hint !== "" && { hint }),
        ...(retry === true && { retry }),
      });
    });
  }

  /** Whether the flow waits for an answer now. */
  get asking(): boolean {
    return this.#answer !== undefined;
  }

  answer(text: string): void {
    const pending = this.#answer;
    if (pending === undefined) {
      throw new Error("the login asks nothing now");
    }
    this.#answer = undefined;
    pending.resolve(new Secret(text));
  }

  cancel(): void {
    this.controller.abort();
    const pending = this.#answer;
    this.#answer = undefined;
    pending?.reject(new Error("the login was cancelled"));
  }
}

export class Logins {
  readonly #logins = new Map<string, Conversation>();

  /** Whether a login of this account is under way. */
  busy(account: string): boolean {
    return [...this.#logins.values()].some((each) => each.account === account && !each.ended);
  }

  /**
   * Starts a login: `flow` runs with its channel and ends in a `done` or `failed` step; the
   * login's id is the client's, unique among those under way.
   */
  start(login: string, account: string, flow: (channel: LoginChannel) => Promise<LoginStep>): void {
    if (this.#logins.has(login)) {
      throw new Error(`a login ${login} is under way already`);
    }
    if (this.busy(account)) {
      throw new Error(`account ${account} is being logged in already`);
    }
    const conversation = new Conversation(account);
    this.#logins.set(login, conversation);
    const channel: LoginChannel = {
      qr: (url, expires) => conversation.push({ kind: "qr", url, expires }),
      ask: (ask, hint, retry) => conversation.ask(ask, hint, retry),
      signal: conversation.controller.signal,
    };
    void flow(channel)
      .catch((error: unknown): LoginStep => ({ kind: "failed", error: (error as Error).message }))
      .then((last) => {
        conversation.ended = true;
        conversation.push(last);
      });
  }

  #get(login: string): Conversation {
    const conversation = this.#logins.get(login);
    if (conversation === undefined) {
      throw new Error(`there is no login ${login} under way`);
    }
    return conversation;
  }

  /** The login's next step; a `done` or `failed` one ends it. */
  async next(login: string): Promise<LoginStep> {
    const step = await this.#get(login).next();
    if (step.kind === "done" || step.kind === "failed") {
      this.#logins.delete(login);
    }
    return step;
  }

  answer(login: string, text: string): void {
    this.#get(login).answer(text);
  }

  /** Ends a login; nothing when there is none. */
  cancel(login: string): void {
    const conversation = this.#logins.get(login);
    if (conversation === undefined) {
      return;
    }
    conversation.cancel();
    this.#logins.delete(login);
  }

  cancelAll(): void {
    for (const login of [...this.#logins.keys()]) {
      this.cancel(login);
    }
  }
}
