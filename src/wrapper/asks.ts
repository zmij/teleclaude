/**
 * Questions and permission requests of the wrapped session, put to the owner
 * in Telegram (#203). claude runs with `--permission-prompt-tool stdio`, so
 * whenever it would ask in a terminal it writes a `can_use_tool` control
 * request on stdout instead: for a tool that needs the owner's permission,
 * and for AskUserQuestion. Each becomes a message with buttons in the owner's
 * chat, and the answer goes back as the control response.
 *
 * A permission is answered only by a press of that request's Allow or Deny
 * button (the sidecar passes on only the owner's presses under the wrapper's
 * own messages), never by text. A question takes a press of one of its
 * options, or the owner's next message (typed, or a voice note's transcript)
 * as a free answer. An unanswered request waits; /stop (claude cancels it) or
 * claude exiting ends it. Nothing here logs what was asked or answered.
 */
import type { SessionEvent } from "../shared/protocol.js";

export type ButtonPressEvent = Extract<SessionEvent, { type: "button-press" }>;

/** A callback button: its text and the label a press reports. */
export interface AskButton {
  text: string;
  label: string;
}

/** Where questions go: the owner's chat (the session's topic in it). */
export interface AskOut {
  /** Sends a message with buttons only the owner may press; its ids, or undefined on failure. */
  send(
    text: string,
    options: { html?: boolean; silent?: boolean; buttons?: AskButton[][] },
  ): Promise<number[] | undefined>;
  /** Edits one of the wrapper's messages: its text, and its buttons (or none). */
  edit(
    messageId: number,
    text: string,
    options?: { html?: boolean; buttons?: AskButton[][]; removeButtons?: boolean },
  ): Promise<void>;
}

export interface AsksDeps {
  out: AskOut;
  /** Writes a line to claude's stdin (the control response). */
  respond(line: string): void;
  /** Runs a Telegram step in the conversation's order. */
  enqueue(step: () => Promise<void>): void;
  /** Something now waits for the owner, or nothing does any more. */
  onWaiting(waiting: boolean): void;
  log(line: string): void;
  debug(line: string): void;
}

/** Telegram's longest button text. */
const BUTTON_TEXT_MAX = 64;
/** The most of a command or a tool's input a permission request shows. */
export const MAX_SHOWN_INPUT = 1_500;
/** What claude is told when the owner denies a permission. */
export const DENIED_MESSAGE = "The owner denied this in Telegram.";

/** The stdin line answering one of claude's control requests. */
export function controlResponse(requestId: string, response: Record<string, unknown>): string {
  return JSON.stringify({
    type: "control_response",
    response: { subtype: "success", request_id: requestId, response },
  });
}

/** The stdin line refusing a control request the wrapper does not handle. */
export function controlError(requestId: string, error: string): string {
  return JSON.stringify({
    type: "control_response",
    response: { subtype: "error", request_id: requestId, error },
  });
}

interface Option {
  label: string;
  description?: string;
}

interface Question {
  question: string;
  header?: string;
  options: Option[];
  multiSelect: boolean;
}

/** AskUserQuestion's questions, or undefined when they are not what the tool takes. */
export function parseQuestions(input: Record<string, unknown>): Question[] | undefined {
  const raw = input.questions;
  if (!Array.isArray(raw) || raw.length === 0) {
    return undefined;
  }
  const questions: Question[] = [];
  for (const item of raw) {
    if (item === null || typeof item !== "object") {
      return undefined;
    }
    const q = item as Record<string, unknown>;
    if (typeof q.question !== "string" || q.question.trim() === "" || !Array.isArray(q.options)) {
      return undefined;
    }
    const options: Option[] = [];
    for (const o of q.options as unknown[]) {
      if (o === null || typeof o !== "object") {
        return undefined;
      }
      const option = o as Record<string, unknown>;
      if (typeof option.label !== "string" || option.label.trim() === "") {
        return undefined;
      }
      options.push({
        label: option.label,
        ...(typeof option.description === "string" &&
          option.description.trim() !== "" && { description: option.description }),
      });
    }
    questions.push({
      question: q.question,
      ...(typeof q.header === "string" && q.header.trim() !== "" && { header: q.header }),
      options,
      multiSelect: q.multiSelect === true,
    });
  }
  return questions;
}

