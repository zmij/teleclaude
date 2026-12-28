/**
 * Telegram Business's "Manage bot" button (docs/secretary.md#manage-bot). Above each of the
 * owner's private chats the bot is connected to, Telegram's chat-automation bar has a "Manage
 * bot" button; a tap opens the owner's private chat with the bot and sends `/start
 * bizChat<user_chat_id>` there (Bot API, "Telegram Business": "the bot will receive the
 * /start command with the parameter bizChat<user_chat_id>"). Seen live: the id is the other
 * person's user id, the business chat id secretary mode's record keys the chat by; a tap above
 * the owner's chat with the bot itself sends the bot's own id.
 *
 * The switchboard answers only the owner's tap, in their private chat with the bot: the chat's
 * card, a form with its secretary switches (route, reply, excluded: runtime settings, kept
 * until `/settings save`, exactly as `/secretary` and the tool's `set` keep them), its reply
 * window by the record, and a button that opens `/backfill` for it. A recorded chat's tap also
 * wakes the session holding the secretary role (`secretary-wake`), which does the model work;
 * the switchboard makes no model calls. Anyone else's `/start bizChat…` is an ordinary `/start`.
 */
import { formatDuration } from "../shared/config.js";
import type { SecretaryChatCard, SecretarySwitches } from "../shared/secretary.js";
import {
  escapeHtml as esc,
  type FormButton,
  type FormContext,
  type FormDefinition,
  type FormField,
} from "./form-engine.js";

/** What a `/start` text says of "Manage bot". */
export type ManageBotStart =
  /** Not a "Manage bot" start at all (no payload, or another one). */
  | { kind: "none" }
  /** A `bizChat` payload without a usable id. */
  | { kind: "malformed" }
  | { kind: "chat"; chatId: number };

/** The deep-link payload Telegram puts after `/start` for "Manage bot". */
const PAYLOAD = "bizChat";

/**
 * Reads a `/start` text (`/start bizChat123`, `/start@bot bizChat123` naming this bot) for a
 * "Manage bot" payload. A payload that starts with `bizChat` but has no positive safe-integer id
 * after it is malformed; `/start` for another bot, or with another payload, is none.
 */
export function parseManageBotStart(
  text: string | undefined,
  botUsername: string | undefined,
): ManageBotStart {
  const start = /^\/start(?:@([A-Za-z0-9_]+))?(?:\s+(\S+))?\s*$/.exec(text ?? "");
  if (start === null) {
    return { kind: "none" };
  }
  const [, addressed, payload] = start;
  if (addressed !== undefined && addressed.toLowerCase() !== (botUsername ?? "").toLowerCase()) {
    return { kind: "none" };
  }
  if (payload === undefined || !payload.startsWith(PAYLOAD)) {
    return { kind: "none" };
  }
  const digits = payload.slice(PAYLOAD.length);
  if (!/^[1-9][0-9]{0,15}$/.test(digits)) {
    return { kind: "malformed" };
  }
  const chatId = Number(digits);
  return Number.isSafeInteger(chatId) ? { kind: "chat", chatId } : { kind: "malformed" };
}

/** A chat's switches as the card shows them. */
export interface ManageBotSwitches extends SecretarySwitches {
  byDefault: boolean;
  excluded: boolean;
  /** The owner changed one at runtime (kept until `/settings save`). */
  runtime: boolean;
}

/** What the card needs from the switchboard, beside the engine's port. */
export interface ManageBotDeps {
  /** The chat as the record knows it; undefined: not in the record. */
  card(chatId: number): SecretaryChatCard | undefined;
  switches(chat: { id: number; username?: string }): ManageBotSwitches;
  /** Changes route or reply as `/secretary` does; an error's text when it can't. */
  setSwitch(chatId: number, change: { route?: boolean; reply?: boolean }): string | undefined;
  /** Excludes the chat or lets it in again; an error's text when it can't. */
  setExcluded(chat: { id: number; username?: string }, excluded: boolean): string | undefined;
  /** Why a backfill can't be opened (no envoy login, say); undefined: it can. */
  backfillLocked(): Promise<string | undefined>;
  /** Opens `/backfill` with this chat chosen. */
  backfill(
    person: { chatId: number; name?: string; username?: string },
    threadId: number | undefined,
  ): void;
  /**
   * Asks the secretary role for a reply draft of a recorded chat (Compose reply,
   * docs/secretary.md#compose-reply): `sent`, `no-holder` (nothing asked, nothing kept), or
   * why it can't be asked. None: the card has no Compose reply.
   */
  compose?(chatId: number): "sent" | "no-holder" | { refused: string };
  now(): number;
}

