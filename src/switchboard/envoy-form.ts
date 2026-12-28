/**
 * `/envoy`, the owner's dialogue of the Telegram account the bot uses through the envoy
 * (docs/envoy.md#logging-in-from-the-bot, docs/design/user-login.md#logging-in): its own, not
 * `/plans` (a personal Telegram account is not an LLM provider's credential). On the switchboard's
 * form engine, as `/plans` is: the account's state, log in (by a QR code, or by phone), log out.
 *
 * The envoy runs the login; the dialogue only relays. The QR code comes as a photo of its own in
 * the owner's chat, replaced as the token expires and deleted once the login moves on. A question
 * (the api_hash at the first login, the phone number, the code Telegram sent, the 2FA password)
 * is answered on a Mini App page (`web_app`, never the bot's main Mini App) that posts to the
 * switchboard, which passes the answer to the envoy on its link: never a chat message (Telegram
 * invalidates a code sent in any chat), never the store, a log, a span or a session. Without a
 * page (no `apps.public-url`), the dialogue says so from its first message: the api_hash and the
 * 2FA password are secret answers in the chat (deleted at once, never stored, passed to the envoy
 * alone), and the login is by QR code only (a phone login's code can't go in a chat).
 *
 * Each login is a span (`envoy login`), from its start to its end, with a span per step it
 * showed; the envoy's own login span is its child (the start's event carries its context).
 *
 * On a logged-in account it also opens `/backfill`, the owner's backfill (backfill-form.ts,
 * docs/envoy.md#backfill), and shows a backfill under way.
 *
 * A bot that uses no account yet gets the setup walkthrough instead (docs/envoy.md#setting-it-up):
 * how to register an app at my.telegram.org, the api_id typed in the chat (deleted from it at
 * once, in case the api_hash is pasted instead), or an account `envoy.yaml` has already; then the
 * bot's side written into its config, the envoy (started when none runs) asked to add the account
 * with this bot, and the login started: its first question is the api_hash, on a page.
 *
 * `envoy.yaml` is one registry of the OS user's accounts, one per Telegram user, shared by its
 * bots (docs/envoy.md#accounts-and-bots): the walkthrough offers every entry ("Use account ..."),
 * a logged-in one with no new login. A new account is named without asking (`personal`, else
 * `personal-2`, ...), provisionally: the envoy renames it after the Telegram username once logged
 * in, or merges it into the user's account if there is one (docs/envoy.md#the-accounts-name). An
 * entry not logged in is reused by a fresh setup with the same api_id, and can be removed from
 * here. Each step is a span (`envoy setup ...`); none carries the api_hash.
 */
import { randomUUID } from "node:crypto";
import {
  type AccountState,
  type AccountStateName,
  API_HASH,
  type EnvoyLinkEvent,
  type LinkInfo,
  LOGIN_ANSWER,
  type LoginAsk,
  type LoginMethod,
  type LoginStep,
  parseApiId,
} from "../shared/envoy.js";
import type { Span, Tracer } from "../shared/telemetry/traces.js";
import {
  escapeHtml as esc,
  type FormButton,
  type FormContext,
  type FormDefinition,
  type FormField,
  type FormView,
  type TypedField,
  type ViewRef,
} from "./form-engine.js";

/** What the switchboard knows of the account's link (`SwitchboardServer.envoyLink`). */
export interface EnvoyLinkView {
  linked: boolean;
  state?: AccountState;
  userId?: number;
}

/** What a login of the dialogue hears from the switchboard. */
export interface EnvoyLoginWatch {
  /** A step the envoy told. */
  step(step: LoginStep): void;
  /** Its page was answered (the answer passed on to the envoy). */
  answered(): void;
}

/** What the dialogue needs from the switchboard, beside the engine's port. */
export interface EnvoyFormDeps {
  /** The account the bot's config names (`envoy.account`), as its files say now; none: none. */
  account(): Promise<string | undefined>;
  link(account: string): EnvoyLinkView | undefined;
  /** Pushes an event to the account's envoy link; false when it isn't linked. */
  send(account: string, event: EnvoyLinkEvent): boolean;
  /** The login pages (drops.ts `mintEnvoy`); none: the bot has no `apps.public-url`. */
  pages?: {
    mint(spec: { login: string; ask: LoginAsk; hint?: string; retry?: boolean }): {
      url: string;
      hash: string;
    };
    end(hash: string): void;
  };
  /** The QR code's photo in the owner's chat: shown (sent, or replaced), and taken away. */
  qr: {
    show(url: string, threadId: number | undefined): Promise<void>;
    clear(): Promise<void>;
  };
  /** Hears a login's steps and its page's answer until the returned function is called. */
  watch(login: string, account: string, watch: EnvoyLoginWatch): () => void;
  ownerId: number;
  tracer?: Tracer;
  now(): number;
  /** A new login's id (tests fix it). */
  loginId?: () => string;
  /** The setup walkthrough's work (docs/envoy.md#setting-it-up); none: the dialogue offers none. */
  setup?: EnvoySetupDeps;
  /** The owner's backfill (`/backfill`, backfill-form.ts); none: the dialogue offers none. */
  backfill?: {
    /** The run under way, as a line; none: none. */
    running(): string | undefined;
    /** Opens the `/backfill` dialogue. */
    open(threadId: number | undefined): void;
  };
}

/**
 * An entry of the envoy's registry (`envoy.yaml`), as the walkthrough offers it to join (never a
 * secret): its state and its user's username when the envoy runs and says them.
 */