/** The footer under a question: a typed message answers it too. */
export const TYPE_HINT = "Or type your own answer.";

/** Text as HTML: exactly what it says, no formatting. */
function plain(text: string): string {
  return text.replace(/[&<>]/g, (c) => (c === "&" ? "&amp;" : c === "<" ? "&lt;" : "&gt;"));
}

/** Text in a code block, cut at MAX_SHOWN_INPUT. */
function inCode(text: string): string {
  const shown = text.length > MAX_SHOWN_INPUT ? `${text.slice(0, MAX_SHOWN_INPUT - 1)}…` : text;
  return `<pre>${plain(shown)}</pre>`;
}

function buttonText(text: string): string {
  const chars = Array.from(text.replace(/\s+/g, " ").trim());
  return chars.length <= BUTTON_TEXT_MAX
    ? chars.join("")
    : `${chars.slice(0, BUTTON_TEXT_MAX - 1).join("")}…`;
}

/**
 * What a permission request shows: the tool, what claude says it does, and
 * what it would run or touch, so the owner knows what they allow. This is
 * the owner's private chat, and it is the same as a terminal shows.
 */
export function permissionText(request: Record<string, unknown>): string {
  const tool = typeof request.tool_name === "string" ? request.tool_name : "a tool";
  const shownName = typeof request.display_name === "string" ? request.display_name : tool;
  const input = (
    request.input !== null && typeof request.input === "object" ? request.input : {}
  ) as Record<string, unknown>;
  const str = (key: string): string | undefined =>
    typeof input[key] === "string" && (input[key] as string).trim() !== ""
      ? (input[key] as string)
      : undefined;
  const lines = [`🔐 <b>Allow ${plain(shownName)}?</b>`];
  const description =
    typeof request.description === "string" && request.description.trim() !== ""
      ? request.description
      : str("description");
  if (description !== undefined) {
    lines.push(plain(description.split("\n")[0] ?? ""));
  }
  const command = str("command");
  const file = str("file_path") ?? str("notebook_path") ?? str("path");
  const url = str("url");
  if (tool === "Bash" && command !== undefined) {
    lines.push(inCode(command));
  } else if (file !== undefined) {
    lines.push(`📄 ${plain(file)}`);
  } else if (url !== undefined) {
    lines.push(`🌐 ${plain(url)}`);
  } else if (Object.keys(input).length > 0) {
    lines.push(inCode(JSON.stringify(input, null, 1)));
  }
  if (typeof request.blocked_path === "string" && request.blocked_path !== "") {
    lines.push(`Outside the allowed folders: ${plain(request.blocked_path)}`);
  }
  return lines.join("\n");
}

/** An answered question, as its message keeps it. */
function answered(question: Question, answers: Record<string, string>): string {
  return `${plain(question.question)}\n✅ Answered: ${plain(answers[question.question] ?? "")}`;
}

interface Pending {
  key: number;
  requestId: string;
  input: Record<string, unknown>;
  /** The message it is asked in, once sent. */
  messageId?: number;
  text: string;
  /** A question (AskUserQuestion); absent for a permission. */
  questions?: Question[];
  index: number;
  answers: Record<string, string>;
  /** Options picked so far (a question with several answers). */
  picked: Set<number>;
}

export class Asks {
  readonly #deps: AsksDeps;
  readonly #pending = new Map<number, Pending>();
  #nextKey = 1;
  #waiting = false;

  constructor(deps: AsksDeps) {
    this.#deps = deps;
  }

  /** Whether something waits for the owner. */
  get waiting(): boolean {
    return this.#pending.size > 0;
  }

