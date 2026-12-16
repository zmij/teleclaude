/**
 * The channel between the runner's extension parts and their switchboard
 * parts (docs/design/runner-extensions.md#the-switchboard-part-and-its-runner-parts),
 * on the runner's side: each part's `head` (call, emit), `methods.register`
 * and `on`, and the dispatch of what the switchboard parts send. It goes over
 * one of the runner's links (its own session's when that is linked).
 */
import {
  CHANNEL_NAME,
  CHANNEL_TIMEOUT_MS,
  type ChannelAnswer,
  ChannelError,
  channelTimeout,
  failure,
  type HeadPeer,
  MAX_CHANNEL_CALLS,
  MAX_CHANNEL_TIMEOUT_MS,
  type PartCallEvent,
  type PartEventEvent,
  payloadFits,
  settle,
} from "../shared/extension-channel.js";

/** A link that carries the channel to the switchboard. */
export interface ChannelSender {
  call(
    extension: string,
    method: string,
    input: unknown,
    timeoutMs: number,
  ): Promise<ChannelAnswer>;
  emit(extension: string, event: string, data: unknown): void;
}

/** What a runner part's SDK gets for the channel. */
export interface PartChannelSdk {
  head: {
    call: (method: string, input: unknown, options?: { timeoutMs?: number }) => Promise<unknown>;
    emit: (event: string, data: unknown) => void;
  };
  methods: {
    register: (name: string, handler: (input: unknown, from: HeadPeer) => Promise<unknown>) => void;
  };
  on: (event: string, handler: (data: unknown, from: HeadPeer) => void) => void;
}

interface Part {
  methods: Map<string, (input: unknown, from: HeadPeer) => Promise<unknown>>;
  listeners: Map<string, ((data: unknown, from: HeadPeer) => void)[]>;
  /** Calls to the switchboard part in flight. */
  calls: number;
  /** Calls from it in flight. */
  serving: number;
}

export class RunnerPartChannel {
  readonly #sender: () => ChannelSender | undefined;
  readonly #log: (line: string) => void;
  readonly #parts = new Map<string, Part>();

  constructor(deps: { sender: () => ChannelSender | undefined; log: (line: string) => void }) {
    this.#sender = deps.sender;
    this.#log = deps.log;
  }

  #part(extension: string): Part {
    let part = this.#parts.get(extension);
    if (part === undefined) {
      part = { methods: new Map(), listeners: new Map(), calls: 0, serving: 0 };
      this.#parts.set(extension, part);
    }
    return part;
  }

  /** The channel's part of an extension's runner SDK. */
  sdkFor(extension: string): PartChannelSdk {
    const part = this.#part(extension);
    const name = (what: string, value: string): void => {
      if (!CHANNEL_NAME.test(value)) {
        throw new Error(`${extension}: ${value} is not ${what} name (a-z, 0-9 and -)`);
      }
    };
    return {
      head: {
        call: async (method, input, options = {}) => {
          if (!CHANNEL_NAME.test(method)) {
            throw new ChannelError("unknown-method", `${method} is not a method name`);
          }
          if (!payloadFits(input)) {
            throw new ChannelError("bad-payload", "the input is not JSON of up to 64 KB");
          }
          const sender = this.#sender();
          if (sender === undefined) {
            throw new ChannelError("no-head", "the runner is not linked to its switchboard now");
          }
          if (part.calls >= MAX_CHANNEL_CALLS) {
            throw new ChannelError("busy", `more than ${MAX_CHANNEL_CALLS} calls in flight`);
          }
          part.calls += 1;
          try {
            return settle(
              await sender.call(
                extension,
                method,
                input ?? null,
                channelTimeout(options.timeoutMs),
              ),
            );
          } finally {
            part.calls -= 1;
          }
        },
        emit: (event, data) => {
          name("an event", event);
          if (!payloadFits(data)) {
            throw new ChannelError("bad-payload", "the data is not JSON of up to 64 KB");
          }
          this.#sender()?.emit(extension, event, data ?? null);
        },
      },
      methods: {
        register: (method, handler) => {
          name("a method", method);
          if (part.methods.has(method)) {
            throw new Error(`${extension} registered the method ${method} twice`);
          }
          part.methods.set(method, handler);
        },
      },
      on: (event, handler) => {
        name("an event", event);
        part.listeners.set(event, [...(part.listeners.get(event) ?? []), handler]);
      },
    };
  }

  /** Forgets what a part registered (it failed to start, or stopped). */
  forget(extension: string): void {
    this.#parts.delete(extension);
  }

  /** A switchboard part's call: the registered method's result, or why not. Never rejects. */
  async onCall(event: PartCallEvent, now: number = Date.now()): Promise<ChannelAnswer> {
    const part = this.#parts.get(event.extension);
    const handler = part?.methods.get(event.method);
    if (part === undefined) {
      return { error: `this runner runs no ${event.extension} part`, code: "no-part" };
    }
    if (handler === undefined) {
      return { error: `${event.extension} has no method ${event.method}`, code: "unknown-method" };
    }
    if (part.serving >= MAX_CHANNEL_CALLS) {
      return { error: `more than ${MAX_CHANNEL_CALLS} calls in flight`, code: "busy" };
    }
    const left = Number.isFinite(event.deadline)
      ? Math.min(Math.max(1, event.deadline - now), MAX_CHANNEL_TIMEOUT_MS)
      : CHANNEL_TIMEOUT_MS;
    part.serving += 1;
    let timer: NodeJS.Timeout | undefined;
    try {
      const result = await Promise.race([
        handler(event.input, { bot: event.bot }),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new ChannelError("timeout", "the method ran past its deadline")),
            left,
          );
          timer.unref?.();
        }),
      ]);
      if (!payloadFits(result)) {
        return { error: "the result is not JSON of up to 64 KB", code: "bad-payload" };
      }
      return { result: result ?? null };
    } catch (error) {
      return failure(error);
    } finally {
      clearTimeout(timer);
      part.serving -= 1;
    }
  }

  /** A switchboard part's event for its `on` handlers; dropped when none listens. */
  onEvent(event: PartEventEvent): void {
    for (const handler of this.#parts.get(event.extension)?.listeners.get(event.event) ?? []) {
      try {
        handler(event.data, { bot: event.bot });
      } catch (error) {
        this.#log(
          `extension ${event.extension}: its ${event.event} handler failed: ${(error as Error).message}`,
        );
      }
    }
  }
}