export interface EnvoyAccountView {
  name: string;
  apiId: number;
  bots: string[];
  /** As the envoy's status says it; none: the envoy doesn't run (only the file was read). */
  state?: AccountStateName;
  username?: string;
}

/** Whether an entry is a logged-in Telegram user (a flood wait is a pause of one). */
function loggedIn(view: Pick<EnvoyAccountView, "state">): boolean {
  return view.state === "logged-in" || view.state === "flood-wait";
}

/** An entry as a button names it: `name (@username)`, or `name (not logged in)`. */
function entryLabel(view: EnvoyAccountView): string {
  if (loggedIn(view)) {
    return view.username === undefined ? view.name : `${view.name} (@${view.username})`;
  }
  return view.state === undefined ? view.name : `${view.name} (not logged in)`;
}

/** What the setup walkthrough asks of the switchboard. */
export interface EnvoySetupDeps {
  /** The accounts `envoy.yaml` names now; none when it can't be read. */
  accounts(): Promise<EnvoyAccountView[]>;
  /**
   * Names the account in the bot's config (`envoy: { account }`, as `/plans` writes its plans);
   * an error's text when it can't.
   */
  recordBot(account: string): Promise<string | undefined>;
  /**
   * Has the envoy (started when none runs) add the account with this bot to `envoy.yaml`, with
   * this api_id (none: the account is there already); how its link to the bot settled, or an
   * error's text.
   */
  addAccount(
    account: string,
    apiId: number | undefined,
  ): Promise<{ created: boolean; link: LinkInfo } | { error: string }>;
  /**
   * Has the envoy remove an entry that isn't logged in (its folder and its key in `envoy.yaml`;
   * the bots naming it are told), and this bot's config stop naming it; an error's text when it
   * can't.
   */
  removeAccount(account: string): Promise<string | undefined>;
}

/** The walkthrough under way: what the owner gave so far. */
export interface EnvoySetup {
  /** guide: how to get the api_id and api_hash, and the api_id; details: set up and log in. */
  stage: "guide" | "details";
  /** The account's name in `envoy.yaml`: a free one (`freeName`), or the one joined. */
  name: string;
  apiId?: number;
  /** The account is in `envoy.yaml` already (its api_id and api_hash are there). */
  existing?: boolean;
  /** The accounts `envoy.yaml` names, read when the walkthrough opened. */
  accounts: EnvoyAccountView[];
}

/** The account name a new account gets first. */
export const DEFAULT_ACCOUNT = "personal";

/** A login under way in the dialogue (or just failed). */
export interface EnvoyLogin {
  id: string;
  account: string;
  method: LoginMethod;
  /** starting: asked the envoy; qr: a code to scan is shown; ask: a page waits; answered: passed on. */
  phase: "starting" | "qr" | "ask" | "answered" | "failed";
  ask?: LoginAsk;
  retry?: boolean;
  /** The page of the question asked now. */
  page?: { url: string; hash: string };
  error?: string;
}

export interface EnvoyState {
  /** The account the bot uses; none: its config names none. */
  account?: string;
  /** What the last action did, shown until the next press. */
  done?: string;
  login?: EnvoyLogin;
  /** The thread of the owner's chat the dialogue is in. */
  threadId?: number;
  /** The setup walkthrough, while the bot uses no account. */
  setup?: EnvoySetup;
}

/** `/envoy` takes nothing but where it was sent (the QR code goes there too). */
export interface EnvoyInput {
  threadId?: number;
}

const head = (title: string): string => `👤 <b>${title}</b>`;
const code = (value: string): string => `<code>${esc(value)}</code>`;

/** An account's state as the dialogue says it. */
export function stateLine(link: EnvoyLinkView | undefined, now: number): string {
  if (link === undefined) {
    return "❔ The envoy hasn't linked it: it may not be running, or <code>envoy.yaml</code> doesn't name this bot (<code>teleclaude envoy status</code> on the host says).";
  }
  const state = link.state?.state;
  const text = (() => {
    switch (state) {
      case undefined:
        return "❔ no state told yet";
      case "logged-in":
        return "🟢 logged in";
      case "logged-out":
        return "⚪ logged out";
      case "revoked":
        return "⛔ its login was ended (from another device, or it expired)";
      case "deactivated":
        return "⛔ Telegram says the account is deleted";
      case "frozen":
        return "🧊 Telegram froze the account: it is read-only";
      case "flood-wait": {
        const until = link.state?.until;
        return until !== undefined && until > now
          ? `⏳ Telegram asked it to wait (${Math.ceil((until - now) / 1000)} s more)`
          : "⏳ Telegram asked it to wait";
      }
      case "unavailable":
        return "⚠️ the envoy can't use it (<code>teleclaude envoy status</code> on the host says why)";
    }
  })();
  return link.linked ? text : `${text} · <i>its link is down now: the envoy may have stopped</i>`;
}

/** What a question asks for, in the login's view. */
const ASK_TEXT: Record<LoginAsk, string> = {
  "api-hash":
    "The envoy needs your app's <b>api_hash</b> first (my.telegram.org, API development tools). Enter it on the page: it is kept on the bot's machine for the envoy alone.",
  phone:
    "Enter the account's <b>phone number</b> on the page. Telegram then sends a login code to the account's other devices.",
  code: "Telegram sent a <b>login code</b> to the account's other devices. Enter it on the page, <b>never in this chat</b>: Telegram invalidates a code sent in any chat.",
  password:
    "The account has a <b>two-step verification password</b>: enter it on the page. It goes to the envoy for this login and is never stored.",
};

