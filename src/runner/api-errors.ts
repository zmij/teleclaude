/**
 * What an API error that cut a turn says, and how the runner tells the owner about it: which
 * provider refused (Claude's API, or OpenAI's through the Codex proxy), which limit, when it
 * lifts, and the error's own message, trimmed.
 *
 * The record is claude's assistant message with `error` (its kind) and, from recent claude,
 * `api_error_status`, `api_error_type` (the body's error type) and `api_error_origin`
 * (`first_party` when Anthropic's own API answered). Its text is "API Error: 429 {…}" with the
 * body: Anthropic's, or the Codex proxy's, which carries OpenAI's (`resets_in_seconds`,
 * `resets_at`, "Please try again in 20s", "tokens per min (TPM)"), sometimes as a JSON string
 * inside its own message, or the proxy's own refusal while it cools down after one ("All
 * credentials … are cooling down via provider codex (last error: usage_limit_reached: …)
 * (retry after 2h22m16s)"). Response headers (`Retry-After`) never reach claude's stream-json:
 * claude honours them in its own retries, and only what the body says reaches the runner.
 */

/** What an API error says beyond its kind. */
export interface ApiErrorInfo {
  status?: number;
  type?: string;
  origin?: string;
  message?: string;
  /** When the limit lifts, ms since epoch. */
  retryAt?: number;
  /** Which limit: "requests per minute", "the plan's usage limit". */
  limit?: string;
  /**
   * A usage limit (the plan's window), not a short rate limit: OpenAI's `usage_limit_reached`,
   * or the Codex proxy's cooldown after one ("cooling down via provider").
   */
  usage?: boolean;
}

/** What says a usage limit, wherever in the error. */
const USAGE_LIMIT = /usage_limit_reached|insufficient_quota|cooling down via provider/i;

/** The longest error message the owner is shown. */
export const MAX_ERROR_MESSAGE = 200;

/** The most of the error's text read: a body is short, anything longer isn't worth reading. */
const MAX_READ = 8_000;

/** A reset further off than this is no reset time (a misread number). */
const MAX_RESET_MS = 366 * 24 * 60 * 60 * 1000;

const IDENTIFIER = /^[a-z][a-z0-9_]{0,63}$/;

function identifier(value: unknown): string | undefined {
  return typeof value === "string" && IDENTIFIER.test(value) ? value : undefined;
}

/** claude's "API Error: …" text of an assistant record, if it has one. */
function errorText(record: Record<string, unknown>): string | undefined {
  const message = record.message;
  if (message === null || typeof message !== "object") {
    return undefined;
  }
  const content = (message as { content?: unknown }).content;
  if (!Array.isArray(content)) {
    return undefined;
  }
  for (const block of content) {
    if (block === null || typeof block !== "object") {
      continue;
    }
    const { type, text } = block as { type?: unknown; text?: unknown };
    if (type === "text" && typeof text === "string" && /^API Error\b/.test(text.trim())) {
      return text.trim().slice(0, MAX_READ);
    }
  }
  return undefined;
}

/** Reads what an API error record says; `now` turns relative waits into times. */
export function apiErrorInfoOf(record: Record<string, unknown>, now: number): ApiErrorInfo {
  const info: ApiErrorInfo = {};
  const status = record.api_error_status;
  if (typeof status === "number" && Number.isInteger(status) && status >= 100 && status < 600) {
    info.status = status;
  }
  const type = identifier(record.api_error_type);
  if (type !== undefined) {
    info.type = type;
  }
  const origin = identifier(record.api_error_origin);
  if (origin !== undefined) {
    info.origin = origin;
  }
  const text = errorText(record);
  if (text === undefined) {
    return info;
  }
  const head = /^API Error:?\s*(\d{3})\b/.exec(text);
  if (info.status === undefined && head !== null) {
    info.status = Number(head[1]);
  }
  readErrorText(info, text, text.replace(/^API Error:?\s*(?:\d{3}\b)?\s*/, ""), now);
  return info;
}

/**
 * What an error answer's body says (its type, message, when the limit lifts, which limit), for
 * a caller that got it over HTTP itself rather than from claude: the Codex proxy's image routes
 * (extensions/images). The status is the caller's.
 */
export function errorBodyInfoOf(status: number, body: string, now: number): ApiErrorInfo {
  const text = body.slice(0, MAX_READ);
  const info: ApiErrorInfo = { status };
  readErrorText(info, text, text.trim(), now);
  return info;
}

