/**
 * `/telegram_login`, the owner's, in their private chat (docs/apps.md#log-in-with-telegram):
 * setting up "Log In with Telegram" for the apps' pages without editing the config by hand.
 *
 * - It shows the callback URL to register in BotFather's Login Widget (as a Redirect URI, once
 *   the bot is switched to OpenID Connect there), with a button that copies it, and what to do
 *   on that screen.
 * - It takes the client secret through a one-time private page: a secret link of the bot's
 *   own (drops.ts), whose secret goes to a handler here, never to a session, the chat or the
 *   model. The handler checks it, moves it to `telegram-login-client-secret` in the bot's
 *   secrets folder (0600, in a 0700 folder), points `apps.telegram-login.client-secret-file`
 *   at it (in the bot's settings file when `apps` is there, else its section of config.yaml;
 *   comments kept: settings-edit.ts) and reloads the config, which applies it live.
 * - It says whether the login is set up and running: the file is there, a plain file, not
 *   readable by others, not empty. It replaces the secret or turns the login off.
 *
 * A test-server bot is refused: Telegram's OpenID Connect provider (oauth.telegram.org) knows
 * only the production server's bots. A bot without `apps.public-url` is told how to set it.
 */
import { randomBytes } from "node:crypto";
import { chmod, readFile, realpath, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { AppsConfig } from "../shared/apps.js";
import { sameValue } from "./config-reload.js";
import {
  escapeHtml as esc,
  type FormButton,
  type FormContext,
  type FormDefinition,
  type ViewRef,
} from "./form-engine.js";
import type { BotSettingEdit } from "./settings-edit.js";
import { telegramLoginCallback } from "./telegram-login.js";

/** The file the dialogue keeps the client secret in, in the bot's secrets folder. */
export const CLIENT_SECRET_FILE = "telegram-login-client-secret";

/** The config key the dialogue writes. */
export const CLIENT_SECRET_KEY = ["apps", "telegram-login", "client-secret-file"] as const;

/**
 * What a client secret may be: one word of printable ASCII. Telegram doesn't document its
 * shape, so this only keeps out a paste that can't be one (empty, several lines, spaces).
 */
export const CLIENT_SECRET = /^[\x21-\x7e]{8,512}$/;

/** Why the dialogue refuses a test-server bot. */
export const TEST_SERVER_REFUSAL =
  "🔐 <b>Log In with Telegram</b>\nNot available for this bot: it is on Telegram's test server, and Telegram's login (oauth.telegram.org) knows only the bots of the production server. Set it up on a production bot.";

/** Why the dialogue can't start without a public URL, and how to set one. */
export const NO_PUBLIC_URL =
  "🔐 <b>Log In with Telegram</b>\nThis bot's apps have no public address yet, and the login needs one: Telegram sends people back to <code>&lt;public-url&gt;/_tc/auth/telegram/callback</code>.\n\nSet <code>apps.public-url</code> (an HTTPS address a tunnel serves the bot's listener as, with <code>webhooks:</code> for the listener) in the bot's config, restart the switchboard, then send /telegram_login again. See docs/apps.md, Setting it up.";

/** The state of the secret's file. */
export type SecretFileState =
  | { state: "ok" }
  | { state: "missing" }
  | { state: "problem"; problem: string };

/**
 * Checks the client secret's file: there, a plain file (a link to one counts), readable by its
 * owner alone (no group or other bits), readable by the switchboard, and not empty. The
 * contents are read to check that, then zeroed; never returned.
 */
export async function checkSecretFile(file: string): Promise<SecretFileState> {
  let info: Awaited<ReturnType<typeof stat>>;
  try {
    info = await stat(file);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === "ENOENT"
      ? { state: "missing" }
      : { state: "problem", problem: `it can't be looked at (${code ?? "failed"})` };
  }
  if (!info.isFile()) {
    return { state: "problem", problem: "it isn't a plain file" };
  }
  const mode = Number(info.mode) & 0o777;
  if ((mode & 0o077) !== 0) {
    return {
      state: "problem",
      problem: `others may read it (mode ${mode.toString(8).padStart(4, "0")}): chmod 600 it`,
    };
  }
  let bytes: Buffer;
  try {
    bytes = await readFile(file);
  } catch (error) {
    return {
      state: "problem",
      problem: `the switchboard can't read it (${(error as NodeJS.ErrnoException).code ?? "failed"})`,
    };
  }
  const empty = bytes.toString("utf8").trim() === "";
  bytes.fill(0);
  return empty ? { state: "problem", problem: "it is empty" } : { state: "ok" };
}

/**
 * Takes a client secret that came through the secret link (`received`, a file in the bot's
 * secrets folder): checks it, and moves it over `telegram-login-client-secret` in the same
 * folder (0600). A secret that can't be one is deleted; the reason never repeats it.
 */
export async function takeClientSecret(
  received: string,
): Promise<{ ok: true; file: string } | { ok: false; reason: string }> {
  let bytes: Buffer | undefined;
  try {
    bytes = await readFile(received);
    const text = bytes.toString("utf8").trim();
    if (!CLIENT_SECRET.test(text)) {
      await rm(received, { force: true });
      return {
        ok: false,
        reason:
          "that isn't a client secret: it takes one word, 8 to 512 characters, with no spaces or line breaks",
      };
    }
    const file = path.join(path.dirname(received), CLIENT_SECRET_FILE);
    await chmod(received, 0o600);
    await rename(received, file);
    return { ok: true, file };
  } catch (error) {
    await rm(received, { force: true }).catch(() => undefined);
    return {
      ok: false,
      reason: `it couldn't be stored (${(error as NodeJS.ErrnoException).code ?? (error as Error).message})`,
    };
  } finally {
    bytes?.fill(0);
  }
}

/** What the switchboard needs to answer `/telegram_login`. */
export interface TelegramLoginFormDeps {
  /** The bot is on Telegram's test server: refused. */
  testServer: boolean;
  /**
   * `apps.public-url` and the secret's file as the bot's files say now (an edit counts at
   * once); the running config's when they don't load.
   */
  config: () => Promise<{ publicUrl?: string; clientSecretFile?: string }>;
  /** Whether the apps' pages offer the login now (the running switchboard). */
  live: () => boolean;
  /** The bot's secrets folder (where the secret link writes). */
  secretsDir: string;
  /**
   * Mints a one-time secret link for the owner; its secret's file goes to `received`. Its URL
   * goes into the dialogue's button only. None: the bot has no one-shot links.
   */
  secretLink?: (
    received: (file: string) => Promise<void>,
  ) => Promise<{ url: string; expiresAt: number }>;
  /** Writes the bot's settings (settings-edit.ts). None: the bot has no section of its own. */
  editSettings?: (edits: BotSettingEdit[]) => Promise<unknown>;
  /** Reads the config again and applies what can change live. */
  reload: () => Promise<{ applied: string[]; restart: string[] }>;
  /** Tells the owner how a secret went when the dialogue is gone (HTML). */
  tell: (html: string) => Promise<void>;
  log: (line: string) => void;
  now: () => number;
}

/** The setup as the dialogue shows it. */
export interface TelegramLoginStatus {
  publicUrl: string;
  /** `client-secret-file` in the bot's files. */
  configured?: string;
  file?: SecretFileState;
  /** The apps' pages offer it now. */
  live: boolean;
  /** The file the dialogue writes (the secrets folder's real path). */
  own: string;
}

export interface TelegramLoginState {
  status: TelegramLoginStatus;
  /** The secret link on show. */
  link?: { url: string; expiresAt: number };
  /** What the last step came to, shown under the title (HTML). */
  done?: string;
  /** The dialogue ended (its message is no longer live). */
  closed?: boolean;
}

/** `/telegram_login` takes nothing more. */
export type TelegramLoginInput = Record<string, never>;

const TITLE = "🔐 <b>Log In with Telegram</b>";

/** Whether a message is the owner's bare `/telegram_login` in their private chat with the bot. */
export function isTelegramLoginCommand(
  message: { chatId: number; chatType: string; fromId: number | undefined; text?: string },
  ownerId: number,
  botUsername: string | undefined,
): boolean {
  if (message.chatType !== "private" || message.chatId !== ownerId || message.fromId !== ownerId) {
    return false;
  }
  const command = /^\/telegram_login(?:@([A-Za-z0-9_]+))?\s*$/.exec(message.text ?? "");
  return (
    command !== null &&
    (command[1] === undefined || command[1].toLowerCase() === (botUsername ?? "").toLowerCase())
  );
}

function hhmm(ms: number): string {
  return `${new Date(ms).toISOString().slice(11, 16)} UTC`;
}

export function telegramLoginForm(
  deps: TelegramLoginFormDeps,
): FormDefinition<TelegramLoginState, TelegramLoginInput> {
  const own = async (): Promise<string> =>
    path.join(await realpath(deps.secretsDir).catch(() => deps.secretsDir), CLIENT_SECRET_FILE);

  const load = async (): Promise<TelegramLoginStatus | undefined> => {
    const config = await deps.config();
    if (config.publicUrl === undefined) {
      return undefined;
    }
    const configured = config.clientSecretFile;
    return {
      publicUrl: config.publicUrl,
      ...(configured !== undefined && {
        configured,
        file: await checkSecretFile(configured),
      }),
      live: deps.live(),
      own: await own(),
    };
  };

  const refresh = async (state: TelegramLoginState): Promise<void> => {
    const status = await load();
    if (status !== undefined) {
      state.status = status;
    }
  };

  /** Points the config at the file (when it doesn't already) and reloads; what came of it. */
  const apply = async (file: string): Promise<string> => {
    const edit = deps.editSettings;
    const configured = (await deps.config()).clientSecretFile;
    if (configured !== file) {
      if (edit === undefined) {
        return `The secret is stored in <code>${esc(file)}</code>, but this bot has no config section of its own to write: set <code>apps.telegram-login.client-secret-file</code> to that path by hand.`;
      }
      try {
        await edit([{ path: [...CLIENT_SECRET_KEY], value: file }]);
      } catch (error) {
        return `The secret is stored in <code>${esc(file)}</code>, but the config wasn't written: ${esc((error as Error).message)}`;
      }
    }
    return await reloaded("on");
  };

  /** Reloads the config: whether the login is (or isn't) running now, else that a restart is due. */
  const reloaded = async (want: "on" | "off"): Promise<string> => {
    try {
      await deps.reload();
    } catch (error) {
      return `Saved, but the config wasn't reloaded: ${esc((error as Error).message)}. It takes effect after a restart of the switchboard.`;
    }
    if (deps.live() === (want === "on")) {
      return want === "on"
        ? "✅ Saved: the apps' pages offer Log In with Telegram now."
        : "✅ Turned off: the apps' pages no longer offer Log In with Telegram.";
    }
    return "Saved: it takes effect after a restart of the switchboard (🔄 below).";
  };

  /** The secret came (a file in the secrets folder): stored and applied; the owner hears how. */
  const received =
    (state: TelegramLoginState, ctx: FormContext<TelegramLoginState>) =>
    async (file: string): Promise<void> => {
      const taken = await takeClientSecret(file);
      const done = taken.ok
        ? await apply(taken.file)
        : `❌ The client secret wasn't taken: ${esc(taken.reason)}. Nothing changed; enter it again.`;
      deps.log(`the Telegram login's client secret came: ${taken.ok ? "stored" : "refused"}`);
      if (state.closed === true) {
        await deps.tell(`${TITLE}\n${done}`).catch((error: unknown) => {
          deps.log(`telling the owner how the client secret went: ${(error as Error).message}`);
        });
        return;
      }
      ctx.later(async (later) => {
        delete later.state.link;
        later.state.done = done;
        await refresh(later.state);
        later.home();
      });
    };

  const statusLines = (status: TelegramLoginStatus): string[] => {
    const callback = telegramLoginCallback(status.publicUrl);
    const lines = [`Callback URL: <code>${esc(callback)}</code>`];
    if (status.configured === undefined) {
      lines.push("Client secret: <i>not set</i>");
    } else {
      const file = status.file ?? { state: "missing" };
      lines.push(
        `Client secret: <code>${esc(status.configured)}</code> ${
          file.state === "ok"
            ? "✅"
            : file.state === "missing"
              ? "❌ the file isn't there"
              : `⚠️ ${esc(file.problem)}`
        }`,
      );
    }
    lines.push(
      status.live
        ? "State: 🟢 on (the apps' pages offer it)"
        : status.configured === undefined
          ? "State: ⚪ off"
          : "State: 🟡 set, not running yet (a restart of the switchboard is due)",
    );
    return lines;
  };

  const steps = (status: TelegramLoginStatus): string =>
    [
      "<b>In @BotFather</b>: open the bot, then <b>Login Widget</b>, and press <b>Switch to OpenID Connect Login</b> (it replaces the bot's legacy Login Widget, which teleclaude doesn't use). Under <b>Redirect URIs</b>, <b>Add a Redirect URI</b>: the callback URL above, exactly (📋 copies it). Leave Trusted Origins, Native Login and the signing algorithm (RS256) as they are. Then copy the <b>Client Secret</b> it shows.",
      `Then 🔑 below gives you a one-time private page for it: the secret goes to the bot's machine only (${esc(
        new URL(status.publicUrl).host,
      )}), never through Telegram.`,
    ].join("\n");

  const mint = async (ctx: FormContext<TelegramLoginState>): Promise<void> => {
    const link = deps.secretLink;
    if (link === undefined) {
      ctx.note("This bot has no one-time links (they need apps.public-url).");
      return;
    }
    try {
      ctx.state.link = await link(received(ctx.state, ctx));
    } catch (error) {
      ctx.note(`No link: ${(error as Error).message}`);
      return;
    }
    delete ctx.state.done;
    ctx.open({ id: "link" });
  };

  const turnOff = async (ctx: FormContext<TelegramLoginState>): Promise<void> => {
    const edit = deps.editSettings;
    const status = ctx.state.status;
    if (edit === undefined) {
      ctx.note(
        "This bot has no config section of its own to write: remove apps.telegram-login by hand.",
      );
      return;
    }
    try {
      await edit([{ path: ["apps", "telegram-login"] }]);
    } catch (error) {
      ctx.note(`The config wasn't written: ${(error as Error).message}`);
      ctx.home();
      return;
    }
    let done = await reloaded("off");
    if (status.configured === status.own) {
      try {
        await rm(status.own, { force: true });
        done += " The stored client secret was deleted.";
      } catch (error) {
        done += ` The stored client secret couldn't be deleted (${esc((error as NodeJS.ErrnoException).code ?? "failed")}).`;
      }
    }
    ctx.state.done = done;
    await refresh(ctx.state);
    ctx.home();
  };

  return {
    name: "telegram_login",
    cancelled: "🔐 Log In with Telegram: closed, nothing changed.",
    dismiss: "✖️ Close",
    loading: "🔐 Looking at Log In with Telegram…",
    title: (state) =>
      `${TITLE}\nPeople sign in to the apps' pages in a browser with their Telegram account.${
        state.done === undefined ? "" : `\n\n${state.done}`
      }`,
    fields: (state) => [
      ...statusLines(state.status).map((line) => ({ button: "", line, noButton: true as const })),
      ...(state.status.live || state.status.file?.state === "ok"
        ? []
        : [{ button: "", line: `\n${steps(state.status)}`, noButton: true as const }]),
    ],
    extraRows: (state) => {
      const status = state.status;
      const rows: FormButton<TelegramLoginState>[][] = [
        [{ text: "📋 Copy the callback URL", copy: telegramLoginCallback(status.publicUrl) }],
      ];
      const enter: FormButton<TelegramLoginState> = {
        text:
          status.configured === undefined ? "🔑 Enter the client secret" : "🔑 Replace the secret",
        ...(deps.secretLink === undefined
          ? { locked: "This bot has no one-time links (they need apps.public-url)." }
          : deps.editSettings === undefined && status.configured !== status.own
            ? {
                locked:
                  "This bot has no config section of its own to write (a bot from managed-bots.yaml): set apps.telegram-login by hand.",
              }
            : { run: mint }),
      };
      rows.push(
        status.configured === undefined
          ? [enter]
          : [enter, { text: "⏻ Turn it off", run: (ctx) => ctx.open({ id: "off" }) }],
      );
      if (status.configured !== undefined && !status.live && status.file?.state === "ok") {
        rows.push([
          {
            text: "🔄 Restart the switchboard",
            run: (ctx) =>
              ctx.restart(
                "Log In with Telegram was set up",
                `${TITLE}\nRestarting the switchboard so the apps' pages offer it.`,
              ),
          },
        ]);
      }
      return rows;
    },
    view: (ref: ViewRef, ctx) => {
      const state = ctx.state;
      if (ref.id === "link" && state.link !== undefined) {
        return {
          html: `${TITLE}\n${steps(state.status)}\n\nThe page works once, until ${hhmm(state.link.expiresAt)}. This message changes once the secret is stored.`,
          rows: [[{ text: "🔐 Enter it privately", url: state.link.url }]],
        };
      }
      if (ref.id === "off") {
        const ours = state.status.configured === state.status.own;
        return {
          html: `${TITLE}\nTurn Log In with Telegram off? <code>apps.telegram-login</code> goes from the config${
            ours ? " and the stored client secret is deleted" : ""
          }; the apps' pages stop offering it. People signed in keep their sessions until they end.`,
          rows: [[{ text: "⏻ Turn it off", run: turnOff }]],
        };
      }
      return { html: TITLE, rows: [] };
    },
    action: {
      button: "↻ Refresh",
      run: async (state) => {
        delete state.done;
        await refresh(state);
        return { view: { id: "form" } };
      },
    },
    init: async () => {
      if (deps.testServer) {
        return { refuse: TEST_SERVER_REFUSAL };
      }
      const status = await load();
      if (status === undefined) {
        return { refuse: NO_PUBLIC_URL };
      }
      return { state: { status } };
    },
    closed: (state) => {
      state.closed = true;
    },
  };
}

/** A name for the secret link's own file: read and moved as soon as it comes. */
export function receivedName(): string {
  return `telegram-login-${randomBytes(6).toString("hex")}`;
}

/**
 * Whether a config reload changes the apps' config in `telegram-login` alone (on, replaced or
 * off), which the switchboard applies live; any other change of `apps:` takes a restart.
 */
export function onlyTelegramLoginChanged(
  current: AppsConfig | undefined,
  next: AppsConfig | undefined,
): boolean {
  if (current === undefined || next === undefined) {
    return false;
  }
  const { telegramLogin: _before, ...before } = current;
  const { telegramLogin: _after, ...after } = next;
  return sameValue(before, after);
}