/** What the card opens with. */
export interface ManageBotInput {
  chatId: number;
  threadId?: number;
  /**
   * What became of the tap's wake of the secretary role: sent to a holder, or no holder (nothing
   * kept); absent: nothing was sent (a chat the record doesn't know).
   */
  woke?: "sent" | "no-holder";
}

export interface ManageBotState {
  chatId: number;
  threadId?: number;
  card?: SecretaryChatCard;
  woke?: "sent" | "no-holder";
  /** Why the backfill button is locked; undefined: it opens. */
  backfillLocked?: string;
  done?: string;
}

const head = (title: string): string => `🗂 <b>${title}</b>`;

/** The chat's name as the card's title says it. */
function chatTitle(state: ManageBotState): string {
  const card = state.card;
  if (card === undefined) {
    return `Chat ${state.chatId}`;
  }
  const name = card.name ?? (card.username === undefined ? undefined : `@${card.username}`);
  return name === undefined ? `Chat ${state.chatId}` : esc(name);
}

/** The reply window's line, by the record. */
export function replyWindowLine(card: SecretaryChatCard | undefined, now: number): string {
  if (card?.lastIncoming === undefined) {
    return "<b>Reply window</b>: closed by the record: they haven't written in it.";
  }
  const ago = Math.max(0, now - card.lastIncoming);
  const when = `${new Date(card.lastIncoming).toISOString().slice(0, 16).replace("T", " ")} UTC`;
  return card.replyWindowOpen
    ? `<b>Reply window</b>: open by the record: they last wrote ${when} (${formatDuration(ago)} ago), within Telegram's 24 hours.`
    : `<b>Reply window</b>: closed by the record: they last wrote ${when}, more than 24 hours ago.`;
}

const onOff = (on: boolean): string => (on ? "on" : "off");

