/**
 * A harness session's turns as spans (docs/observability.md#traces), as the runner sees them on
 * the harness's output: each turn an `invoke_agent <session>` client span (the OpenTelemetry GenAI
 * conventions' agent invocation), from its first work to its end, and each tool call in it an
 * `execute_tool <tool>` span, from the call to its result.
 *
 * A turn's parent is the span current when the runner wrote the input that started it (the
 * consumer span of the switchboard's event that brought the owner's message, itself the child of
 * the switchboard's span of the Telegram update); a turn the runner didn't start (a connect, a
 * resumed session's) starts a trace of its own.
 *
 * Only names, ids, the model, counts and how it ended go on them: never the input, the answer, a
 * tool's arguments or its output.
 */
import { genAiProvider } from "../shared/telemetry/genai.js";
import type { Span, SpanContext, Tracer } from "../shared/telemetry/traces.js";
import type { HarnessEvent, HarnessSession } from "./harness/events.js";

/** The harness's events that show a turn of the session running. */
const TURN_WORK: ReadonlySet<HarnessEvent["type"]> = new Set([
  "init",
  "delta",
  "message",
  "text",
  "tool",
  "api-error",
  "taken",
  "results",
]);

/** The conventions' operation for a turn. */
export const INVOKE_AGENT = "invoke_agent";

export interface TurnTracesInfo {
  /** The harness (`claude`, `codex`). */
  harness: string;
  /** The session's name: the agent's. */
  session?: string;
  /** Who answers it: `codex`, else Anthropic. */
  provider?: string;
  /** The custody plan it runs on, if any. */
  plan?: string;
}

/** The turns of one harness process. */
export class TurnTraces {
  readonly #tracer: Tracer;
  readonly #info: TurnTracesInfo;
  #turn: Span | undefined;
  #tools = new Map<string, Span>();
  #calls = 0;
  /** The span current when the runner last wrote input, for the turn it starts. */
  #pending: Span | SpanContext | undefined;

  constructor(tracer: Tracer, info: TurnTracesInfo) {
    this.#tracer = tracer;
    this.#info = info;
  }

  /** The runner writes input: a turn it starts is the child of the span current now. */
  sent(): void {
    if (this.#turn === undefined) {
      this.#pending = this.#tracer.current ?? this.#pending;
    }
  }

  /** One event of the harness's output. */
  observe(event: HarnessEvent): void {
    if (!this.#tracer.enabled) {
      return;
    }
    if (this.#turn === undefined && TURN_WORK.has(event.type)) {
      this.#start();
    }
    const turn = this.#turn;
    if (turn === undefined) {
      return;
    }
    switch (event.type) {
      case "init":
        if (event.model !== undefined) {
          turn.setAttributes({
            "gen_ai.request.model": event.model,
            "gen_ai.response.model": event.model,
          });
        }
        return;
      case "tool": {
        this.#calls += 1;
        const key = event.call.id ?? `#${this.#calls}`;
        this.#tools.get(key)?.end();
        this.#tools.set(
          key,
          this.#tracer.start(`execute_tool ${event.call.name}`, {
            kind: "internal",
            parent: turn,
            attributes: {
              "gen_ai.operation.name": "execute_tool",
              "gen_ai.tool.name": event.call.name,
              "gen_ai.tool.call.id": event.call.id,
            },
          }),
        );
        return;
      }
      case "results":
        for (const id of event.ids) {
          const tool = this.#tools.get(id);
          if (tool !== undefined) {
            this.#tools.delete(id);
            tool.setAttribute("teleclaude.outcome", "done");
            tool.end();
          }
        }
        return;
      case "api-error":
        turn.setAttributes({ "teleclaude.api_error": event.kind, "error.type": event.kind });
        return;
      case "turn-end": {
        const failed = event.end.outcome === "failed";
        turn.setAttributes({
          "teleclaude.outcome": event.end.outcome,
          "teleclaude.answered": event.end.answered,
          "teleclaude.tool_calls": this.#calls,
          ...(event.end.reason !== undefined && { "teleclaude.reason": event.end.reason }),
        });
        if (failed) {
          const kind = event.end.reason ?? "failed";
          turn.setAttribute("error.type", kind);
          turn.fail(kind);
        }
        this.#end("ended");
        return;
      }
      default:
        return;
    }
  }

  /** The harness exited: a turn under way ends with it. */
  exited(): void {
    const turn = this.#turn;
    if (turn === undefined) {
      return;
    }
    turn.setAttributes({
      "teleclaude.outcome": "exited",
      "teleclaude.tool_calls": this.#calls,
      "error.type": "exited",
    });
    turn.fail("exited");
    this.#end("exited");
  }

  #start(): void {
    const provider = this.#info.provider ?? "anthropic";
    this.#turn = this.#tracer.start(
      this.#info.session === undefined ? INVOKE_AGENT : `${INVOKE_AGENT} ${this.#info.session}`,
      {
        kind: "client",
        parent: this.#pending ?? null,
        attributes: {
          "gen_ai.operation.name": INVOKE_AGENT,
          "gen_ai.agent.name": this.#info.session,
          "gen_ai.provider.name": genAiProvider(provider),
          "teleclaude.harness": this.#info.harness,
          "teleclaude.plan": this.#info.plan,
        },
      },
    );
    this.#pending = undefined;
    this.#calls = 0;
  }

  /** Ends the turn, and its tool calls still open (`how` they ended). */
  #end(how: string): void {
    for (const tool of this.#tools.values()) {
      tool.setAttributes({ "teleclaude.outcome": how, "error.type": how });
      tool.fail(how);
      tool.end();
    }
    this.#tools.clear();
    this.#turn?.end();
    this.#turn = undefined;
  }
}

/**
 * A harness session whose input the turn spans hear of ({@link TurnTraces.sent}): what the
 * runner's hooks get in its place.
 */
export function tracedSession(session: HarnessSession, traces: TurnTraces): HarnessSession {
  const recap = session.recap;
  const pass = session.pass;
  return {
    send: (text) => {
      traces.sent();
      session.send(text);
    },
    interrupt: () => session.interrupt(),
    answer: (id, answer) => session.answer(id, answer),
    listCommands: () => session.listCommands(),
    setModel: (model) => session.setModel(model),
    ...(recap !== undefined && {
      recap: () => {
        traces.sent();
        recap.call(session);
      },
    }),
    // The gate's answer goes through, or every gated tool call waits for it forever.
    ...(session.gatesTools !== undefined && { gatesTools: session.gatesTools }),
    ...(pass !== undefined && { pass: (id: string) => pass.call(session, id) }),
  };
}