/** Reads an error's text into `info`: `rest` is the text without claude's "API Error" head. */
function readErrorText(info: ApiErrorInfo, text: string, rest: string, now: number): void {
  const fields: BodyFields = {};
  const body = jsonIn(rest);
  if (body !== undefined) {
    readErrorBody(body, fields, 0);
  } else if (rest !== "") {
    fields.message = rest;
  }
  // The body's own type says more than claude's copy of a proxy's (rate_limit_error).
  if (fields.type !== undefined) {
    info.type = fields.type;
  }
  const message = fields.message === undefined ? undefined : trimMessage(fields.message);
  if (message !== undefined) {
    info.message = message;
  }
  const retryAt = retryAtOf(text, now);
  if (retryAt !== undefined) {
    info.retryAt = retryAt;
  }
  if (USAGE_LIMIT.test(text) || USAGE_LIMIT.test(info.type ?? "")) {
    info.usage = true;
  }
  const limit = limitOf(text, info.usage === true, fields.plan);
  if (limit !== undefined) {
    info.limit = limit;
  }
}

interface BodyFields {
  message?: string;
  type?: string;
  plan?: string;
}

/** The JSON object in a text, if it holds one. */
function jsonIn(text: string): Record<string, unknown> | undefined {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) {
    return undefined;
  }
  try {
    const value: unknown = JSON.parse(text.slice(start, end + 1));
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * An error body's message, type and plan: `{"error":{"type","message"}}` or
 * `{"type","message"}`; a message that is itself a body (a proxy's wrapping of the upstream's)
 * is read instead, and its type wins.
 */
function readErrorBody(body: Record<string, unknown>, fields: BodyFields, depth: number): void {
  const error =
    typeof body.error === "object" && body.error !== null
      ? (body.error as Record<string, unknown>)
      : body;
  const message =
    typeof error.message === "string"
      ? error.message
      : typeof body.error === "string"
        ? body.error
        : undefined;
  const type = identifier(error.type) ?? identifier(error.code);
  if (type !== undefined && type !== "error") {
    fields.type = type;
  }
  const plan = identifier(error.plan_type);
  if (plan !== undefined) {
    fields.plan = plan;
  }
  const inner = message === undefined || depth >= 2 ? undefined : jsonIn(message);
  if (inner !== undefined) {
    readErrorBody(inner, fields, depth + 1);
    return;
  }
  if (message !== undefined) {
    fields.message = message;
  }
}

/** One line, at most {@link MAX_ERROR_MESSAGE} characters. */
function trimMessage(message: string): string | undefined {
  const line = message.replace(/\s+/g, " ").trim();
  if (line === "") {
    return undefined;
  }
  return line.length > MAX_ERROR_MESSAGE ? `${line.slice(0, MAX_ERROR_MESSAGE - 1)}…` : line;
}

/**
 * When the limit lifts, from the numbers wherever the text has them (a body inside a string
 * escapes its quotes): the latest of them, so a retry isn't refused again.
 */
function retryAtOf(text: string, now: number): number | undefined {
  const number = (name: string): number | undefined => {
    const match = new RegExp(`"${name}\\\\?"\\s*:\\s*"?(\\d+(?:\\.\\d+)?)`).exec(text);
    const value = match === null ? undefined : Number(match[1]);
    return value !== undefined && Number.isFinite(value) && value > 0 ? value : undefined;
  };
  const candidates: number[] = [];
  const seconds =
    number("resets_in_seconds") ?? number("retry_after_seconds") ?? number("retry_after");
  if (seconds !== undefined) {
    candidates.push(now + seconds * 1000);
  }
  const ms = number("retry_after_ms");
  if (ms !== undefined) {
    candidates.push(now + ms);
  }
  const at = number("resets_at") ?? number("resetsAt");
  if (at !== undefined) {
    // Seconds since epoch, or ms.
    candidates.push(at > 1e12 ? at : at * 1000);
  }
  // "Please try again in 1m30s" (OpenAI), "(retry after 2h22m16s)" (the Codex proxy).
  const again = /(?:try again in|retry after)\s+((?:\d+(?:\.\d+)?(?:ms|h|m|s)\s*)+)/i.exec(text);
  const span = again === null ? undefined : spanOf(again[1] ?? "");
  if (span !== undefined) {
    candidates.push(now + span);
  }
  // A Retry-After header copied into the text: seconds.
  const header = /retry-after:?\s*(\d+)(?![\d.]|\s*(?:ms|h|m|s)\b)/i.exec(text);
  if (header !== null) {
    candidates.push(now + Number(header[1]) * 1000);
  }
  const later = candidates.filter((value) => value > now && value - now < MAX_RESET_MS);
  return later.length === 0 ? undefined : Math.round(Math.max(...later));
}

/** "1m30s", "20s", "120ms", "1.5s", "2h": ms. */
function spanOf(text: string): number | undefined {
  let total = 0;
  let any = false;
  for (const part of text.matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)) {
    const unit = part[2];
    const scale = unit === "ms" ? 1 : unit === "s" ? 1000 : unit === "m" ? 60_000 : 3_600_000;
    total += Number(part[1]) * scale;
    any = true;
  }
  return any ? total : undefined;
}

