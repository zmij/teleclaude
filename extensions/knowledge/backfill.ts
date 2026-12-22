import { randomBytes } from "node:crypto";
import type {
  ButtonAnswer,
  ButtonPress,
  ExtensionButton,
  ExtensionLog,
  ExtensionStorage,
  SendOptions,
  StoredCursor,
  StoredMessage,
  StoredMessagesQuery,
  StoredNote,
  StoredSecretaryCursor,
  StoredSecretaryMessage,
  StoredSecretaryMessagesQuery,
  StoredSessionCursor,
  StoredSessionMessagesQuery,
  StoredSessionMessageView,
  TelegramCommandRun,
} from "../../src/extension-sdk/index.js";
import { markSaysSpam } from "../../src/extension-sdk/index.js";
import { parseDuration } from "../../src/shared/config.js";
import type { ExcludeSubject } from "../../src/shared/exclude.js";
import { DEFAULT_PROJECT, type KnowledgeConfig, type ProjectConfig } from "./config.js";
import type { Party } from "./core/model.js";
import type { SpamSubject } from "./screening.js";
import {
  agentConversation,
  sessionMessageParties,
  sessionParty,
  storedSessionMessageId,
} from "./sessions.js";

/**
 * The backfill (docs/knowledge.md#backfill): the owner's `/concerns backfill`
 * reads the history the bot already stored for a project's chats back through
 * the extractor, so a project newly turned on doesn't start empty; then, for a
 * project that collects them (`agent`), the stored messages between sessions,
 * each in the project its sender works in now (as the live path has them);
 * then, for the project that collects `secretary`, the owner's own private
 * chats that secretary mode recorded, each chat a conversation of its own.
 *
 * It reads conversation by conversation (a chat's topic or thread, or the
 * sessions a message is between), each in time order, in batches, at a modest pace, through the same extractor as the
 * live path, at the messages' own times. What it has read is remembered per
 * project and conversation, and what the extension saw live is never read
 * again; the job is kept in storage, so a restart resumes it.
 *
 * A voice note in the chats is read as its stored transcript; on the owner's
 * choice in the plan, one without a transcript yet is transcribed (by the
 * bot's transcriber, once, the transcript kept) before its batch goes to the
 * extractor. One that can't be is read as it would be without: counted, never
 * retried here. The secretary chats' notes the same, where secretary mode's
 * record keeps their file (it does since schema 75); the ones recorded before
 * are read by their kind, and the plan counts them apart.
 *
 * History imported into secretary mode's record from the owner's own account
 * (an envoy backfill, `secretary-imported`) is read the same way, by the same
 * job, without a plan: an import job of the project that collects `secretary`,
 * limited to the imported chats and span, its notes transcribed when
 * `transcribe-live` is on. One job runs at a time; imports told while one runs
 * wait as one trailing import job (their chats and spans merged), which starts
 * when it ends. The owner hears of an import job only when it ends otherwise
 * than done.
 */

/**
 * Chosen here, to be confirmed: at most 30 messages go to the model in one
 * batch (as live), one call every 20 seconds at most, a failed call is tried
 * again after a minute and the backfill ends after 5 failures in a row, a
 * restart resumes after 30 seconds (time for a session to attach), the
 * progress message is edited at most every 10 seconds, and a plan waits an
 * hour for the owner's Start.
 */
export const BACKFILL_BATCH = 30;
export const BACKFILL_PACE_MS = 20_000;
export const BACKFILL_RETRY_MS = 60_000;
export const BACKFILL_MAX_FAILURES = 5;
export const BACKFILL_RESUME_MS = 30_000;
export const PROGRESS_EVERY_MS = 10_000;
export const PLAN_TTL_MS = 60 * 60 * 1000;
/** Stored messages read at once. */
const PAGE = 500;
/** How often what the extension sees live is written down. */
const LIVE_PERSIST_MS = 60_000;
/** The most spans kept in one list: past it, the two closest merge. */
const MAX_SPANS = 200;

const LIVE_KEY = "live-spans";
const JOB_KEY = "backfill-job";
/** The import job waiting behind the running job (`secretary-imported`). */
const TRAILING_KEY = "backfill-import-trailing";
const PLAN_PREFIX = "backfill-plan:";
const DONE_PREFIX = "backfilled:";

/**
 * A starting point as the owner or a session writes it: an age back from now
 * (`7d`, `12h`, `2m` for months) or an ISO date or time (`2026-11-01`). None
 * when it is neither, or in the future.
 */