/** The card: a form on the switchboard's engine, its fields the chat's switches. */
export function manageBotForm(deps: ManageBotDeps): FormDefinition<ManageBotState, ManageBotInput> {
  const chatOf = (state: ManageBotState): { id: number; username?: string } => ({
    id: state.chatId,
    ...(state.card?.username !== undefined && { username: state.card.username }),
  });
  const toggle =
    (run: (state: ManageBotState, now: ManageBotSwitches) => string | undefined) =>
    (ctx: FormContext<ManageBotState>): void => {
      delete ctx.state.done;
      const error = run(ctx.state, deps.switches(chatOf(ctx.state)));
      if (error !== undefined) {
        ctx.note(`Not changed: ${esc(error)}`);
      }
      ctx.home();
    };

  const fields = (state: ManageBotState): FormField<ManageBotState>[] => {
    const now = deps.switches(chatOf(state));
    const fromDefault = now.byDefault ? " (the default)" : "";
    const excludedNote = now.excluded ? " (excluded: nothing of it is recorded)" : "";
    return [
      {
        button: `${now.route ? "✅" : "⬜"} Route`,
        line: `<b>Route</b>: ${onOff(now.route)}${fromDefault}${excludedNote}: its messages ${now.route ? "go" : "don't go"} to the secretary as they come.`,
        open: toggle((s, current) => deps.setSwitch(s.chatId, { route: !current.route })),
      },
      {
        button: `${now.reply ? "✅" : "⬜"} Reply`,
        line: `<b>Reply</b>: ${onOff(now.reply)}${fromDefault}: the secretary ${now.reply ? "may" : "may not"} answer there as you.`,
        open: toggle((s, current) => deps.setSwitch(s.chatId, { reply: !current.reply })),
      },
      {
        button: `${now.excluded ? "✅" : "⬜"} Excluded`,
        line: `<b>Excluded</b>: ${now.excluded ? "yes: never recorded, observed or routed from now on" : "no"}.`,
        open: toggle((s, current) => deps.setExcluded(chatOf(s), !current.excluded)),
      },
    ];
  };

  // The backfill's button has no line of its own: a row under the switches.
  const backfillRow = (state: ManageBotState): FormButton<ManageBotState>[] => [
    {
      text: "📥 Backfill this chat",
      run: (ctx) => {
        const card = ctx.state.card;
        deps.backfill(
          {
            chatId: ctx.state.chatId,
            ...(card?.name !== undefined && { name: card.name }),
            ...(card?.username !== undefined && { username: card.username }),
          },
          ctx.state.threadId,
        );
        ctx.finish(
          `${head(chatTitle(ctx.state))}\n\n📥 The backfill form opened below, with this chat chosen.`,
        );
      },
      ...(state.backfillLocked !== undefined && { locked: state.backfillLocked }),
    },
  ];

  // Compose reply: a recorded chat's draft, asked of the secretary role; it comes as its own message.
  const composeRow = (state: ManageBotState): FormButton<ManageBotState>[] => {
    const compose = deps.compose;
    if (compose === undefined || state.card === undefined) {
      return [];
    }
    const excluded = deps.switches(chatOf(state)).excluded;
    return [
      {
        text: "✍️ Compose reply",
        run: (ctx) => {
          delete ctx.state.done;
          const asked = compose(ctx.state.chatId);
          ctx.state.done =
            asked === "sent"
              ? "✍️ Asked the secretary for a reply draft: it comes here, with Send and Edit."
              : asked === "no-holder"
                ? "No session holds the secretary role now: no draft was asked for."
                : `No draft was asked for: ${esc(asked.refused)}`;
          ctx.home();
        },
        ...(excluded && { locked: "The chat is excluded: the record holds nothing new of it." }),
      },
    ];
  };

  return {
    name: "manage_bot",
    loading: `${head("Manage bot")}\n\n<i>Opening…</i>`,
    cancelled: "🗂 Closed.",
    dismiss: "✖️ Close",
    title: (state) => {
      const card = state.card;
      const lines = [head(chatTitle(state))];
      const known = [
        card?.username === undefined || card.name === undefined ? "" : `@${esc(card.username)}`,
        `id <code>${state.chatId}</code>`,
        card?.bot === true ? "a bot" : "",
        card?.backfillOnly === true ? "known only from a backfill" : "",
      ].filter((part) => part !== "");
      lines.push(known.join(" · "));
      if (card === undefined) {
        lines.push(
          "",
          "This chat isn't in the record yet: it appears once someone writes in it while the bot is connected, or after a backfill. Its switches below are set by its id.",
        );
      } else {
        lines.push(replyWindowLine(card, deps.now()));
      }
      if (state.woke === "sent") {
        lines.push("👀 Sent to the secretary to catch up on.");
      } else if (state.woke === "no-holder") {
        lines.push(
          "No session holds the secretary role now: nothing was sent, and nothing is kept.",
        );
      }
      lines.push(
        "",
        "<i>Changes are kept until /settings save, which writes them into the config; they win over it meanwhile.</i>",
      );
      if (state.done !== undefined) {
        lines.push("", state.done);
      }
      return lines.join("\n");
    },
    fields,
    extraRows: (state) => [composeRow(state), backfillRow(state)].filter((row) => row.length > 0),
    view: () => ({ html: "?", rows: [] }),
    action: {
      button: "✔️ Done",
      run: async (state) => {
        const now = deps.switches(chatOf(state));
        return {
          done: [
            head(chatTitle(state)),
            "",
            `Route ${onOff(now.route)}, reply ${onOff(now.reply)}${now.excluded ? ", excluded" : ""}${now.runtime ? " (changed here, kept until /settings save)" : ""}.`,
          ].join("\n"),
        };
      },
    },
    init: async (input) => {
      const card = deps.card(input.chatId);
      const locked = await deps.backfillLocked();
      return {
        state: {
          chatId: input.chatId,
          ...(input.threadId !== undefined && { threadId: input.threadId }),
          ...(card !== undefined && { card }),
          ...(input.woke !== undefined && { woke: input.woke }),
          ...(locked !== undefined && { backfillLocked: locked }),
        },
      };
    },
  };
}