/** The limits an error may name, the most specific first. */
const LIMITS: readonly [RegExp, string][] = [
  [/input tokens per minute/i, "input tokens per minute"],
  [/output tokens per minute/i, "output tokens per minute"],
  [/\(RPM\)|requests per min/i, "requests per minute"],
  [/\(TPM\)|tokens per min/i, "tokens per minute"],
  [/\(RPD\)|requests per day/i, "requests per day"],
  [/\(TPD\)|tokens per day/i, "tokens per day"],
];

/** Which limit an error names, when it names one. */
function limitOf(text: string, usage: boolean, plan: string | undefined): string | undefined {
  if (usage) {
    return plan === undefined ? "the plan's usage limit" : `the ${plan} plan's usage limit`;
  }
  for (const [pattern, name] of LIMITS) {
    if (pattern.test(text)) {
      return name;
    }
  }
  return undefined;
}

/**
 * Who refused, as the owner reads it: Anthropic's own API when claude says so
 * (`api_error_origin: first_party`), else the session's provider: OpenAI's through the Codex
 * proxy, or Claude's.
 */
export function apiName(provider: string | undefined, info: ApiErrorInfo | undefined): string {
  if (info?.origin === "first_party" || provider !== "codex") {
    return "Claude's API";
  }
  return "OpenAI's API (Codex)";
}

/**
 * What the owner is told for an error retrying won't fix, by provider: the login, the account,
 * the model.
 */
const HINTS: Record<string, string> = {
  authentication_failed: "Claude's login failed: log in again on this machine (claude /login).",
  oauth_org_not_allowed: "this organisation isn't allowed for the login on this machine.",
  account_on_hold: "the Claude account is on hold.",
  verification_required: "the Claude account needs verification.",
  billing_error: "a billing problem with the Claude account.",
  rate_limit: "a usage or rate limit was reached; try again later.",
  invalid_request: "the API refused the request as invalid.",
  model_not_found: "the model isn't available to this login.",
  max_output_tokens: "the answer hit the output limit; ask it to go on.",
  cloud_credential_error: "the cloud credentials were refused.",
};

const CODEX_HINTS: Record<string, string> = {
  authentication_failed:
    "the Codex proxy's ChatGPT sign-in was refused: sign it in again on this machine (teleclaude proxy login).",
  account_on_hold: "the ChatGPT account is on hold.",
  verification_required: "the ChatGPT account needs verification.",
  billing_error: "a billing problem with the ChatGPT account.",
  model_not_found: "the model isn't available to this ChatGPT plan.",
};

export function apiErrorHint(kind: string, api: string): string {
  const codex = api !== "Claude's API";
  return (codex ? CODEX_HINTS[kind] : undefined) ?? HINTS[kind] ?? "retrying won't help.";
}

/** The error's own words on a line of their own, when it has any. */
export function saidLine(api: string, info: ApiErrorInfo | undefined): string {
  return info?.message === undefined ? "" : `\n${api} said: ${info.message}`;
}

/**
 * What a transient error is, as the status line names it: a rate limit (which one, when known;
 * on Claude's API, a short one, since a usage limit pauses instead), or a failed connection.
 */
export function transientWhat(kind: string, api: string, info: ApiErrorInfo | undefined): string {
  const status = info?.status === undefined ? "" : ` (${info.status})`;
  if (info?.usage === true) {
    return `${info.limit ?? "the usage limit"} on ${api} is reached`;
  }
  if (kind === "rate_limit" || info?.status === 429) {
    const which =
      info?.limit ?? (api === "Claude's API" ? "a short limit, not the usage limit" : undefined);
    return `${api} is rate limiting${which === undefined ? "" : ` (${which})`}`;
  }
  if (kind === "overloaded") {
    return `${api} is overloaded${status}`;
  }
  return `The connection to ${api} failed${status}`;
}