  /** A control request from claude's stdout. */
  onControlRequest(record: Record<string, unknown>): void {
    const requestId = record.request_id;
    const request = record.request;
    if (typeof requestId !== "string" || request === null || typeof request !== "object") {
      this.#deps.log("a malformed control request from claude; ignored");
      return;
    }
    const body = request as Record<string, unknown>;
    if (body.subtype !== "can_use_tool") {
      this.#deps.debug(`control request ${String(body.subtype)}: not handled`);
      this.#deps.respond(controlError(requestId, "not handled by the teleclaude wrapper"));
      return;
    }
    const input = (
      body.input !== null && typeof body.input === "object" ? body.input : {}
    ) as Record<string, unknown>;
    const pending: Pending = {
      key: this.#nextKey++,
      requestId,
      input,
      text: "",
      index: 0,
      answers: {},
      picked: new Set(),
    };
    if (body.tool_name === "AskUserQuestion") {
      const questions = parseQuestions(input);
      if (questions === undefined) {
        this.#deps.respond(
          controlResponse(requestId, {
            behavior: "deny",
            message: "The question could not be shown in Telegram: it is not in the expected form.",
          }),
        );
        return;
      }
      pending.questions = questions;
      this.#deps.log("a question for the owner");
    } else {
      pending.text = permissionText(body);
      this.#deps.log(`a permission request for the owner (${String(body.tool_name)})`);
    }
    this.#pending.set(pending.key, pending);
    this.#changed();
    this.#show(pending);
  }

  /** claude no longer needs an answer (the turn was interrupted). */
  onCancel(requestId: string): void {
    for (const pending of this.#pending.values()) {
      if (pending.requestId === requestId) {
        this.#close(pending, "⏹ Cancelled.");
      }
    }
  }

  /**
   * The owner stopped the turn: whatever waits is denied (claude cancels it
   * too, after the interrupt) and its message says so.
   */
  stopAll(): void {
    for (const pending of [...this.#pending.values()]) {
      this.#deps.respond(
        controlResponse(pending.requestId, {
          behavior: "deny",
          message: "The owner stopped the turn.",
        }),
      );
      this.#close(pending, "⏹ Stopped.");
    }
  }

  /** claude exited: nothing it asked can be answered any more. */
  dropAll(): void {
    for (const pending of [...this.#pending.values()]) {
      this.#close(pending, "✗ claude stopped before the answer.");
    }
  }

  /** The owner's press under one of the wrapper's messages. */
  onPress(event: ButtonPressEvent): void {
    const match = /^ask:(\d+):(.+)$/.exec(event.label);
    const pending = match === null ? undefined : this.#pending.get(Number(match[1]));
    if (match === null || pending === undefined || pending.messageId !== event.messageId) {
      this.#deps.debug("a press under an answered question; ignored");
      return;
    }
    const what = match[2] as string;
    if (pending.questions === undefined) {
      if (what === "allow") {
        this.#deps.log("the owner allowed it");
        this.#deps.respond(
          controlResponse(pending.requestId, { behavior: "allow", updatedInput: pending.input }),
        );
        this.#close(pending, "✅ Allowed.");
      } else if (what === "deny") {
        this.#deps.log("the owner denied it");
        this.#deps.respond(
          controlResponse(pending.requestId, { behavior: "deny", message: DENIED_MESSAGE }),
        );
        this.#close(pending, "❌ Denied.");
      }
      return;
    }
    const [index, choice] = what.split(":");
    const question = pending.questions[pending.index];
    if (question === undefined || Number(index) !== pending.index || choice === undefined) {
      return;
    }
    if (choice === "done") {
      if (pending.picked.size === 0) {
        return;
      }
      const labels = [...pending.picked]
        .sort((a, b) => a - b)
        .map((i) => question.options[i]?.label ?? "");
      this.#answer(pending, labels.join(", "));
      return;
    }
    const option = Number(choice);
    const picked = question.options[option];
    if (!Number.isInteger(option) || picked === undefined) {
      return;
    }
    if (question.multiSelect) {
      if (pending.picked.has(option)) {
        pending.picked.delete(option);
      } else {
        pending.picked.add(option);
      }
      this.#show(pending);
      return;
    }
    this.#answer(pending, picked.label);
  }

  /**
   * One of the owner's messages: while a question waits, it is the answer to
   * the question shown (the oldest one asked). Permission requests never take
   * text. Returns whether it was taken as an answer.
   */
  takeText(text: string): boolean {
    const pending = [...this.#pending.values()].find(
      (p) => p.questions !== undefined && p.messageId !== undefined,
    );
    if (pending === undefined || text.trim() === "") {
      return false;
    }
    this.#answer(pending, text.trim());
    return true;
  }

  #answer(pending: Pending, answer: string): void {
    const questions = pending.questions ?? [];
    const question = questions[pending.index];
    if (question === undefined) {
      return;
    }
    pending.answers[question.question] = answer;
    pending.index += 1;
    pending.picked.clear();
    if (pending.index < questions.length) {
      this.#show(pending);
      return;
    }
    this.#deps.log("the owner answered");
    this.#deps.respond(
      controlResponse(pending.requestId, {
        behavior: "allow",
        updatedInput: { ...pending.input, answers: pending.answers },
      }),
    );
    this.#close(pending, undefined);
  }

  /** Sends the request's message, or edits it to its current state. */
  #show(pending: Pending): void {
    const { text, buttons } = this.#render(pending);
    pending.text = text;
    this.#deps.enqueue(async () => {
      if (!this.#pending.has(pending.key)) {
        return;
      }
      if (pending.messageId !== undefined) {
        await this.#deps.out.edit(pending.messageId, text, { html: true, buttons });
        return;
      }
      const ids = await this.#deps.out.send(text, { html: true, buttons });
      const messageId = ids?.[ids.length - 1];
      if (messageId === undefined) {
        // Nobody can answer it: claude goes on without, rather than wait forever.
        this.#deps.log("a question for the owner could not be sent; denied");
        this.#pending.delete(pending.key);
        this.#deps.respond(
          controlResponse(pending.requestId, {
            behavior: "deny",
            message: "The owner could not be asked in Telegram.",
          }),
        );
        this.#changed();
        return;
      }
      pending.messageId = messageId;
    });
  }

  #render(pending: Pending): { text: string; buttons: AskButton[][] } {
    const key = pending.key;
    const questions = pending.questions;
    if (questions === undefined) {
      return {
        text: pending.text,
        buttons: [
          [
            { text: "✅ Allow", label: `ask:${key}:allow` },
            { text: "❌ Deny", label: `ask:${key}:deny` },
          ],
        ],
      };
    }
    const index = pending.index;
    const question = questions[index] as Question;
    const lines: string[] = [];
    for (const [i, q] of questions.slice(0, index).entries()) {
      lines.push(answered(q, pending.answers));
      if (i === index - 1) {
        lines.push("");
      }
    }
    const header = question.header !== undefined ? `${plain(question.header)}: ` : "";
    const count = questions.length > 1 ? ` (${index + 1}/${questions.length})` : "";
    lines.push(`❓ <b>${header}${plain(question.question)}</b>${count}`);
    for (const option of question.options) {
      if (option.description !== undefined) {
        lines.push(`• ${plain(option.label)}: ${plain(option.description)}`);
      }
    }
    if (question.multiSelect) {
      lines.push("Pick any, then Done.");
    }
    lines.push(`<i>${TYPE_HINT}</i>`);
    const buttons: AskButton[][] = question.options.map((option, i) => [
      {
        text: buttonText(
          `${question.multiSelect && pending.picked.has(i) ? "✓ " : ""}${option.label}`,
        ),
        label: `ask:${key}:${index}:${i}`,
      },
    ]);
    if (question.multiSelect) {
      buttons.push([{ text: "Done", label: `ask:${key}:${index}:done` }]);
    }
    return { text: lines.join("\n"), buttons };
  }

  /** The request is over: its message keeps what was asked and says how it ended. */
  #close(pending: Pending, outcome: string | undefined): void {
    if (!this.#pending.delete(pending.key)) {
      return;
    }
    this.#changed();
    let text: string;
    if (pending.questions !== undefined) {
      const lines = pending.questions
        .slice(0, pending.index)
        .map((q) => answered(q, pending.answers));
      const open = pending.questions[pending.index];
      if (open !== undefined) {
        lines.push(`❓ ${plain(open.question)}`);
      }
      if (outcome !== undefined) {
        lines.push(outcome);
      }
      text = lines.join("\n");
    } else {
      text = `${pending.text}\n\n${outcome ?? ""}`;
    }
    this.#deps.enqueue(async () => {
      if (pending.messageId !== undefined) {
        await this.#deps.out.edit(pending.messageId, text, { html: true, removeButtons: true });
      }
    });
  }

  #changed(): void {
    const waiting = this.#pending.size > 0;
    if (waiting !== this.#waiting) {
      this.#waiting = waiting;
      this.#deps.onWaiting(waiting);
    }
  }
}
