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
 */
import { randomUUID } from "node:crypto";
import type {
  AccountState,
  EnvoyLinkEvent,
  LoginAsk,
  LoginMethod,
  LoginStep,
} from "../shared/envoy.js";
import type { Span, Tracer } from "../shared/telemetry/traces.js";
import {
  escapeHtml as esc,
  type FormButton,
  type FormContext,
  type FormDefinition,
  type FormField,
  type FormView,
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

const ASK_BUTTON: Record<LoginAsk, string> = {
  "api-hash": "🔐 Enter the api_hash",
  phone: "📱 Enter the phone number",
  code: "🔐 Enter the code",
  password: "🔐 Enter the password",
};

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
    const account = state.account;
    const link = account === undefined ? undefined : deps.link(account);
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
        } else {
          state.account = account;
        }
        return { view: { id: "form" } };
      },
    },
    init: async (input) => {
      // A login left under way in an older dialogue is cancelled: nobody sees it any more.
      await endActive("replaced", true);
      const account = await deps.account();
      const threadId = input.threadId;
      return {
        state: {
          ...(account !== undefined && { account }),
          ...(threadId !== undefined && { threadId }),
        },
      };
    },
  };
}
