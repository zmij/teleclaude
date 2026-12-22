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
 * page (no `apps.public-url`), a login that needs one ends and says to log in on the host.
 *
 * Each login is a span (`envoy login`), from its start to its end, with a span per step it
 * showed; the envoy's own login span is its child (the start's event carries its context).
 *
 * On a logged-in account it also starts and stops the owner's backfill (envoy-backfill.ts,
 * docs/envoy.md#backfill), after a confirmation.
 *
 * A bot that uses no account yet gets the setup walkthrough instead (docs/envoy.md#setting-it-up):
 * how to register an app at my.telegram.org, the api_id typed in the chat (deleted from it at
 * once, in case the api_hash is pasted instead), the account's name (or an account `envoy.yaml`
 * has already), then the bot's side written into its config, the envoy (started when none runs)
 * asked to add the account with this bot, and the login started: its first question is the
 * api_hash, on a page. Each step is a span (`envoy setup ...`); none carries the api_hash.
 */
import { randomUUID } from "node:crypto";
import {
  ACCOUNT_NAME,
  type AccountState,
  type EnvoyLinkEvent,
  type LinkInfo,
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
  /** The owner's backfill (envoy-backfill.ts); none: the dialogue offers none. */
  backfill?: {
    /** The chats a backfill reads: chat automation's of the record; undefined: no record kept. */
    chats(): number[] | undefined;
    /** The run under way, as a line; none: none. */
    running(): string | undefined;
    /** Starts one; an error's text when it can't. */
    start(account: string, chats: number[], threadId: number | undefined): string | undefined;
    stop(): boolean;
  };
}

/** An account `envoy.yaml` names, as the walkthrough offers it to join (never a secret). */
export interface EnvoyAccountView {
  name: string;
  apiId: number;
  bots: string[];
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
}

/** The walkthrough under way: what the owner gave so far. */
export interface EnvoySetup {
  /** guide: how to get the api_id and api_hash; details: the account's name and api_id. */
  stage: "guide" | "details";
  /** The account's name in `envoy.yaml`. */
  name: string;
  apiId?: number;
  /** The account is in `envoy.yaml` already (its api_id and api_hash are there). */
  existing?: boolean;
  /** The accounts `envoy.yaml` names, read when the walkthrough opened. */
  accounts: EnvoyAccountView[];
}