export function parseSince(word: string, now: number): number | undefined {
  try {
    return now - parseDuration(word, "since");
  } catch {
    // not an age: an ISO time?
  }
  if (/^\d{4}-\d{2}-\d{2}([T ][\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/.test(word)) {
    const at = Date.parse(word);
    return Number.isFinite(at) && at <= now ? at : undefined;
  }
  return undefined;
}

/** A span of time, both ends included (ms since epoch). */
export type Span = [number, number];

/** Spans sorted and merged where they overlap or touch. */
export function mergeSpans(spans: readonly Span[]): Span[] {
  const sorted = spans
    .filter((span) => Number.isFinite(span[0]) && Number.isFinite(span[1]) && span[0] <= span[1])
    .map((span): Span => [span[0], span[1]])
    .sort((a, b) => a[0] - b[0]);
  const merged: Span[] = [];
  for (const span of sorted) {
    const last = merged.at(-1);
    if (last !== undefined && span[0] <= last[1] + 1) {
      last[1] = Math.max(last[1], span[1]);
    } else {
      merged.push(span);
    }
  }
  while (merged.length > MAX_SPANS) {
    // Merge the two closest: the small gap between them counts as covered.
    let closest = 0;
    for (let i = 1; i < merged.length - 1; i += 1) {
      const gap = (merged[i + 1] as Span)[0] - (merged[i] as Span)[1];
      if (gap < (merged[closest + 1] as Span)[0] - (merged[closest] as Span)[1]) {
        closest = i;
      }
    }
    const [a, b] = [merged[closest] as Span, merged[closest + 1] as Span];
    merged.splice(closest, 2, [a[0], b[1]]);
  }
  return merged;
}

export function inSpans(spans: readonly Span[], at: number): boolean {
  return spans.some((span) => span[0] <= at && at <= span[1]);
}

function readSpans(value: unknown): Span[] {
  return Array.isArray(value)
    ? value.filter(
        (span): span is Span =>
          Array.isArray(span) &&
          span.length === 2 &&
          typeof span[0] === "number" &&
          typeof span[1] === "number",
      )
    : [];
}

/** A stored message ready for the extractor, as the live path notes one. */
export interface HistoryMessage {
  id: string;
  party: Party;
  label: string;
  text: string;
  at: number;
  /** Others the message is between (a session message's recipients and roles). */
  parties?: Party[];
  /** Its project screens it: the pass labels it for spam (docs/design/spam-filter.md#backfill). */
  spam?: SpamSubject;
}

/** What the backfill needs of the extension. */
export interface BackfillHost {
  config: () => KnowledgeConfig;
  projectOfChat: (chatId: number) => ProjectConfig | undefined;
  /** The project a session works in now (where its session messages belong). */
  projectOfSession: (identity: string) => ProjectConfig | undefined;
  /** Registers what a stored session message said it is about (its `concerns`), as live. */
  given: (project: string, conversation: string, message: StoredSessionMessageView) => void;
  vocabularySize: (project: string) => number;
  /** The live path's conversation key. */
  conversationOf: (chatId: number, threadId?: number) => string;
  /** Extracts a batch at the messages' times; how many concerns it added or replaced. */
  extract: (project: string, conversation: string, messages: HistoryMessage[]) => Promise<number>;
  /** Marks a text the extension is about to send, so the live path doesn't read it back. */
  own: (text: string) => void;
  /** When the earliest concern was first seen, if any (what was seen live before spans were kept). */
  earliest: () => number | undefined;
  /** The live path's conversation key of a secretary chat. */
  secretaryConversation: (chatId: number) => string;
  /** A secretary chat's message ready for the extractor, as the live path notes one. */
  secretaryMessage: (message: StoredSecretaryMessage) => HistoryMessage;
  /** Whether the owner's `exclude` keeps a message from the extractor. */
  excluded: (subject: ExcludeSubject) => boolean;
  /** A stored message its project screens, for the pass to label for spam (none: no labels). */
  spamSubject?: (
    message: StoredMessage | StoredSecretaryMessage,
    secretary: boolean,
  ) => SpamSubject | undefined;
}

/** A stored message with what its spam label needs, when its project screens it. */
function withSpam(message: HistoryMessage, spam: SpamSubject | undefined): HistoryMessage {
  return spam === undefined ? message : { ...message, spam };
}

/**
 * Where the owner's own private chats are read back from: secretary mode's
 * record today (`sdk.history.secretaryMessages`). Another source of the same
 * chats (such as the owner's account itself) would give the same messages:
 * chat by chat, each in time order, after a cursor, each with its latest text.
 */
export interface SecretarySource {
  read: (query: StoredSecretaryMessagesQuery) => StoredSecretaryMessage[];
}

/** The bot's transcription of stored voice notes (`sdk.history.transcription`/`transcribe`). */
export interface NoteTranscription {
  /** `ready`, `not-configured`, or why it can't run now. */
  state: () => Promise<string>;
  /** A stored note's transcript: the stored one, else transcribed once. Rejects with why not. */
  transcribe: (chatId: number, messageId: number) => Promise<string>;
  /** The same for a note of the secretary chats (`sdk.history.transcribeSecretary`). */
  transcribeSecretary: (chatId: number, messageId: number) => Promise<string>;
}

export interface BackfillDeps {
  host: BackfillHost;
  history: (query: StoredMessagesQuery) => StoredMessage[];
  /** The stored messages between sessions (none: they are not read). */
  sessionHistory?: (query: StoredSessionMessagesQuery) => StoredSessionMessageView[];
  /** The owner's secretary chats (none: they are not read). */
  secretary?: SecretarySource;
  /** Transcribes the chats' voice notes (none: not set up). */
  transcription?: NoteTranscription;
  storage: ExtensionStorage;
  owner: (text: string, options?: SendOptions) => Promise<number[]>;
  send: (chatId: number, text: string, options?: SendOptions) => Promise<number[]>;
  edit: (
    chatId: number,
    messageId: number,
    text: string,
    options?: Pick<SendOptions, "format" | "buttons">,
  ) => Promise<void>;
  button: (text: string, data: string) => ExtensionButton;
  now: () => number;
  setTimer: (ms: number, run: () => void) => { cancel(): void };
  log: ExtensionLog;
}

interface Survey {
  messages: number;
  conversations: number;
  calls: number;
  earliest?: number;
  /** Voice notes in the chats with no transcript yet (read only when transcribed). */
  notes?: number;
  /** Voice notes in the secretary chats with no transcript yet whose file the record keeps. */
  secretaryNotes?: number;
  /** Voice notes in the secretary chats recorded before the record kept files (read by kind). */
  secretaryNoFile?: number;
}

interface Plan extends Survey {
  project: string;
  since?: number;
  until: number;
  at: number;
  /** The plan's text, but for its line about voice notes. */
  text?: string;
  /** The transcription state when the plan was made. */
  transcription?: string;
  /** The owner's choice: transcribe the voice notes that have no transcript yet. */
  transcribe?: boolean;
}

interface Job {
  id: string;
  project: string;
  since?: number;
  until: number;
  total: Survey;
  cursor?: StoredCursor;
  /** What it reads now: the chats, then the messages between sessions, then the secretary chats. */
  phase?: Phase;
  /** Reading the messages between sessions (a job stored before `phase`). */
  agent?: boolean;
  agentCursor?: StoredSessionCursor;
  secretaryCursor?: StoredSecretaryCursor;
  /** The conversation being read. */
  conversation?: string;
  /** Voice notes with no transcript yet are transcribed before their batch is read. */
  transcribe?: boolean;
  /** An import job: only these secretary chats, no plan, no progress message. */
  import?: { chats: number[] };
  done: {
    conversations: number;
    messages: number;
    calls: number;
    concerns: number;
    /** Voice notes transcribed. */
    transcribed?: number;
    /** Voice notes that could not be transcribed (read as they were). */
    skipped?: number;
  };
  progress?: { chatId: number; messageId: number };
  stopping?: boolean;
  startedAt: number;
}

type Phase = "chats" | "agent" | "secretary";
const PHASES: readonly Phase[] = ["chats", "agent", "secretary"];

/** Imported history waiting for the running job to end. */
interface TrailingImport {
  chats: number[];
  /** None: a chat's whole history. */
  since?: number;
  until: number;
}

/** How one phase reads its messages, a page at a time. */
interface Reader<M, C extends { at: number }> {
  page: (after: C | undefined) => M[];
  conversationOf: (message: M) => string;
  cursorOf: (message: M) => C;
  takes: (message: M) => boolean;
  /** Readies a batch before it is extracted (transcribes its voice notes); what is left to read. */
  prepare?: (batch: M[]) => Promise<M[]>;
  extract: (conversation: string, batch: M[]) => Promise<number>;
}

/** A time's day, as `2026-11-01` (UTC). */
export function day(at: number): string {
  return new Date(at).toISOString().slice(0, 10);
}

/** `0:12`: a note's length. */
function formatSeconds(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** A voice note of a person's with no transcript yet, and no failed attempt stored. */
function untranscribed(message: StoredMessage): boolean {
  return (
    message.via !== "own" &&
    message.note !== undefined &&
    message.note.transcript === undefined &&
    message.note.failed !== true
  );
}

/** Whether a stored message has words to read: its text, its transcript, or one to come. */
function readable(message: StoredMessage, transcribe: boolean): boolean {
  return (
    message.text.trim() !== "" ||
    (message.note?.transcript ?? "").trim() !== "" ||
    (transcribe && untranscribed(message))
  );
}

/** A secretary chat's voice note with no transcript yet, no failed attempt, and its file kept. */
function untranscribedSecretary(message: StoredSecretaryMessage): boolean {
  const note = message.note;
  return (
    note !== undefined &&
    note.transcript === undefined &&
    note.failed !== true &&
    note.noFile !== true
  );
}

/** A secretary chat's voice note recorded before the record kept files, never transcribed. */
function filelessSecretary(message: StoredSecretaryMessage): boolean {
  return message.note?.noFile === true && message.note.transcript === undefined;
}

/** A note's text as sessions see it: any caption, then `[voice message 0:12, transcribed] …`. */
export function noteText(
  caption: string,
  note: Pick<StoredNote, "kind" | "duration">,
  transcript: string,
): string {
  return [
    caption.trim(),
    `[${note.kind === "video_note" ? "video note" : "voice message"}${
      note.duration === undefined ? "" : ` ${formatSeconds(note.duration)}`
    }, transcribed] ${transcript.trim() || "(no speech recognised)"}`,
  ]
    .filter((part) => part !== "")
    .join("\n");
}

/** How a transcript's sender is labelled: their words, in a voice note. */
export const TRANSCRIPT_LABEL = ", in a voice note: the transcript of their words";

function pendingOf(message: StoredMessage): HistoryMessage {
  const own = message.via === "own";
  const session = own ? message.session : undefined;
  const party: Party = own
    ? session !== undefined
      ? sessionParty(session)
      : { kind: "bot", id: "self", name: "the bot" }
    : {
        kind: message.from.bot === true ? "bot" : "person",
        id: String(message.from.id),
        ...(message.from.name !== undefined && { name: message.from.name }),
      };
  const who = own
    ? session !== undefined
      ? `the bot, for session ${session.name ?? session.identity}`
      : "the bot"
    : (message.from.name ?? (message.from.bot === true ? "a bot" : "a person"));
  const note = message.note;
  const transcript = note?.transcript;
  // A transcript is marked as one, as sessions see it: `[voice message 0:12, transcribed] …`.
  const text =
    note === undefined || transcript === undefined
      ? message.text
      : noteText(message.text, note, transcript);
  return {
    id: `${message.chatId}:${message.messageId}`,
    party,
    label:
      `${who}${message.forwarded === true ? " (forwarding someone else's words)" : ""}` +
      `${transcript === undefined ? "" : TRANSCRIPT_LABEL}`,
    text,
    at: message.at,
  };
}

/**
 * A secretary chat's message for the extractor, as the live path notes one;
 * a voice note with a stored transcript as its transcript, marked as one
 * (its kind, `(voice)`, stands in for no caption).
 */
function pendingOfSecretary(host: BackfillHost, message: StoredSecretaryMessage): HistoryMessage {
  const pending = host.secretaryMessage(message);
  const note = message.note;
  const transcript = note?.transcript;
  if (note === undefined || transcript === undefined) {
    return pending;
  }
  const caption = message.text === `(${message.kind})` ? "" : message.text;
  return {
    ...pending,
    label: `${pending.label}${TRANSCRIPT_LABEL}`,
    text: noteText(caption, note, transcript),
  };
}

/** A stored session message ready for the extractor, as the live path notes one. */
function pendingOfSession(message: StoredSessionMessageView): HistoryMessage {
  return {
    id: storedSessionMessageId(message),
    party: sessionParty(message.from),
    label: `session ${message.from.name ?? message.from.identity}`,
    text: message.text,
    at: message.at,
    parties: sessionMessageParties(message.from, message.to, message.roles).slice(1),
  };
}

/** The `agent:` conversation of a stored session message. */
function sessionConversationOf(message: StoredSessionMessageView): string {
  return agentConversation(message.from, message.to, message.roles);
}

/** Whether a project collects the messages between sessions. */
function collectsAgent(project: ProjectConfig): boolean {
  return project.collect.has("agent") || project.collect.has("all");
}

/** Whether a project collects any chat's messages. */
function collectsChats(project: ProjectConfig): boolean {
  return (
    project.collect.has("all") || project.collect.has("addressed") || project.collect.has("watch")
  );
}

/** Whether the project's collection policy takes a stored message, as the live path would have. */
export function collects(project: ProjectConfig, message: StoredMessage): boolean {
  if (message.via === "own") {
    // The switchboard's own notices are left out: a session's messages are what was said.
    return (
      message.switchboard !== true &&
      (project.collect.has("all") || project.collect.has("addressed"))
    );
  }
  return (
    project.collect.has("all") ||
    (message.via === "addressed" && project.collect.has("addressed")) ||
    (message.via === "watch" && project.collect.has("watch"))
  );
}

/** Whether a project collects the owner's secretary chats. */
function collectsSecretary(project: ProjectConfig): boolean {
  return project.collect.has("secretary");
}

/**
 * A bot's message in a secretary chat that was edited in place: a status
 * line, never read (as on the live path).
 */
function isStatusLine(message: StoredSecretaryMessage): boolean {
  return !message.outgoing && message.from.bot === true && message.edited === true;
}

/** Thrown to end a job for good (not a failure to try again). */
class JobEnd extends Error {}

export class Backfill {
  readonly #deps: BackfillDeps;
  /** What the extension sees live in this run, as a span of message times. */
  #live: Span;
  #livePersisted = 0;
  #job: Job | undefined;
  #running = false;
  #stopped = false;
  #wait: { timer: { cancel(): void }; resolve: () => void } | undefined;
  #edited = 0;
  #failures = 0;
  /** What this run tried to transcribe: the transcript, or undefined when it couldn't. */
  #notes = new Map<string, string | undefined>();

  constructor(deps: BackfillDeps) {
    this.#deps = deps;
    const now = deps.now();
    this.#live = [now, now];
    if (deps.storage.get(LIVE_KEY) === undefined) {
      // A registry from before spans were kept: what it holds was seen live.
      const earliest = deps.host.earliest();
      deps.storage.set(LIVE_KEY, earliest === undefined ? [] : [[earliest, now]]);
    }
    const job = deps.storage.get(JOB_KEY) as Job | undefined;
    if (job !== undefined && typeof job.id === "string" && typeof job.project === "string") {
      this.#job = job;
    }
  }

  // ---- What was seen live ---------------------------------------------------

  /** The live path saw a message sent at `at`. */
  noteLive(at: number): void {
    const now = this.#deps.now();
    this.#live = [Math.min(this.#live[0], at), Math.max(this.#live[1], at, now)];
    if (now - this.#livePersisted >= LIVE_PERSIST_MS) {
      this.#persistLive();
    }
  }

  #persistLive(): void {
    this.#livePersisted = this.#deps.now();
    this.#deps.storage.set(LIVE_KEY, mergeSpans([...this.#liveSpans()]));
  }

  #liveSpans(): Span[] {
    return mergeSpans([...readSpans(this.#deps.storage.get(LIVE_KEY)), this.#live]);
  }

  #done(project: string): Record<string, Span[]> {
    const stored = this.#deps.storage.get(`${DONE_PREFIX}${project}`);
    return stored !== null && typeof stored === "object" ? (stored as Record<string, Span[]>) : {};
  }

  #markDone(project: string, conversation: string, span: Span): void {
    const done = this.#done(project);
    done[conversation] = mergeSpans([...readSpans(done[conversation]), span]);
    this.#deps.storage.set(`${DONE_PREFIX}${project}`, done);
  }

  // ---- Reading the history ----------------------------------------------------

  /** The chats a project holds, as a history query names them. */
  #scope(project: ProjectConfig): Pick<StoredMessagesQuery, "chats" | "excludeChats"> {
    if (project.name !== DEFAULT_PROJECT) {
      return { chats: project.chats };
    }
    const others = [...this.#deps.host.config().projects.values()].flatMap((p) => p.chats);
    return others.length === 0 ? {} : { excludeChats: others };
  }

  /** Whether a stored message is the backfill's to read: its project's, not seen yet, collected. */
  #takes(
    project: ProjectConfig,
    message: StoredMessage,
    live: readonly Span[],
    done: Record<string, Span[]>,
    transcribe: boolean,
  ): boolean {
    if (!readable(message, transcribe)) {
      return false;
    }
    if (this.#deps.host.projectOfChat(message.chatId)?.name !== project.name) {
      return false;
    }
    // The store marks it spam: never extracted (docs/design/spam-filter.md#backfill).
    if (inSpans(live, message.at) || markSaysSpam(message.screen)) {
      return false;
    }
    const conversation = this.#deps.host.conversationOf(message.chatId, message.threadId);
    return (
      !inSpans(readSpans(done[conversation]), message.at) &&
      collects(project, message) &&
      !this.#deps.host.excluded({
        chatId: message.chatId,
        chatUsername: message.chatUsername,
        // The bot's own messages are the sessions' words, not another bot's.
        fromBot: message.via !== "own" && message.from.bot === true,
        kind: message.kind,
      })
    );
  }

  /** Whether a stored session message is the backfill's to read: its sender's project's, not seen yet. */
  #takesSession(
    project: ProjectConfig,
    message: StoredSessionMessageView,
    live: readonly Span[],
    done: Record<string, Span[]>,
  ): boolean {
    if (this.#deps.host.projectOfSession(message.from.identity)?.name !== project.name) {
      return false;
    }
    if (inSpans(live, message.at) || message.text.trim() === "") {
      return false;
    }
    return !inSpans(readSpans(done[sessionConversationOf(message)]), message.at);
  }

  /** Whether a secretary chat's message is the backfill's to read: not seen yet, not a status line. */
  #takesSecretary(
    project: ProjectConfig,
    message: StoredSecretaryMessage,
    live: readonly Span[],
    done: Record<string, Span[]>,
  ): boolean {
    if (
      !collectsSecretary(project) ||
      inSpans(live, message.at) ||
      isStatusLine(message) ||
      // The store marks it spam: never extracted (docs/design/spam-filter.md#backfill).
      markSaysSpam(message.screen)
    ) {
      return false;
    }
    const conversation = this.#deps.host.secretaryConversation(message.chatId);
    return (
      !inSpans(readSpans(done[conversation]), message.at) &&
      !this.#deps.host.excluded({
        chatId: message.chatId,
        chatUsername: message.chatUsername,
        fromBot: message.from.bot === true,
        kind: message.kind,
      })
    );
  }

  /** What a backfill of a project would read: messages, conversations, model calls. */
  survey(
    project: ProjectConfig,
    since: number | undefined,
    until: number,
    transcribe = false,
    /** Only these secretary chats (an import job): nothing else is read. */
    chats?: number[],
  ): Survey {
    const live = this.#liveSpans();
    const done = this.#done(project.name);
    const scope = this.#scope(project);
    const counts = new Map<string, number>();
    let earliest: number | undefined;
    let notes = 0;
    let secretaryNotes = 0;
    let secretaryNoFile = 0;
    let after: StoredCursor | undefined;
    for (;;) {
      if (!collectsChats(project) || chats !== undefined) {
        break;
      }
      const page = this.#deps.history({
        ...(since !== undefined && { since }),
        until,
        ...scope,
        ...(after !== undefined && { after }),
        notes: true,
        limit: PAGE,
      });
      for (const message of page) {
        if (untranscribed(message) && this.#takes(project, message, live, done, true)) {
          notes += 1;
        }
        if (this.#takes(project, message, live, done, transcribe)) {
          const key = this.#deps.host.conversationOf(message.chatId, message.threadId);
          counts.set(key, (counts.get(key) ?? 0) + 1);
          earliest = Math.min(earliest ?? message.at, message.at);
        }
      }
      const last = page.at(-1);
      if (last === undefined || page.length < PAGE) {
        break;
      }
      after = last.cursor;
    }
    const sessionHistory = this.#deps.sessionHistory;
    let agentAfter: StoredSessionCursor | undefined;
    while (collectsAgent(project) && sessionHistory !== undefined && chats === undefined) {
      const page = sessionHistory({
        ...(since !== undefined && { since }),
        until,
        ...(agentAfter !== undefined && { after: agentAfter }),
        limit: PAGE,
      });
      for (const message of page) {
        if (this.#takesSession(project, message, live, done)) {
          const key = sessionConversationOf(message);
          counts.set(key, (counts.get(key) ?? 0) + 1);
          earliest = Math.min(earliest ?? message.at, message.at);
        }
      }
      const last = page.at(-1);
      if (last === undefined || page.length < PAGE) {
        break;
      }
      agentAfter = last.cursor;
    }
    const secretary = this.#deps.secretary;
    let secretaryAfter: StoredSecretaryCursor | undefined;
    while (collectsSecretary(project) && secretary !== undefined) {
      const page = secretary.read({
        ...(since !== undefined && { since }),
        until,
        ...(secretaryAfter !== undefined && { after: secretaryAfter }),
        ...(chats !== undefined && { chats }),
        limit: PAGE,
      });
      for (const message of page) {
        if (this.#takesSecretary(project, message, live, done)) {
          if (untranscribedSecretary(message)) {
            secretaryNotes += 1;
          } else if (filelessSecretary(message)) {
            secretaryNoFile += 1;
          }
          const key = this.#deps.host.secretaryConversation(message.chatId);
          counts.set(key, (counts.get(key) ?? 0) + 1);
          earliest = Math.min(earliest ?? message.at, message.at);
        }
      }
      const last = page.at(-1);
      if (last === undefined || page.length < PAGE) {
        break;
      }
      secretaryAfter = last.cursor;
    }
    let messages = 0;
    let calls = 0;
    for (const count of counts.values()) {
      messages += count;
      calls += Math.ceil(count / BACKFILL_BATCH);
    }
    return {
      messages,
      conversations: counts.size,
      calls,
      ...(earliest !== undefined && { earliest }),
      ...(notes > 0 && { notes }),
      ...(secretaryNotes > 0 && { secretaryNotes }),
      ...(secretaryNoFile > 0 && { secretaryNoFile }),
    };
  }

  // ---- The owner's command ------------------------------------------------------

  /** `/concerns backfill [project] [since]`: says what it would do, with Start. */
  async command(run: TelegramCommandRun, words: string[]): Promise<string | undefined> {
    const config = this.#deps.host.config();
    const now = this.#deps.now();
    let project = this.#deps.host.projectOfChat(run.chatId);
    let since: number | undefined;
    for (const word of words) {
      const named = config.projects.get(word);
      if (named !== undefined) {
        project = named;
        continue;
      }
      const parsed = parseSince(word, now);
      if (parsed === undefined) {
        return (
          `"${word}" is neither a project (${[...config.projects.keys()].join(", ")}) ` +
          "nor a starting point: an age such as 7d, 12h, 2m (months), or an ISO time such as 2026-11-01."
        );
      }
      since = parsed;
    }
    if (project === undefined) {
      return `Knowledge has no project for this chat; name one: ${[...config.projects.keys()].join(", ")}.`;
    }
    if (this.#job !== undefined) {
      return `A backfill is running already (project ${this.#job.project}): ${this.#progressText(this.#job)}`;
    }
    const lines: string[] = [];
    const agentNote = collectsAgent(project)
      ? "Messages between sessions are read too, each in the project its sender works in now."
      : undefined;
    const survey = this.survey(project, since, now);
    const from =
      since === undefined
        ? "the whole stored history (within the bot's retention)"
        : `the stored history since ${new Date(since).toISOString().slice(0, 16).replace("T", " ")} UTC`;
    // Voice notes with no transcript yet are read only when transcribed: it has to be able to.
    const transcription =
      survey.notes === undefined && survey.secretaryNotes === undefined
        ? undefined
        : ((await this.#deps.transcription?.state()) ?? "not-configured");
    if (survey.messages === 0 && transcription !== "ready") {
      lines.push(
        `Nothing to backfill in project ${project.name} from ${from}: no stored messages its collection takes that the extension hasn't seen live or read already.`,
      );
      return lines.join("\n");
    }
    const minutes = Math.max(1, Math.ceil((survey.calls * BACKFILL_PACE_MS) / 60_000));
    lines.push(
      `Backfill project ${project.name} from ${from}` +
        `${survey.earliest === undefined ? "" : `, the earliest message ${day(survey.earliest)}`}:`,
      `${survey.messages} message(s) in ${survey.conversations} conversation(s), about ${survey.calls} call(s) of the small model (${this.#modelName()}), ` +
        `one conversation at a time, a call at most every ${BACKFILL_PACE_MS / 1000} s: about ${minutes} minute(s) or more. ` +
        "Metered as the extension's side work; no session is asked to do anything.",
      "Messages the extension saw live, or that an earlier backfill read, are skipped.",
    );
    if (agentNote !== undefined) {
      lines.push(agentNote);
    }
    if (collectsSecretary(project) && this.#deps.secretary !== undefined) {
      lines.push(
        "Your private chats that secretary mode recorded are read too, each chat a conversation of its own.",
      );
    }
    if (this.#deps.host.vocabularySize(project.name) === 0) {
      lines.push(
        `Project ${project.name} has no kinds yet: the model can only propose kinds, and nothing is registered until you adopt some.`,
      );
    }
    if (survey.secretaryNoFile !== undefined) {
      lines.push(
        `${survey.secretaryNoFile} voice note(s) in your secretary chats were recorded before secretary mode kept their files: they are read as they are (by any caption, else their kind), never transcribed.`,
      );
    }
    const id = randomBytes(6).toString("base64url");
    const plan: Plan = {
      project: project.name,
      ...(since !== undefined && { since }),
      until: now,
      at: now,
      ...survey,
      text: lines.join("\n"),
      ...(transcription !== undefined && { transcription }),
    };
    for (const key of this.#deps.storage.keys(PLAN_PREFIX)) {
      const old = this.#deps.storage.get(key) as Plan | undefined;
      if (old === undefined || now - old.at > PLAN_TTL_MS) {
        this.#deps.storage.delete(key);
      }
    }
    this.#deps.storage.set(`${PLAN_PREFIX}${id}`, plan);
    const text = this.#planText(plan);
    this.#deps.host.own(text);
    await this.#deps.send(run.chatId, text, {
      ...(run.threadId !== undefined && { threadId: run.threadId }),
      buttons: this.#planButtons(id, plan),
    });
    return undefined;
  }

  /** The plan's text, with its line about the voice notes as the owner chose. */
  #planText(plan: Plan): string {
    const lines = [plan.text ?? ""];
    const where = [
      ...(plan.notes === undefined ? [] : [`${plan.notes} voice note(s) in the chats`]),
      ...(plan.secretaryNotes === undefined
        ? []
        : [
            plan.notes === undefined
              ? `${plan.secretaryNotes} voice note(s) in your secretary chats`
              : `${plan.secretaryNotes} in your secretary chats`,
          ]),
    ];
    if (where.length > 0) {
      const head = `${where.join(" and ")} have no transcript yet`;
      if (plan.transcription !== "ready") {
        lines.push(
          plan.transcription === "not-configured" || plan.transcription === undefined
            ? `${head}, and are read only by any caption: transcription isn't set up for this bot (docs/transcription.md).`
            : `${head}, and are read only by any caption: transcription isn't ready (${plan.transcription}).`,
        );
      } else if (plan.transcribe === true) {
        lines.push(
          `${head}: transcribing them is on. Each is downloaded and transcribed once by the bot's transcriber before its batch goes to the model, and the transcript is kept; one that can't be is read as it is, and counted.`,
        );
      } else {
        lines.push(`${head}: transcribing them is off, so they are read only by any caption.`);
      }
    }
    return lines.filter((line) => line !== "").join("\n");
  }

  #planButtons(id: string, plan: Plan): ExtensionButton[][] {
    const rows = [
      [this.#deps.button("Start", `bs:${id}`), this.#deps.button("Cancel", `bc:${id}`)],
    ];
    if (
      (plan.notes !== undefined || plan.secretaryNotes !== undefined) &&
      plan.transcription === "ready"
    ) {
      rows.push([
        this.#deps.button(
          `Transcribe voice notes: ${plan.transcribe === true ? "on" : "off"}`,
          `bt:${id}`,
        ),
      ]);
    }
    return rows;
  }

  #modelName(): string {
    return this.#deps.host.config().model;
  }

  /** The owner's Start, Cancel or Stop (the caller checked it is the owner). */
  async onPress(press: ButtonPress): Promise<ButtonAnswer | undefined> {
    const match = /^b([scxt]):([A-Za-z0-9_-]{1,16})$/.exec(press.data);
    if (match === null) {
      return undefined;
    }
    const [, action, id] = match as unknown as [string, string, string];
    if (action === "x") {
      if (this.#job?.id !== id) {
        return { toast: "That backfill has ended already." };
      }
      this.#job.stopping = true;
      this.#save();
      this.#wake();
      return { toast: "Stopping after the current batch." };
    }
    const key = `${PLAN_PREFIX}${id}`;
    const plan = this.#deps.storage.get(key) as Plan | undefined;
    if (
      action === "t" &&
      plan !== undefined &&
      this.#deps.now() - plan.at <= PLAN_TTL_MS &&
      plan.transcription === "ready"
    ) {
      plan.transcribe = plan.transcribe !== true;
      this.#deps.storage.set(key, plan);
      const text = this.#planText(plan);
      this.#deps.host.own(text);
      try {
        await this.#deps.edit(press.chatId, press.messageId, text, {
          buttons: this.#planButtons(id, plan),
        });
      } catch (error) {
        this.#deps.log.warn(
          "knowledge.backfill_edit_failed",
          "a backfill message could not be edited",
          { error: (error as Error).message },
        );
      }
      return {
        toast: plan.transcribe
          ? "Voice notes will be transcribed."
          : "Voice notes won't be transcribed.",
      };
    }
    this.#deps.storage.delete(key);
    const close = async (text: string): Promise<void> => {
      try {
        await this.#deps.edit(press.chatId, press.messageId, text, { buttons: [] });
      } catch (error) {
        this.#deps.log.warn(
          "knowledge.backfill_edit_failed",
          "a backfill message could not be edited",
          {
            error: (error as Error).message,
          },
        );
      }
    };
    if (plan === undefined || this.#deps.now() - plan.at > PLAN_TTL_MS) {
      await close("This backfill plan has expired: send /concerns backfill again.");
      return { toast: "Expired." };
    }
    if (action === "c") {
      await close(`Backfill of project ${plan.project}: cancelled.`);
      return { toast: "Cancelled." };
    }
    if (this.#job !== undefined) {
      // The plan is used up: its buttons go, so it is plain it did not start.
      await close(
        `Backfill of project ${plan.project}: not started, a backfill is running already.`,
      );
      return { toast: "A backfill is running already.", alert: true };
    }
    const config = this.#deps.host.config().projects.get(plan.project);
    if (config === undefined) {
      await close(`Project ${plan.project} is no longer in the config.`);
      return { toast: "No such project.", alert: true };
    }
    const now = this.#deps.now();
    const transcribe = plan.transcribe === true;
    const job: Job = {
      id: randomBytes(6).toString("base64url"),
      project: plan.project,
      ...(plan.since !== undefined && { since: plan.since }),
      until: plan.until,
      total: this.survey(config, plan.since, plan.until, transcribe),
      ...(transcribe && { transcribe }),
      done: {
        conversations: 0,
        messages: 0,
        calls: 0,
        concerns: 0,
        ...(transcribe && { transcribed: 0, skipped: 0 }),
      },
      startedAt: now,
    };
    this.#notes.clear();
    this.#job = job;
    this.#save();
    await close(
      `Backfill of project ${plan.project}: started; its progress is in your private chat.`,
    );
    const text = this.#progressText(job);
    this.#deps.host.own(text);
    try {
      const [messageId] = await this.#deps.owner(text, { buttons: this.#stopButton(job) });
      if (messageId !== undefined) {
        job.progress = { chatId: press.user.id, messageId };
        this.#save();
      }
    } catch (error) {
      this.#deps.log.warn(
        "knowledge.backfill_progress_failed",
        "the backfill's progress could not be sent",
        {
          error: (error as Error).message,
        },
      );
    }
    this.#deps.log.info("knowledge.backfill_started", "a backfill started", {
      project: job.project,
      messages: job.total.messages,
      conversations: job.total.conversations,
      transcribe,
    });
    void this.#run();
    return { toast: "Started." };
  }

  // ---- Imported history -----------------------------------------------------------

  /**
   * History imported into secretary mode's record (`secretary-imported`): read
   * by an import job of the project that collects `secretary`, now when no job
   * runs, else as the one trailing import job (merged with any waiting). No
   * such project, or no record to read: nothing.
   */
  imported(chats: readonly number[], since: number | undefined, until: number): void {
    const project = this.#importProject();
    const ids = chats.filter((chat) => Number.isSafeInteger(chat));
    if (project === undefined || ids.length === 0 || this.#stopped) {
      return;
    }
    if (this.#job !== undefined) {
      const waiting = this.#trailing();
      const full = since === undefined || (waiting !== undefined && waiting.since === undefined);
      const merged: TrailingImport = {
        chats: [...new Set([...(waiting?.chats ?? []), ...ids])],
        ...(!full && { since: Math.min(since, waiting?.since ?? since) }),
        until: Math.max(until, waiting?.until ?? until),
      };
      this.#deps.storage.set(TRAILING_KEY, merged);
      return;
    }
    this.#startImport(project, { chats: ids, ...(since !== undefined && { since }), until });
  }

  /** The project an import job reads for: the one collecting `secretary`, with a record to read. */
  #importProject(): ProjectConfig | undefined {
    if (this.#deps.secretary === undefined) {
      return undefined;
    }
    for (const project of this.#deps.host.config().projects.values()) {
      if (collectsSecretary(project)) {
        return project;
      }
    }
    return undefined;
  }

  #trailing(): TrailingImport | undefined {
    const stored = this.#deps.storage.get(TRAILING_KEY) as TrailingImport | undefined;
    return stored !== undefined && Array.isArray(stored.chats) && typeof stored.until === "number"
      ? stored
      : undefined;
  }

  /** Whether an import job transcribes its voice notes: `transcribe-live`, with a transcriber. */
  #importTranscribes(): boolean {
    return this.#deps.host.config().transcribeLive && this.#deps.transcription !== undefined;
  }

  #startImport(project: ProjectConfig, wanted: TrailingImport): void {
    const transcribe = this.#importTranscribes();
    const job: Job = {
      id: randomBytes(6).toString("base64url"),
      project: project.name,
      ...(wanted.since !== undefined && { since: wanted.since }),
      until: wanted.until,
      phase: "secretary",
      import: { chats: wanted.chats },
      total: this.survey(project, wanted.since, wanted.until, transcribe, wanted.chats),
      ...(transcribe && { transcribe }),
      done: {
        conversations: 0,
        messages: 0,
        calls: 0,
        concerns: 0,
        ...(transcribe && { transcribed: 0, skipped: 0 }),
      },
      startedAt: this.#deps.now(),
    };
    this.#notes.clear();
    this.#job = job;
    this.#save();
    this.#deps.log.info("knowledge.backfill_started", "an import backfill started", {
      project: job.project,
      import: true,
      chats: wanted.chats.length,
      messages: job.total.messages,
      transcribe,
    });
    void this.#run();
  }

  /** What follows an import (for `/backfill`), or nothing when no project collects `secretary`. */
  importFollows(): string | undefined {
    const project = this.#importProject();
    if (project === undefined) {
      return undefined;
    }
    return (
      `Knowledge then reads the imported messages for concerns (project ${project.name}, ` +
      `the small model ${this.#modelName()}, a call per ${BACKFILL_BATCH} messages at most every ${BACKFILL_PACE_MS / 1000} s)` +
      `${this.#importTranscribes() ? ", their voice notes transcribed first by the bot's transcriber" : ""}: ` +
      "this spends model usage, metered as the extension's side work."
    );
  }

  /** How the import work stands now, if any runs or waits. */
  importProgress(): string | undefined {
    const job = this.#job;
    const waiting = this.#trailing() !== undefined;
    if (job?.import !== undefined) {
      return `${this.#progressText(job)}${waiting ? " More imported history waits for it." : ""}`;
    }
    return waiting ? "Imported history waits for the running knowledge backfill." : undefined;
  }

  // ---- Running ------------------------------------------------------------------

  /** After a restart: the stored job goes on, once a session had time to attach. */
  resume(): void {
    if (this.#job === undefined) {
      this.#next();
      return;
    }
    const job = this.#job;
    this.#deps.log.info("knowledge.backfill_resumed", "a backfill resumes after a restart", {
      project: job.project,
    });
    void this.#progress(job, true, "resumed after a restart");
    void (async () => {
      await this.#sleep(BACKFILL_RESUME_MS);
      await this.#run();
    })();
  }

  get running(): boolean {
    return this.#job !== undefined;
  }

  #save(): void {
    if (this.#job === undefined) {
      this.#deps.storage.delete(JOB_KEY);
    } else {
      this.#deps.storage.set(JOB_KEY, this.#job);
    }
  }

  #stopButton(job: Job): ExtensionButton[][] {
    return [[this.#deps.button("Stop", `bx:${job.id}`)]];
  }

  #sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      if (this.#stopped) {
        resolve();
        return;
      }
      const timer = this.#deps.setTimer(ms, () => {
        this.#wait = undefined;
        resolve();
      });
      this.#wait = { timer, resolve };
    });
  }

  #wake(): void {
    const wait = this.#wait;
    this.#wait = undefined;
    wait?.timer.cancel();
    wait?.resolve();
  }

  async #run(): Promise<void> {
    if (this.#running) {
      return;
    }
    this.#running = true;
    try {
      while (!this.#stopped) {
        const job = this.#job;
        if (job === undefined) {
          return;
        }
        if (job.stopping === true) {
          await this.#finish(job, "stopped by you");
          return;
        }
        let step: { finished: boolean; called: boolean };
        try {
          step = await this.#step(job);
          this.#failures = 0;
        } catch (error) {
          if (this.#stopped) {
            return;
          }
          if (error instanceof JobEnd) {
            await this.#finish(job, error.message);
            return;
          }
          this.#failures += 1;
          this.#deps.log.warn("knowledge.backfill_failed", "a backfill batch failed", {
            project: job.project,
            failures: this.#failures,
            error: (error as Error).message,
          });
          if (this.#failures >= BACKFILL_MAX_FAILURES) {
            await this.#finish(
              job,
              `ended: the model could not be asked ${this.#failures} times in a row (${(error as Error).message}). ` +
                "What was read is kept: /concerns backfill again takes up the rest",
            );
            return;
          }
          await this.#sleep(BACKFILL_RETRY_MS);
          continue;
        }
        if (this.#stopped) {
          return;
        }
        if (step.finished) {
          await this.#finish(job, "done");
          return;
        }
        await this.#progress(job);
        if (step.called) {
          await this.#sleep(BACKFILL_PACE_MS);
        }
      }
    } finally {
      this.#running = false;
      this.#next();
    }
  }

  /** Whether a project's backfill has this phase to read. */
  #reads(project: ProjectConfig, phase: Phase): boolean {
    switch (phase) {
      case "chats":
        return collectsChats(project);
      case "agent":
        return collectsAgent(project) && this.#deps.sessionHistory !== undefined;
      case "secretary":
        return collectsSecretary(project) && this.#deps.secretary !== undefined;
    }
  }

  /**
   * One batch of one conversation: the chats' first, then (for a project
   * that collects them) the messages between sessions, then (for the project
   * that collects them) the owner's secretary chats.
   */
  async #step(job: Job): Promise<{ finished: boolean; called: boolean }> {
    const project = this.#deps.host.config().projects.get(job.project);
    if (project === undefined) {
      throw new JobEnd(`ended: project ${job.project} is no longer in the config`);
    }
    let index = PHASES.indexOf(job.phase ?? (job.agent === true ? "agent" : "chats"));
    let called = false;
    for (;;) {
      const phase = PHASES[index] as Phase;
      if (this.#reads(project, phase)) {
        const step = await this.#phaseStep(job, project, phase);
        if (!step.finished) {
          return step;
        }
        called = called || step.called;
      }
      index += 1;
      if (index >= PHASES.length) {
        return { finished: true, called };
      }
      job.phase = PHASES[index] as Phase;
      delete job.conversation;
      this.#save();
      if (called) {
        // The pace holds between phases too.
        return { finished: false, called: true };
      }
    }
  }

  /** One batch of the phase's current conversation. */
  async #phaseStep(
    job: Job,
    project: ProjectConfig,
    phase: Phase,
  ): Promise<{ finished: boolean; called: boolean }> {
    const live = this.#liveSpans();
    const done = this.#done(job.project);
    switch (phase) {
      case "chats": {
        const scope = this.#scope(project);
        return this.#readStep(
          job,
          job.cursor,
          (cursor) => {
            job.cursor = cursor;
          },
          {
            page: (after) =>
              this.#deps.history({
                ...(job.since !== undefined && { since: job.since }),
                until: job.until,
                ...scope,
                ...(after !== undefined && { after }),
                notes: true,
                limit: PAGE,
              }),
            conversationOf: (message) =>
              this.#deps.host.conversationOf(message.chatId, message.threadId),
            cursorOf: (message) => message.cursor,
            takes: (message) => this.#takes(project, message, live, done, job.transcribe === true),
            ...(job.transcribe === true && {
              prepare: (batch: StoredMessage[]) => this.#transcribeNotes(job, batch),
            }),
            extract: (conversation, batch) =>
              this.#deps.host.extract(
                job.project,
                conversation,
                batch.map((message) =>
                  withSpam(pendingOf(message), this.#deps.host.spamSubject?.(message, false)),
                ),
              ),
          },
        );
      }
      case "agent": {
        const sessionHistory = this.#deps.sessionHistory;
        if (sessionHistory === undefined) {
          return { finished: true, called: false };
        }
        return this.#readStep(
          job,
          job.agentCursor,
          (cursor) => {
            job.agentCursor = cursor;
          },
          {
            page: (after) =>
              sessionHistory({
                ...(job.since !== undefined && { since: job.since }),
                until: job.until,
                ...(after !== undefined && { after }),
                limit: PAGE,
              }),
            conversationOf: sessionConversationOf,
            cursorOf: (message) => message.cursor,
            takes: (message) => this.#takesSession(project, message, live, done),
            extract: (conversation, batch) => {
              for (const message of batch) {
                this.#deps.host.given(job.project, conversation, message);
              }
              return this.#deps.host.extract(
                job.project,
                conversation,
                batch.map(pendingOfSession),
              );
            },
          },
        );
      }
      case "secretary": {
        const secretary = this.#deps.secretary;
        if (secretary === undefined) {
          return { finished: true, called: false };
        }
        return this.#readStep(
          job,
          job.secretaryCursor,
          (cursor) => {
            job.secretaryCursor = cursor;
          },
          {
            page: (after) =>
              secretary.read({
                ...(job.since !== undefined && { since: job.since }),
                until: job.until,
                ...(after !== undefined && { after }),
                ...(job.import !== undefined && { chats: job.import.chats }),
                limit: PAGE,
              }),
            conversationOf: (message) => this.#deps.host.secretaryConversation(message.chatId),
            cursorOf: (message) => message.cursor,
            takes: (message) => this.#takesSecretary(project, message, live, done),
            ...(job.transcribe === true && {
              prepare: (batch: StoredSecretaryMessage[]) =>
                this.#transcribeSecretaryNotes(job, batch),
            }),
            extract: (conversation, batch) =>
              this.#deps.host.extract(
                job.project,
                conversation,
                batch.map((message) =>
                  withSpam(
                    pendingOfSecretary(this.#deps.host, message),
                    this.#deps.host.spamSubject?.(message, true),
                  ),
                ),
              ),
          },
        );
      }
    }
  }

  /** One batch of one conversation: read on from the cursor, extract, note what was read. */
  async #readStep<M, C extends { at: number }>(
    job: Job,
    start: C | undefined,
    keep: (cursor: C) => void,
    reader: Reader<M, C>,
  ): Promise<{ finished: boolean; called: boolean }> {
    const since = job.since ?? 0;
    const batch: M[] = [];
    let cursor = start;
    let exhausted = false;
    read: for (;;) {
      const page = reader.page(cursor);
      for (const message of page) {
        const conversation = reader.conversationOf(message);
        if (conversation !== job.conversation) {
          if (batch.length > 0) {
            break read; // a batch is one conversation's
          }
          if (job.conversation !== undefined) {
            this.#markDone(job.project, job.conversation, [since, job.until]);
            job.done.conversations += 1;
          }
          job.conversation = conversation;
        }
        cursor = reader.cursorOf(message);
        if (reader.takes(message)) {
          batch.push(message);
          if (batch.length >= BACKFILL_BATCH) {
            break read;
          }
        }
      }
      if (page.length < PAGE) {
        exhausted = true;
        break;
      }
    }
    const conversation = job.conversation;
    let called = false;
    if (batch.length > 0 && conversation !== undefined) {
      const ready = reader.prepare === undefined ? batch : await reader.prepare(batch);
      if (ready.length > 0) {
        const changed = await reader.extract(conversation, ready);
        job.done.calls += 1;
        job.done.messages += ready.length;
        job.done.concerns += changed;
        called = true;
      }
    }
    if (cursor !== undefined) {
      keep(cursor);
    }
    if (conversation !== undefined) {
      if (exhausted) {
        this.#markDone(job.project, conversation, [since, job.until]);
        job.done.conversations += 1;
        delete job.conversation;
      } else if (cursor !== undefined) {
        // Partly read: up to the last message read. (Another message of the
        // conversation sent the same second, after it, counts as read too: a
        // rare loss, where the cursor alone would need a cursor per conversation.)
        this.#markDone(job.project, conversation, [since, cursor.at]);
      }
    }
    this.#save();
    return { finished: exhausted, called };
  }

  /**
   * A batch's voice notes with no transcript yet, transcribed (once: the
   * transcript is kept). One that can't be is read as it would be without
   * (its caption, if any), and counted; the transcriber's own checks and
   * limits decide, nothing is tried again here.
   */
  async #transcribeNotes(job: Job, batch: StoredMessage[]): Promise<StoredMessage[]> {
    const ready: StoredMessage[] = [];
    for (const message of batch) {
      const note = message.note;
      if (note === undefined || !untranscribed(message)) {
        ready.push(message);
        continue;
      }
      const transcript = await this.#transcribeOne(
        job,
        `${message.chatId}:${message.messageId}`,
        { chatId: message.chatId, messageId: message.messageId, kind: note.kind },
        (transcription) => transcription.transcribe(message.chatId, message.messageId),
      );
      if (transcript !== undefined) {
        const read: StoredMessage = { ...message, note: { ...note, transcript } };
        if (readable(read, false)) {
          ready.push(read);
        }
      } else if (message.text.trim() !== "") {
        ready.push(message);
      }
    }
    return ready;
  }

  /**
   * A batch of the secretary chats' with its voice notes that have no
   * transcript yet (and whose file the record keeps) transcribed, once. One
   * that can't be is read as it is (its caption, else its kind), and counted.
   */
  async #transcribeSecretaryNotes(
    job: Job,
    batch: StoredSecretaryMessage[],
  ): Promise<StoredSecretaryMessage[]> {
    const ready: StoredSecretaryMessage[] = [];
    for (const message of batch) {
      const note = message.note;
      if (note === undefined || !untranscribedSecretary(message)) {
        ready.push(message);
        continue;
      }
      const transcript = await this.#transcribeOne(
        job,
        `secretary:${message.chatId}:${message.messageId}`,
        { chatId: message.chatId, messageId: message.messageId, kind: note.kind, secretary: true },
        (transcription) => transcription.transcribeSecretary(message.chatId, message.messageId),
      );
      ready.push(
        transcript === undefined ? message : { ...message, note: { ...note, transcript } },
      );
    }
    return ready;
  }

  /**
   * One note's transcript, asked once per run (by `key`): counted as
   * transcribed, or as skipped with the reason logged. Undefined when it
   * couldn't be.
   */
  async #transcribeOne(
    job: Job,
    key: string,
    about: { chatId: number; messageId: number; kind: string; secretary?: boolean },
    call: (transcription: NoteTranscription) => Promise<string>,
  ): Promise<string | undefined> {
    if (this.#notes.has(key)) {
      return this.#notes.get(key);
    }
    let transcript: string | undefined;
    try {
      const transcription = this.#deps.transcription;
      if (transcription === undefined) {
        throw new Error("transcription is not set up for this bot");
      }
      transcript = await call(transcription);
      job.done.transcribed = (job.done.transcribed ?? 0) + 1;
    } catch (error) {
      job.done.skipped = (job.done.skipped ?? 0) + 1;
      this.#deps.log.warn(
        "knowledge.backfill_transcribe_failed",
        "a voice note could not be transcribed: read as it is",
        { project: job.project, ...about, error: (error as Error).message },
      );
    }
    this.#notes.set(key, transcript);
    return transcript;
  }

  /** What the run's transcription did, when it is on. */
  #transcribedText(job: Job): string {
    if (job.transcribe !== true) {
      return "";
    }
    const skipped = job.done.skipped ?? 0;
    return (
      `, ${job.done.transcribed ?? 0} of ${(job.total.notes ?? 0) + (job.total.secretaryNotes ?? 0)} voice note(s) transcribed` +
      (skipped === 0 ? "" : `, ${skipped} could not be (read as they were)`)
    );
  }

  #progressText(job: Job, note?: string): string {
    const from =
      (job.import === undefined ? "" : `imported history of ${job.import.chats.length} chat(s), `) +
      (job.since === undefined ? "the whole stored history" : `since ${day(job.since)}`);
    return (
      `Backfilling knowledge for project ${job.project} (${from})${note === undefined ? "" : `, ${note}`}: ` +
      `${job.done.conversations} of ${job.total.conversations} conversation(s), ` +
      `${job.done.messages} of ${job.total.messages} message(s), ` +
      `${job.done.calls} of about ${job.total.calls} model call(s)` +
      `${this.#transcribedText(job)}, ` +
      `${job.done.concerns} concern(s) found.`
    );
  }

  async #progress(job: Job, force = false, note?: string): Promise<void> {
    const now = this.#deps.now();
    if (job.progress === undefined || (!force && now - this.#edited < PROGRESS_EVERY_MS)) {
      return;
    }
    this.#edited = now;
    try {
      await this.#deps.edit(
        job.progress.chatId,
        job.progress.messageId,
        this.#progressText(job, note),
        {
          buttons: this.#stopButton(job),
        },
      );
    } catch (error) {
      // "not modified" and the like: the next one says it
      this.#deps.log.debug(
        "knowledge.backfill_edit_failed",
        "the progress message was not edited",
        {
          error: (error as Error).message,
        },
      );
    }
  }

  async #finish(job: Job, how: string): Promise<void> {
    this.#job = undefined;
    this.#notes.clear();
    this.#save();
    const text =
      `Backfill of project ${job.project} ${how}: ` +
      `${job.done.conversations} of ${job.total.conversations} conversation(s), ` +
      `${job.done.messages} message(s) read in ${job.done.calls} model call(s)` +
      `${this.#transcribedText(job)}, ` +
      `${job.done.concerns} concern(s) found.`;
    this.#deps.log.info("knowledge.backfill_ended", "a backfill ended", {
      project: job.project,
      how,
      calls: job.done.calls,
      concerns: job.done.concerns,
      ...(job.transcribe === true && {
        transcribed: job.done.transcribed ?? 0,
        skipped: job.done.skipped ?? 0,
      }),
    });
    try {
      if (job.import !== undefined && how === "done") {
        // Quiet: /backfill's status shows it.
      } else if (job.progress === undefined) {
        this.#deps.host.own(text);
        await this.#deps.owner(text);
      } else {
        await this.#deps.edit(job.progress.chatId, job.progress.messageId, text, { buttons: [] });
      }
    } catch (error) {
      this.#deps.log.warn(
        "knowledge.backfill_edit_failed",
        "the backfill's end could not be shown",
        {
          error: (error as Error).message,
        },
      );
    }
  }

  /** After a job: the trailing import job, if one waits. */
  #next(): void {
    const waiting = this.#trailing();
    if (waiting === undefined || this.#job !== undefined || this.#stopped) {
      return;
    }
    this.#deps.storage.delete(TRAILING_KEY);
    const project = this.#importProject();
    if (project !== undefined) {
      this.#startImport(project, waiting);
    }
  }

  /** For status: the running backfill, if any. */
  statusLine(): string | undefined {
    return this.#job === undefined ? undefined : this.#progressText(this.#job);
  }

  /** The switchboard stops: the job stays stored, for the next start to resume. */
  stop(): void {
    this.#stopped = true;
    this.#persistLive();
    this.#wake();
  }
}