/** Where the walkthrough points. */
const MY_TELEGRAM = "https://my.telegram.org";
const API_TERMS = "https://core.telegram.org/api/terms";
const ENVOY_DOCS = "https://github.com/zmij/teleclaude/blob/master/docs/envoy.md";

/** Step 1: how to register an app and find its api_id and api_hash. */
function guideText(pages: boolean): string {
  return [
    "🧭 <b>Set it up</b> · step 1 of 2: your app's api_id",
    "",
    `The envoy logs in to your own Telegram account through an app of yours, registered at <a href="${MY_TELEGRAM}">my.telegram.org</a>:`,
    "",
    `1. Open <a href="${MY_TELEGRAM}">my.telegram.org</a> and log in with the account's phone number. The code comes in the Telegram app, from Telegram's own account: type it <b>only on that site</b>, never in a chat.`,
    "2. Open <b>API development tools</b> and fill in the form: any app title (better without the word “Telegram”), a short name of 5 to 32 letters or digits, the URL left empty, the platform Desktop or Other. Then <b>Create application</b>.",
    "3. The page shows the <b>api_id</b> (a number; not secret alone) and the <b>api_hash</b> (32 characters, 0–9 and a–f; <b>secret</b>).",
    "",
    "An account has one app: if you made one before, the page shows it. A bare “ERROR” on the form is a known glitch: turn a VPN or an ad blocker off, try another browser, or a plain, short title.",
    "",
    `Using the API is under Telegram's <a href="${API_TERMS}">API Terms of Service</a>; keeping to them is yours, as with any client you run. More in <a href="${ENVOY_DOCS}">docs/envoy.md</a>.`,
    "",
    pages
      ? "The api_id goes in this chat; the api_hash goes on a page of its own when the login asks for it, <b>never in a chat</b>."
      : "The api_id goes in this chat. ⚠️ This bot has no Mini App pages (<code>apps.public-url</code>), so the api_hash and a 2FA password go in this chat too, when the login asks: each message is deleted at once (it sits in the chat a moment until then), stored nowhere and passed to the envoy alone. The login is by <b>QR code only</b>: Telegram invalidates a login code sent in any chat.",
  ].join("\n");
}

/** How the secrets go, said up front: on pages, or (no `apps.public-url`) in the chat. */
function secretsLine(pages: boolean): string {
  return pages
    ? "🔐 What the login asks (the api_hash, a phone number, a code, a 2FA password) goes on a page of its own, never in a chat."
    : "🔐 This bot has no Mini App pages (<code>apps.public-url</code>), so the api_hash and a 2FA password are sent in this chat: each message is deleted at once (it sits in the chat a moment until then), stored nowhere and passed to the envoy alone. The login is by <b>QR code only</b>: Telegram invalidates a login code sent in any chat.";
}

/** The questions the chat takes as secret answers when there are no pages. */
type ChatAsk = Extract<LoginAsk, "api-hash" | "password">;
const isChatAsk = (ask: LoginAsk): ask is ChatAsk => ask === "api-hash" || ask === "password";

/** A question asked in the chat, in the login's view. */
const CHAT_ASK_TEXT: Record<ChatAsk, string> = {
  "api-hash":
    "The envoy needs your app's <b>api_hash</b> first (my.telegram.org, API development tools): send it in reply to my prompt below. It is deleted from the chat at once and kept on the bot's machine for the envoy alone.",
  password:
    "The account has a <b>two-step verification password</b>: send it in reply to my prompt below. It is deleted from the chat at once, goes to the envoy for this login and is never stored.",
};

/** The prompt of a question asked in the chat (markdown). */
export const CHAT_ASK_PROMPT: Record<ChatAsk, string> = {
  "api-hash":
    "Your app's **api_hash** (my.telegram.org, API development tools): 32 characters, 0 to 9 and a to f. Your message is deleted from the chat at once (it sits there a moment until then), stored nowhere and passed to the envoy alone.",
  password:
    "The account's **two-step verification password**. Your message is deleted from the chat at once (it sits there a moment until then), stored nowhere and passed to the envoy for this login alone.",
};

const CHAT_ASK_BUTTON: Record<ChatAsk, string> = {
  "api-hash": "✍️ Send the api_hash",
  password: "✍️ Send the password",
};

const ASK_BUTTON: Record<LoginAsk, string> = {
  "api-hash": "🔐 Enter the api_hash",
  phone: "📱 Enter the phone number",
  code: "🔐 Enter the code",
  password: "🔐 Enter the password",
};

/** An account name envoy.yaml doesn't have yet: `personal`, else `personal-2`, ... */
export function freeName(accounts: readonly { name: string }[]): string {
  const taken = new Set(accounts.map((account) => account.name));
  if (!taken.has(DEFAULT_ACCOUNT)) {
    return DEFAULT_ACCOUNT;
  }
  for (let n = 2; ; n++) {
    const name = `${DEFAULT_ACCOUNT}-${n}`;
    if (!taken.has(name)) {
      return name;
    }
  }
}