/** The account name the walkthrough offers first. */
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
    "🧭 <b>Set it up</b> · step 1 of 3: your app's keys",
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
      : "The api_id goes in this chat. ⚠️ This bot has no Mini App pages (<code>apps.public-url</code>), so the api_hash, a phone number or a code can't be entered here: the setup is done here, the login on the host (<code>teleclaude envoy login</code>).",
  ].join("\n");
}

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
        stepSpan("envoy login ask", {
          "teleclaude.envoy.login.step": "ask",
          "teleclaude.envoy.login.ask": step.ask,
          "teleclaude.envoy.login.retry": step.retry === true,
        });
        await deps.qr.clear().catch(() => undefined);
        if (active.page !== undefined) {
          deps.pages?.end(active.page);
          delete active.page;
        }
        const pages = deps.pages;
        if (pages === undefined) {
          ended(
            "failed",
            `the ${step.ask === "api-hash" ? "api_hash" : step.ask} is entered on a Mini App page, and this bot has no apps.public-url for one. Log in on the host instead: teleclaude envoy login ${login.account}`,
          );
          await endActive("no-page", true);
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
        stepSpan("envoy login done", { "teleclaude.envoy.login.step": "done" });
        await endActive("done", false);
        delete c.state.login;
        c.state.done =
          step.userId === deps.ownerId
            ? `✅ The envoy is logged in to ${code(login.account)}.`
            : `⚠️ The envoy logged in to ${code(login.account)} as Telegram user ${step.userId}, not as you (the bot's owner): this bot won't use it. Log it out on the host (<code>teleclaude envoy logout ${esc(login.account)}</code>) and log in with your own account.`;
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

  /** Starts a login: the envoy is asked, and its steps come back through `watch`. */
  const startLogin = async (ctx: FormContext<EnvoyState>, method: LoginMethod): Promise<void> => {
    const account = ctx.state.account;
    if (account === undefined) {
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
    ask: "The <b>api_id</b> of your app (my.telegram.org, API development tools): the number, digits only. Not the api_hash: that goes on a page later, never in a chat.",
    placeholder: "1234567",
    secret: true,
    take: (text, ctx) => {
      const apiId = parseApiId(text);
      setupSpan("api-id", { "teleclaude.envoy.setup.valid": apiId !== undefined });
      if (apiId === undefined) {
        return /^[0-9a-f]{32}$/i.test(text.trim())
          ? "That looks like the <b>api_hash</b>: it is deleted from the chat. Treat it as seen: if anyone else could read this chat, make a new app at my.telegram.org. The api_id is the number; send that."
          : "That isn't an api_id: send the number my.telegram.org shows, digits only.";
      }
      const setup = ctx.state.setup;
      if (setup === undefined) {
        return undefined;
      }
      const clash = setup.accounts.find(
        (account) => account.name === setup.name && account.apiId !== apiId,
      );
      if (clash !== undefined) {
        // A name taken with another api_id: a new name is offered.
        setup.name = freeName(setup.accounts);
      }
      setup.apiId = apiId;
      delete setup.existing;
      setup.stage = "details";
      return undefined;
    },
  };

  /** The account's name in envoy.yaml, typed. */
  const nameField: TypedField<EnvoyState> = {
    ask: "The account's <b>name</b> in envoy.yaml: letters, digits, _ and -, at most 64 (such as <code>personal</code>).",
    placeholder: DEFAULT_ACCOUNT,
    take: (text, ctx) => {
      const name = text.trim();
      const valid = ACCOUNT_NAME.test(name);
      setupSpan("name", { "teleclaude.envoy.setup.valid": valid });
      if (!valid) {
        return "That isn't an account name: letters, digits, _ and -, starting with a letter or a digit, at most 64.";
      }
      const setup = ctx.state.setup;
      if (setup === undefined) {
        return undefined;
      }
      const held = setup.accounts.find((account) => account.name === name);
      if (held !== undefined && setup.apiId !== undefined && held.apiId !== setup.apiId) {
        return `envoy.yaml has an account ${code(name)} with another api_id already: choose another name, or use that account from the instructions' buttons.`;
      }
      setup.name = name;
      if (held !== undefined) {
        setup.apiId = held.apiId;
        setup.existing = true;
      } else {
        delete setup.existing;
      }
      return undefined;
    },
  };

  /** A new walkthrough, from the accounts envoy.yaml names now. */
  const newSetup = async (): Promise<EnvoySetup> => {
    const accounts = (await deps.setup?.accounts().catch(() => [])) ?? [];
    setupSpan("guide", { "teleclaude.envoy.setup.accounts": accounts.length > 0 });
    return {
      stage: "guide",
      name: accounts.some((account) => account.name === DEFAULT_ACCOUNT)
        ? freeName(accounts)
        : DEFAULT_ACCOUNT,
      accounts,
    };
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

  const pressed =
    (run: (ctx: FormContext<EnvoyState>) => void | Promise<void>) =>
    (ctx: FormContext<EnvoyState>): void | Promise<void> => {
      delete ctx.state.done;
      return run(ctx);
    };

  const views: Record<string, (ctx: FormContext<EnvoyState>) => FormView<EnvoyState>> = {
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
    backfill: (ctx) => {
      const chats = deps.backfill?.chats();
      const account = ctx.state.account ?? "";
      if (chats === undefined) {
        return {
          html: `${head("Backfill")}\n\nA backfill imports your private chats' history into secretary mode's record, and this bot keeps none: set <code>secretary:</code> in its config first (docs/secretary.md).`,
          rows: [],
          back: "⬅️ Back",
        };
      }
      return {
        html: `${head(`Backfill through ${esc(account)}?`)}\n\nThe envoy reads the whole history of the <b>${chats.length}</b> private chat(s) in secretary mode's record and imports it there, beside what chat automation recorded: one record per message, <code>secretary.exclude</code> applied, nothing marked read. It reads what an earlier backfill fetched from its cache, and goes on where a stopped one ended. Telegram may ask it to wait between pages (a flood wait); it waits and goes on. A message here shows how far it got.\n\nFor some chats or a shorter span: <code>/envoy backfill [3m] [@chat or id ...]</code>.`,
        rows: [
          [
            {
              text: "📥 Yes, backfill",
              run: pressed((c) => {
                const name = c.state.account;
                const error =
                  name === undefined
                    ? "this bot uses no account"
                    : deps.backfill?.start(name, chats, c.state.threadId);
                c.state.done =
                  error === undefined
                    ? "📥 The backfill started: a message shows how far it got."
                    : `The backfill didn't start: ${esc(error)}`;
                c.home();
              }),
            },
          ],
        ],
        back: "⬅️ Back",
      };
    },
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
          line: "🧭 <b>Set it up</b> · step 2 of 3: the account",
          noButton: true,
        },
        {
          button: "✏️ Account name",
          line: `<b>Account</b>: ${code(setup.name)} <i>(its name in envoy.yaml; yours to choose)</i>${setup.existing === true ? " · <i>in envoy.yaml already</i>" : ""}`,
          typed: nameField,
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
          line: `Next (step 3): this bot's config names the account, the envoy adds it to envoy.yaml with this bot, and the login starts${setup.existing === true ? "" : ": the api_hash on a page first"}, then a QR code to scan or your phone number.`,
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
    return [
      {
        button: "",
        line: `<b>Account</b>: ${code(state.account)}\n<b>State</b>: ${stateLine(deps.link(state.account), deps.now())}${running === undefined ? "" : `\n${running}`}`,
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
          ...setup.accounts.map((account) => [
            {
              text: `🔗 Use account ${account.name}`,
              run: pressed((c) => {
                const held = c.state.setup;
                if (held === undefined) {
                  return;
                }
                setupSpan("existing");
                held.name = account.name;
                held.apiId = account.apiId;
                held.existing = true;
                held.stage = "details";
              }),
            },
          ]),
        ];
      }
      return [
        [
          { text: "📷 Set up, log in by QR code", run: pressed((c) => finishSetup(c, "qr")) },
          { text: "📱 Set up, log in by phone", run: pressed((c) => finishSetup(c, "phone")) },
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
          backfill.running() === undefined
            ? { text: "📥 Backfill", run: pressed((c) => c.open({ id: "backfill" })) }
            : {
                text: "⏹ Stop the backfill",
                run: pressed((c) => {
                  c.state.done = backfill.stop()
                    ? "⏹ The backfill is stopped; what it imported stays."
                    : "No backfill is under way.";
                  c.home();
                }),
              },
        ]);
      }
      rows.push([{ text: "🚪 Log out", run: pressed((c) => c.open({ id: "logout" })) }]);
      return rows;
    }
    if (link.state?.state === "unavailable") {
      return [];
    }
    return [
      [
        { text: "📷 Log in with a QR code", run: pressed((c) => startLogin(c, "qr")) },
        { text: "📱 Log in by phone", run: pressed((c) => startLogin(c, "phone")) },
      ],
    ];
  };

  return {
    name: "envoy",
    loading: `${head("Telegram account")}\n\n<i>Looking…</i>`,
    cancelled: "👤 Closed: the account stays as it is.",
    title: (state) =>
      `${head("Telegram account")}\nThe account of yours the envoy logs in to for this bot (docs/envoy.md).${state.done === undefined ? "" : `\n\n${state.done}`}`,
    fields,
    extraRows,
    view: (ref: ViewRef, ctx) => {
      const draw = views[ref.id];
      return draw === undefined ? { html: "?", rows: [] } : draw(ctx);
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