export function envoyForm(deps: EnvoyFormDeps): FormDefinition<EnvoyState, EnvoyInput> {
  /** The login under way (one per bot): a new `/envoy` cancels it. */
  let active:
    | { id: string; account: string; unwatch: () => void; span?: Span; page?: string }
    | undefined;

  /** Ends the login the dialogue drives: its page, its QR photo, its span; told to the envoy. */
  const endActive = async (outcome: string, tell: boolean): Promise<void> => {
    const left = active;
    active = undefined;
    if (left === undefined) {
      return;
    }
    left.unwatch();
    if (left.page !== undefined) {
      deps.pages?.end(left.page);
    }
    if (tell) {
      deps.send(left.account, { type: "envoy-login-cancel", login: left.id });
    }
    left.span?.setAttribute("teleclaude.outcome", outcome);
    if (outcome !== "done") {
      left.span?.setAttribute("error.type", outcome);
      left.span?.fail(outcome);
    }
    left.span?.end();
    await deps.qr.clear().catch(() => undefined);
  };

  /** A span of one step of the login, under its own. */
  const stepSpan = (name: string, attributes: Record<string, string | boolean>): void => {
    const tracer = deps.tracer;
    if (tracer === undefined || active?.span === undefined) {
      return;
    }
    const span = tracer.start(name, { parent: active.span, attributes });
    span.end();
  };

  /** A step the envoy told, in turn with the presses. */
  const onStep = async (c: FormContext<EnvoyState>, id: string, step: LoginStep) => {
    const login = c.state.login;
    if (login?.id !== id || active?.id !== id) {
      return;
    }
    const ended = (phase: "failed", error: string) => {
      login.phase = phase;
      login.error = error;
    };
    switch (step.kind) {
      case "qr": {
        stepSpan("envoy login qr", { "teleclaude.envoy.login.step": "qr" });
        login.phase = "qr";
        try {
          await deps.qr.show(step.url, c.state.threadId);
        } catch (error) {
          c.note(`The QR code couldn't be shown: ${esc((error as Error).message)}`);
        }
        return;
      }
      case "ask": {
        const pages = deps.pages;
        stepSpan("envoy login ask", {
          "teleclaude.envoy.login.step": "ask",
          "teleclaude.envoy.login.ask": step.ask,
          "teleclaude.envoy.login.retry": step.retry === true,
          "teleclaude.envoy.login.via": pages !== undefined ? "page" : "chat",
        });
        await deps.qr.clear().catch(() => undefined);
        if (active.page !== undefined) {
          deps.pages?.end(active.page);
          delete active.page;
        }
        if (pages === undefined) {
          if (!isChatAsk(step.ask)) {
            // A phone login isn't offered without a page; a code can't go in a chat.
            ended(
              "failed",
              `the ${step.ask} is entered on a Mini App page, and this bot has no apps.public-url for one. Log in by QR code, or on the host: teleclaude envoy login --phone ${login.account}`,
            );
            await endActive("no-page", true);
            return;
          }
          login.phase = "ask";
          login.ask = step.ask;
          delete login.page;
          if (step.retry === true) {
            login.retry = true;
          } else {
            delete login.retry;
          }
          c.ask(chatAskField(id, step.ask));
          return;
        }
        let page: { url: string; hash: string };
        try {
          page = pages.mint({
            login: id,
            ask: step.ask,
            ...(step.hint !== undefined && { hint: step.hint }),
            ...(step.retry === true && { retry: true }),
          });
        } catch (error) {
          ended("failed", (error as Error).message);
          await endActive("no-page", true);
          return;
        }
        active.page = page.hash;
        login.phase = "ask";
        login.ask = step.ask;
        login.page = page;
        if (step.retry === true) {
          login.retry = true;
        } else {
          delete login.retry;
        }
        return;
      }
      case "done": {
        stepSpan("envoy login done", {
          "teleclaude.envoy.login.step": "done",
          "teleclaude.envoy.renamed": step.account !== undefined && !step.merged,
          "teleclaude.envoy.merged": step.merged === true,
        });
        await endActive("done", false);
        delete c.state.login;
        // Renamed after the user's username, or merged into the user's account: the bot's
        // config names that one now (the envoy told the switchboard before this step).
        const now = step.account ?? login.account;
        c.state.account = now;
        const named =
          step.merged === true
            ? `✅ You were logged in already, as ${code(now)}: one account per Telegram user, so ${code(login.account)} is merged into it (its new session logged out) and this bot uses ${code(now)}.`
            : step.account !== undefined && step.account !== login.account
              ? `✅ The envoy is logged in to ${code(now)} (named after your Telegram username; it was ${code(login.account)}).`
              : step.kept === "taken"
                ? `✅ The envoy is logged in to ${code(now)}. It keeps that name: another account in envoy.yaml has your username's.`
                : `✅ The envoy is logged in to ${code(now)}.`;
        c.state.done =
          step.userId === deps.ownerId
            ? named
            : `⚠️ The envoy logged in to ${code(now)} as Telegram user ${step.userId}, not as you (the bot's owner): this bot won't use it. Log it out on the host (<code>teleclaude envoy logout ${esc(now)}</code>) and log in with your own account.`;
        c.home();
        return;
      }
      case "failed": {
        stepSpan("envoy login failed", { "teleclaude.envoy.login.step": "failed" });
        ended("failed", step.error);
        await endActive("failed", false);
        return;
      }
    }
  };

  /**
   * A question of the login typed in the chat (no pages): a secret answer, so the switchboard
   * deletes it from the chat at once and records none of it; checked here, and passed on the
   * account's envoy link alone. A refusal never repeats it.
   */
  const chatAskField = (id: string, ask: ChatAsk): TypedField<EnvoyState> => ({
    ask: CHAT_ASK_PROMPT[ask],
    placeholder: ask === "api-hash" ? "api_hash" : "password",
    secret: true,
    // Back to the login's view, which shows how it goes on.
    stay: true,
    take: (text, ctx) => {
      const answer = text.trim();
      if (ask === "api-hash" && !API_HASH.test(answer)) {
        return "That isn't an api_hash: it is 32 characters, 0 to 9 and a to f, as my.telegram.org shows it. Your message is deleted; send the api_hash again.";
      }
      if (!LOGIN_ANSWER.test(answer)) {
        return "That can't be passed on: it takes one line of plain characters (letters, digits, spaces and punctuation, without accents). Your message is deleted.";
      }
      const login = ctx.state.login;
      if (login?.id !== id || active?.id !== id || login.phase !== "ask") {
        ctx.note("This login has ended: nothing was passed on.");
        return undefined;
      }
      if (!deps.send(login.account, { type: "envoy-login-answer", login: id, answer })) {
        login.phase = "failed";
        login.error = "the envoy isn't linked to this bot now: is it running?";
        void endActive("not-linked", false);
        return undefined;
      }
      stepSpan("envoy login answered", { "teleclaude.envoy.login.step": "answered" });
      login.phase = "answered";
      delete login.ask;
      return undefined;
    },
  });

  /** Starts a login: the envoy is asked, and its steps come back through `watch`. */
  const startLogin = async (ctx: FormContext<EnvoyState>, method: LoginMethod): Promise<void> => {
    const account = ctx.state.account;
    // A phone login needs a page: its code can't go in a chat.
    if (account === undefined || (method === "phone" && deps.pages === undefined)) {
      return;
    }
    await endActive("replaced", true);
    const id = (deps.loginId ?? (() => randomUUID().replaceAll("-", "")))();
    const span = deps.tracer?.start("envoy login", {
      kind: "internal",
      parent: null,
      attributes: {
        "teleclaude.envoy.account": account,
        "teleclaude.envoy.login.method": method,
      },
    });
    const unwatch = deps.watch(id, account, {
      step: (step) => ctx.later((c) => onStep(c, id, step)),
      answered: () =>
        ctx.later((c) => {
          const login = c.state.login;
          if (login?.id === id && login.phase === "ask") {
            stepSpan("envoy login answered", { "teleclaude.envoy.login.step": "answered" });
            login.phase = "answered";
            delete login.page;
          }
        }),
    });
    active = { id, account, unwatch, ...(span !== undefined && { span }) };
    ctx.state.login = { id, account, method, phase: "starting" };
    const event: EnvoyLinkEvent = { type: "envoy-login", account, login: id, method };
    // Sent in the login's span: the envoy's span of it is its child.
    const sent =
      span === undefined || deps.tracer === undefined
        ? deps.send(account, event)
        : deps.tracer.run(span, () => deps.send(account, event));
    if (!sent) {
      ctx.state.login.phase = "failed";
      ctx.state.login.error = "the envoy isn't linked to this bot now: is it running?";
      await endActive("not-linked", false);
    }
    ctx.open({ id: "login" });
  };

  const cancelLogin = async (ctx: FormContext<EnvoyState>): Promise<void> => {
    const login = ctx.state.login;
    delete ctx.state.login;
    if (login !== undefined && login.phase !== "failed") {
      await endActive("cancelled", true);
      ctx.state.done = "✖ The login is cancelled.";
    }
    ctx.home();
  };

  /** A span of one step of the walkthrough, ended at once. */
  const setupSpan = (step: string, attributes: Record<string, string | boolean> = {}): void => {
    deps.tracer
      ?.start(`envoy setup ${step}`, {
        parent: null,
        attributes: { "teleclaude.envoy.setup.step": step, ...attributes },
      })
      .end();
  };

  /** The api_id, typed: digits only; deleted from the chat at once (the api_hash may be pasted). */
  const apiIdField: TypedField<EnvoyState> = {
    ask: "The **api_id** of your app (my.telegram.org, API development tools): the number, digits only. Not the api_hash: that goes on a page later, never in a chat.",
    placeholder: "1234567",
    secret: true,
    take: (text, ctx) => {
      const apiId = parseApiId(text);
      setupSpan("api-id", { "teleclaude.envoy.setup.valid": apiId !== undefined });
      if (apiId === undefined) {
        return /^[0-9a-f]{32}$/i.test(text.trim())
          ? "That looks like the api_hash: it is deleted from the chat. Treat it as seen: if anyone else could read this chat, make a new app at my.telegram.org. The api_id is the number; send that."
          : "That isn't an api_id: send the number my.telegram.org shows, digits only.";
      }
      const setup = ctx.state.setup;
      if (setup === undefined) {
        return undefined;
      }
      // One entry per user: an entry with this api_id that isn't logged in (a login never
      // finished, maybe from another bot) is taken up again rather than another added.
      const pending = setup.accounts.find(
        (account) => account.apiId === apiId && !loggedIn(account),
      );
      if (pending !== undefined) {
        setup.name = pending.name;
      }
      const held = setup.accounts.find((account) => account.name === setup.name);
      if (held !== undefined && held.apiId !== apiId) {
        // A name taken with another api_id: the account gets a free one.
        setup.name = freeName(setup.accounts);
      }
      setup.apiId = apiId;
      if (held?.apiId === apiId) {
        setup.existing = true;
      } else {
        delete setup.existing;
      }
      setup.stage = "details";
      return undefined;
    },
  };

  /** A new walkthrough, from the accounts envoy.yaml names now. */
  const newSetup = async (): Promise<EnvoySetup> => {
    const accounts = (await deps.setup?.accounts().catch(() => [])) ?? [];
    setupSpan("guide", { "teleclaude.envoy.setup.accounts": accounts.length > 0 });
    return { stage: "guide", name: freeName(accounts), accounts };
  };

  /**
   * The walkthrough's end: the bot's side written, the account added by the envoy with this bot,
   * then the login started. In a span, `envoy setup`, whose children are its steps and the envoy's
   * request; a step that fails says why and leaves the walkthrough where it was.
   */
  const finishSetup = async (ctx: FormContext<EnvoyState>, method: LoginMethod): Promise<void> => {
    const setup = ctx.state.setup;
    const work = deps.setup;
    if (setup === undefined || work === undefined || setup.apiId === undefined) {
      return;
    }
    const name = setup.name;
    const run = async (span: Span | undefined): Promise<void> => {
      const outcome = (value: string): void => {
        span?.setAttribute("teleclaude.outcome", value);
        if (value !== "login" && value !== "logged-in") {
          span?.setAttribute("error.type", value);
          span?.fail(value);
        }
      };
      const recorded = await work.recordBot(name);
      if (recorded !== undefined) {
        outcome("bot-not-recorded");
        ctx.state.done = `⚠️ The bot's config couldn't name the account: ${esc(recorded)}`;
        return;
      }
      const added = await work.addAccount(name, setup.existing === true ? undefined : setup.apiId);
      // From here the bot's config names the account: the dialogue is the account's.
      ctx.state.account = name;
      delete ctx.state.setup;
      if ("error" in added) {
        outcome("envoy-refused");
        ctx.state.done = `⚠️ The bot's config names ${code(name)} now, but the envoy didn't add it: ${esc(added.error)}`;
        return;
      }
      span?.setAttribute("teleclaude.envoy.created", added.created);
      if (added.link.state !== "linked") {
        outcome(`link-${added.link.state}`);
        ctx.state.done = `⚠️ The envoy added ${code(name)}, but its link to this bot is ${esc(added.link.state)}${added.link.reason === undefined ? "" : `: ${esc(added.link.reason)}`}. ↻ Refresh once it links; <code>teleclaude envoy status</code> on the host says more.`;
        return;
      }
      if (deps.link(name)?.state?.state === "logged-in") {
        // An account another bot uses, logged in already: nothing to log in.
        outcome("logged-in");
        ctx.state.done = `✅ This bot uses ${code(name)} now, which the envoy is logged in to already.`;
        return;
      }
      outcome("login");
      await startLogin(ctx, method);
    };
    const tracer = deps.tracer;
    if (tracer === undefined) {
      await run(undefined);
      return;
    }
    await tracer.withSpan(
      "envoy setup",
      {
        parent: null,
        attributes: {
          "teleclaude.envoy.setup.step": "finish",
          "teleclaude.envoy.account": name,
          "teleclaude.envoy.login.method": method,
          "teleclaude.envoy.setup.existing": setup.existing === true,
        },
      },
      run,
    );
  };

  /** Joins an entry of the registry: its api_id is known, so the next step is the last. */
  const useEntry = (c: FormContext<EnvoyState>, account: EnvoyAccountView): void => {
    const held = c.state.setup;
    if (held === undefined) {
      return;
    }
    setupSpan("existing", { "teleclaude.envoy.setup.logged_in": loggedIn(account) });
    held.name = account.name;
    held.apiId = account.apiId;
    held.existing = true;
    held.stage = "details";
  };

  const pressed =
    (run: (ctx: FormContext<EnvoyState>) => void | Promise<void>) =>
    (ctx: FormContext<EnvoyState>): void | Promise<void> => {
      delete ctx.state.done;
      return run(ctx);
    };

  /** Removes an entry that isn't logged in, through the envoy; the dialogue says how it went. */
  const removeEntry = async (c: FormContext<EnvoyState>, name: string): Promise<void> => {
    const work = deps.setup;
    if (work === undefined) {
      c.home();
      return;
    }
    const error = await work.removeAccount(name);
    setupSpan("remove", { "teleclaude.envoy.setup.removed": error === undefined });
    if (error !== undefined) {
      c.state.done = `⚠️ ${code(name)} wasn't removed: ${esc(error)}`;
      c.home();
      return;
    }
    c.state.done = `🗑 ${code(name)} is removed from envoy.yaml.`;
    if (c.state.account === name) {
      delete c.state.account;
    }
    const account = await deps.account();
    if (account === undefined) {
      c.state.setup = await newSetup();
    } else {
      c.state.account = account;
    }
    c.home();
  };

  const views: Record<
    string,
    (ctx: FormContext<EnvoyState>, ref: ViewRef) => FormView<EnvoyState>
  > = {
    remove: (_ctx, ref) => {
      const name = typeof ref.data === "string" ? ref.data : "";
      return {
        html: `${head(`Remove ${esc(name)}?`)}

The entry isn't logged in: the envoy removes it from <code>envoy.yaml</code> with its folder (its api_hash and its audit log), and every bot that names it stops naming it. You can set an account up again here.`,
        rows: [
          [
            {
              text: `🗑 Yes, remove ${name}`,
              run: pressed((c) => removeEntry(c, name)),
            },
          ],
        ],
        back: "⬅️ Back",
      };
    },
    login: (ctx) => {
      const login = ctx.state.login;
      if (login === undefined) {
        return { html: `${head("Log in")}\n\n<i>No login under way.</i>`, rows: [] };
      }
      const title = `${head(`Log in: ${esc(login.account)}`)} · ${login.method === "qr" ? "QR code" : "phone"}`;
      const cancel: FormButton<EnvoyState> = { text: "✖ Cancel", run: cancelLogin };
      switch (login.phase) {
        case "failed":
          return {
            html: `${title}\n\n❌ The login ended: ${esc(login.error ?? "no reason given")}`,
            rows: [[{ text: "⬅️ Back", run: cancelLogin }]],
            back: false,
          };
        case "starting":
          return {
            html: `${title}\n\n<i>Asking the envoy…</i>`,
            rows: [[cancel]],
            back: false,
          };
        case "qr":
          return {
            html: `${title}\n\nScan the QR code I sent with Telegram on another device logged in to the account: Settings → Devices → Link Desktop Device. It is replaced as it expires.`,
            rows: [[cancel]],
            back: false,
          };
        case "answered":
          return {
            html: `${title}\n\n<i>Passed on: waiting for Telegram…</i>`,
            rows: [[cancel]],
            back: false,
          };
        case "ask": {
          const ask = login.ask ?? "code";
          const again = login.retry === true ? "❗ That wasn't right: try again.\n\n" : "";
          if (deps.pages === undefined && isChatAsk(ask)) {
            const id = login.id;
            return {
              html: `${title}\n\n${again}${CHAT_ASK_TEXT[ask]}`,
              rows: [
                [{ text: CHAT_ASK_BUTTON[ask], run: (c) => c.ask(chatAskField(id, ask)) }],
                [cancel],
              ],
              back: false,
            };
          }
          return {
            html: `${title}\n\n${again}${ASK_TEXT[ask]}`,
            rows: [
              ...(login.page === undefined
                ? []
                : [[{ text: ASK_BUTTON[ask], webApp: login.page.url }]]),
              [cancel],
            ],
            back: false,
          };
        }
      }
    },
    logout: (ctx) => ({
      html: `${head(`Log ${esc(ctx.state.account ?? "")} out?`)}\n\nThe envoy logs the account out of Telegram and deletes its session and its cache; the api_hash and the audit log stay. You can log in again here.`,
      rows: [
        [
          {
            text: "🚪 Yes, log out",
            run: pressed(async (c) => {
              const account = c.state.account;
              if (account === undefined) {
                c.home();
                return;
              }
              const tracer = deps.tracer;
              const send = () => deps.send(account, { type: "envoy-logout", account });
              // Sent in its span: the envoy's logout is its child.
              const sent =
                tracer === undefined
                  ? send()
                  : await tracer.withSpan(
                      "envoy logout",
                      { parent: null, attributes: { "teleclaude.envoy.account": account } },
                      async () => send(),
                    );
              c.state.done = sent
                ? "🚪 The envoy is logging the account out: ↻ Refresh to see it."
                : "The envoy isn't linked to this bot now: nothing was done.";
              c.home();
            }),
          },
        ],
      ],
      back: "⬅️ Back",
    }),
  };

  const fields = (state: EnvoyState): FormField<EnvoyState>[] => {
    const setup = state.setup;
    if (setup !== undefined) {
      if (setup.stage === "guide") {
        return [{ button: "", line: guideText(deps.pages !== undefined), noButton: true }];
      }
      return [
        {
          button: "",
          line: "🧭 <b>Set it up</b> · step 2 of 2: log in",
          noButton: true,
        },
        {
          button: "",
          line: `<b>Account</b>: ${code(setup.name)} ${setup.existing === true ? "<i>(in envoy.yaml already)</i>" : "<i>(its name in envoy.yaml: rename it there later if you like)</i>"}`,
          noButton: true,
        },
        {
          button: "🔢 api_id",
          line: `<b>api_id</b>: ${setup.apiId === undefined ? "<i>not given</i>" : code(String(setup.apiId))}`,
          ...(setup.existing === true
            ? { locked: "The account's api_id is in envoy.yaml already." }
            : { typed: apiIdField }),
        },
        {
          button: "",
          line: `A press below: this bot's config names the account, the envoy adds it to envoy.yaml with this bot, and the login starts${setup.existing === true ? "" : deps.pages !== undefined ? ": the api_hash on a page first" : ": the api_hash in this chat first, deleted at once"}, then ${deps.pages !== undefined ? "a QR code to scan or your phone number" : "a QR code to scan (the only way without pages)"}.`,
          noButton: true,
        },
      ];
    }
    if (state.account === undefined) {
      return [
        {
          button: "",
          line: "<i>This bot uses no Telegram account: name one in its config (</i><code>envoy: { account }</code><i>) and in </i><code>envoy.yaml</code><i>. See docs/envoy.md.</i>",
          noButton: true,
        },
      ];
    }
    const running = deps.backfill?.running();
    const link = deps.link(state.account);
    const loggedIn = link?.state?.state === "logged-in" || link?.state?.state === "flood-wait";
    return [
      {
        button: "",
        line: `<b>Account</b>: ${code(state.account)}\n<b>State</b>: ${stateLine(link, deps.now())}${running === undefined ? "" : `\n${running}`}${loggedIn ? "" : `\n\n${secretsLine(deps.pages !== undefined)}`}`,
        noButton: true,
      },
    ];
  };

  const extraRows = (state: EnvoyState): FormButton<EnvoyState>[][] => {
    const setup = state.setup;
    if (setup !== undefined) {
      if (setup.stage === "guide") {
        return [
          [
            { text: "🌐 my.telegram.org", url: MY_TELEGRAM },
            { text: "📖 docs/envoy.md", url: ENVOY_DOCS },
          ],
          [{ text: "🔢 Enter the api_id", run: pressed((c) => c.ask(apiIdField)) }],
          // Every entry of the registry, whichever bots it serves: joining one adds this bot.
          ...setup.accounts.map((account) => [
            {
              text: `🔗 Use account ${entryLabel(account)}`,
              run: pressed((c) => useEntry(c, account)),
            },
            ...(account.state !== undefined && !loggedIn(account)
              ? [
                  {
                    text: `🗑 Remove ${account.name}`,
                    run: pressed((c) => c.open({ id: "remove", data: account.name })),
                  },
                ]
              : []),
          ]),
        ];
      }
      // A logged-in entry with the api_id typed: likely the owner's own, offered to join.
      const same = setup.accounts.filter(
        (account) =>
          setup.existing !== true &&
          account.apiId === setup.apiId &&
          account.name !== setup.name &&
          loggedIn(account),
      );
      const joined = setup.accounts.find((account) => account.name === setup.name);
      return [
        ...same.map((account) => [
          {
            text: `🔗 Use account ${entryLabel(account)} instead`,
            run: pressed((c) => useEntry(c, account)),
          },
        ]),
        setup.existing === true && joined !== undefined && loggedIn(joined)
          ? [{ text: "🔗 Use this account", run: pressed((c) => finishSetup(c, "qr")) }]
          : [
              { text: "📷 Set up, log in by QR code", run: pressed((c) => finishSetup(c, "qr")) },
              ...(deps.pages !== undefined
                ? [
                    {
                      text: "📱 Set up, log in by phone",
                      run: pressed((c) => finishSetup(c, "phone")),
                    },
                  ]
                : []),
            ],
        [
          {
            text: "⬅️ The instructions",
            run: pressed((c) => {
              if (c.state.setup !== undefined) {
                c.state.setup.stage = "guide";
              }
            }),
          },
        ],
      ];
    }
    const account = state.account;
    const link = account === undefined ? undefined : deps.link(account);
    if (account !== undefined && link === undefined && deps.setup !== undefined) {
      // Named in the config, never linked: the envoy may not run, or envoy.yaml lacks it.
      return [
        [
          {
            text: "🧭 Set it up here",
            run: pressed(async (c) => {
              const setup = await newSetup();
              const held = setup.accounts.find((each) => each.name === account);
              setup.name = account;
              if (held !== undefined) {
                setup.apiId = held.apiId;
                setup.existing = true;
                setup.stage = "details";
              }
              c.state.setup = setup;
            }),
          },
        ],
      ];
    }
    if (link === undefined || !link.linked) {
      return [];
    }
    if (link.state?.state === "logged-in" || link.state?.state === "flood-wait") {
      const backfill = deps.backfill;
      const rows: FormButton<EnvoyState>[][] = [];
      if (backfill !== undefined) {
        rows.push([
          {
            text: "📥 Backfill…",
            run: pressed((c) => {
              c.state.done = "📥 /backfill opened below.";
              backfill.open(c.state.threadId);
            }),
          },
        ]);
      }
      rows.push([{ text: "🚪 Log out", run: pressed((c) => c.open({ id: "logout" })) }]);
      return rows;
    }
    const remove: FormButton<EnvoyState>[][] =
      deps.setup !== undefined && account !== undefined
        ? [
            [
              {
                text: "🗑 Remove this account",
                run: pressed((c) => c.open({ id: "remove", data: account })),
              },
            ],
          ]
        : [];
    if (link.state?.state === "unavailable") {
      return remove;
    }
    return [
      [
        { text: "📷 Log in with a QR code", run: pressed((c) => startLogin(c, "qr")) },
        ...(deps.pages !== undefined
          ? [{ text: "📱 Log in by phone", run: pressed((c) => startLogin(c, "phone")) }]
          : []),
      ],
      ...remove,
    ];
  };

  return {
    name: "envoy",
    loading: `${head("Telegram account")}\n\n<i>Looking…</i>`,
    cancelled: "👤 Closed: the account stays as it is.",
    dismiss: "✖️ Close",
    title: (state) =>
      `${head("Telegram account")}\nThe account of yours the envoy logs in to for this bot (docs/envoy.md).${state.done === undefined ? "" : `\n\n${state.done}`}`,
    fields,
    extraRows,
    view: (ref: ViewRef, ctx) => {
      const draw = views[ref.id];
      return draw === undefined ? { html: "?", rows: [] } : draw(ctx, ref);
    },
    action: {
      button: "↻ Refresh",
      run: async (state) => {
        delete state.done;
        const account = await deps.account();
        if (account === undefined) {
          delete state.account;
          if (deps.setup !== undefined && state.setup === undefined) {
            state.setup = await newSetup();
          }
        } else {
          state.account = account;
          delete state.setup;
        }
        return { view: { id: "form" } };
      },
    },
    init: async (input) => {
      // A login left under way in an older dialogue is cancelled: nobody sees it any more.
      await endActive("replaced", true);
      const account = await deps.account();
      const threadId = input.threadId;
      // No account yet: the walkthrough sets one up.
      const setup =
        account === undefined && deps.setup !== undefined ? await newSetup() : undefined;
      return {
        state: {
          ...(account !== undefined && { account }),
          ...(threadId !== undefined && { threadId }),
          ...(setup !== undefined && { setup }),
        },
      };
    },
  };
}
