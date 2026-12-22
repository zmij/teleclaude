import { describe, expect, it } from "vitest";
import type { EnvoyLinkEvent, LoginStep } from "../shared/envoy.js";
import { type SpanRecord, Tracer } from "../shared/telemetry/traces.js";
import {
  type EnvoyInput,
  type EnvoyLinkView,
  type EnvoyLoginWatch,
  type EnvoyState,
  envoyForm,
  stateLine,
} from "./envoy-form.js";
import { FormEngine, type FormMessage, type FormPort } from "./form-engine.js";

const OWNER = 7;
const NOW = 1_800_000_000_000;

/** A fake backfill: it records what it was asked, and runs until stopped. */
function backfillOf(fake: { chats: number[] | undefined; started: string[] }) {
  let running: string | undefined;
  return {
    chats: () => fake.chats,
    running: () => running,
    start: (account: string, chats: number[], threadId: number | undefined) => {
      fake.started.push(`${account} ${chats.join(",")} in ${threadId ?? "-"}`);
      running = `📥 Backfill of ${chats.length} chat(s)`;
      return undefined;
    },
    stop: () => {
      const was = running !== undefined;
      running = undefined;
      return was;
    },
  };
}

function setup(
  options: {
    link?: EnvoyLinkView;
    pages?: boolean;
    account?: string | undefined;
    backfill?: { chats: number[] | undefined; started: string[] };
  } = {},
) {
  let link: EnvoyLinkView | undefined = options.link ?? {
    linked: true,
    state: { state: "logged-out" },
  };
  const sent: EnvoyLinkEvent[] = [];
  const calls: string[] = [];
  const watches = new Map<string, EnvoyLoginWatch & { account: string }>();
  const spans: SpanRecord[] = [];
  const tracer = new Tracer({ enabled: true, sink: (span) => spans.push(span) });
  const messages = new Map<number, FormMessage>();
  let next = 100;
  let pages = 0;
  const port: FormPort = {
    ownerId: OWNER,
    send: async (_chat, _thread, message) => {
      const id = next++;
      messages.set(id, message);
      return id;
    },
    edit: async (_chat, id, message) => {
      messages.set(id, message);
    },
    prompt: async () => next++,
    delete: async (_chat, id) => {
      messages.delete(id);
    },
    dialog: () => 1,
    endDialog: () => {},
    removeButtons: async () => {},
    log: () => {},
  };
  const engine = new FormEngine<EnvoyState, EnvoyInput>(
    envoyForm({
      account: async () => ("account" in options ? options.account : "personal"),
      link: () => link,
      send: (_account, event) => {
        if (link?.linked !== true) {
          return false;
        }
        sent.push(event);
        return true;
      },
      ...(options.pages !== false && {
        pages: {
          mint: (spec) => {
            pages += 1;
            calls.push(`mint ${spec.ask}${spec.retry === true ? " again" : ""}`);
            return { url: `https://bot.example/_tc/drop/t${pages}`, hash: `h${pages}` };
          },
          end: (hash) => calls.push(`end ${hash}`),
        },
      }),
      qr: {
        show: async (url, threadId) => {
          calls.push(`qr ${url} in ${threadId ?? "-"}`);
        },
        clear: async () => {
          calls.push("qr clear");
        },
      },
      watch: (login, account, watch) => {
        watches.set(login, { ...watch, account });
        return () => watches.delete(login);
      },
      ownerId: OWNER,
      tracer,
      now: () => NOW,
      loginId: () => "L1",
      ...(options.backfill !== undefined && {
        backfill: backfillOf(options.backfill),
      }),
    }),
    port,
  );
  const form = (): FormMessage => messages.get(Math.max(...messages.keys())) as FormMessage;
  const text = (): string => form().html;
  const buttons = (): string[] => (form().rows ?? []).flat().map((button) => button.text);
  const button = (label: string) => {
    const found = (form().rows ?? []).flat().find((candidate) => candidate.text === label);
    if (found === undefined) {
      throw new Error(`no button ${label}: ${buttons().join(" | ")}`);
    }
    return found;
  };
  const press = async (label: string): Promise<void> => {
    engine.press(button(label).data, OWNER);
    await engine.idle();
  };
  const settle = async (): Promise<void> => {
    for (let round = 0; round < 5; round++) {
      await new Promise((resolve) => setImmediate(resolve));
      await engine.idle();
    }
  };
  /** The envoy tells a step of the login under way. */
  const step = async (told: LoginStep): Promise<void> => {
    watches.get("L1")?.step(told);
    await settle();
  };
  return {
    open: async (threadId?: number) => {
      await engine.open({
        chatId: OWNER,
        threadId,
        input: threadId === undefined ? {} : { threadId },
      });
      await engine.idle();
    },
    press,
    button,
    text,
    buttons,
    sent,
    calls,
    watches,
    spans,
    step,
    settle,
    setLink: (value: EnvoyLinkView | undefined) => {
      link = value;
    },
  };
}

describe("the account's state", () => {
  it("says each state, and when its link is down", () => {
    expect(stateLine({ linked: true, state: { state: "logged-in" } }, NOW)).toBe("🟢 logged in");
    expect(
      stateLine({ linked: true, state: { state: "flood-wait", until: NOW + 30_500 } }, NOW),
    ).toContain("31 s more");
    expect(stateLine({ linked: false, state: { state: "revoked" } }, NOW)).toContain(
      "its link is down now",
    );
    expect(stateLine(undefined, NOW)).toContain("teleclaude envoy status");
  });
});

describe("/envoy's backfill", () => {
  it("offers a backfill of the record's chats on the owner's word, and a stop while it runs", async () => {
    const started: string[] = [];
    const dialogue = setup({
      link: { linked: true, state: { state: "logged-in" }, userId: OWNER },
      backfill: { chats: [11, 12], started },
    });
    await dialogue.open(5);
    await dialogue.press("📥 Backfill");
    expect(dialogue.text()).toContain("<b>2</b> private chat(s)");
    expect(started).toEqual([]);
    await dialogue.press("📥 Yes, backfill");
    expect(started).toEqual(["personal 11,12 in 5"]);
    expect(dialogue.text()).toContain("The backfill started");
    expect(dialogue.text()).toContain("📥 Backfill of 2 chat(s)");
    await dialogue.press("⏹ Stop the backfill");
    expect(dialogue.text()).toContain("The backfill is stopped");
    expect(dialogue.buttons()).toContain("📥 Backfill");
  });

  it("says a bot without a secretary record has nothing to backfill into", async () => {
    const started: string[] = [];
    const dialogue = setup({
      link: { linked: true, state: { state: "logged-in" }, userId: OWNER },
      backfill: { chats: undefined, started },
    });
    await dialogue.open();
    await dialogue.press("📥 Backfill");
    expect(dialogue.text()).toContain("set <code>secretary:</code>");
    expect(dialogue.buttons()).not.toContain("📥 Yes, backfill");
  });
});

describe("/envoy", () => {
  it("says when the bot uses no account, with nothing to press but Refresh", async () => {
    const dialogue = setup({ account: undefined });
    await dialogue.open();
    expect(dialogue.text()).toContain("This bot uses no Telegram account");
    expect(dialogue.buttons()).not.toContain("📷 Log in with a QR code");
  });

  it("logs in by QR code: shows the code where the dialogue is, then the password's page, then done", async () => {
    const dialogue = setup();
    await dialogue.open(5);
    expect(dialogue.text()).toContain("<code>personal</code>");
    expect(dialogue.text()).toContain("⚪ logged out");
    await dialogue.press("📷 Log in with a QR code");
    expect(dialogue.sent).toEqual([
      { type: "envoy-login", account: "personal", login: "L1", method: "qr" },
    ]);
    expect(dialogue.text()).toContain("Asking the envoy");
    await dialogue.step({ kind: "qr", url: "tg://login?token=one", expires: NOW + 30_000 });
    expect(dialogue.calls).toContain("qr tg://login?token=one in 5");
    expect(dialogue.text()).toContain("Link Desktop Device");
    await dialogue.step({ kind: "ask", ask: "password", hint: "the cat" });
    // The code is gone once scanned; the password goes on a Mini App page.
    expect(dialogue.calls).toContain("qr clear");
    expect(dialogue.calls).toContain("mint password");
    expect(dialogue.button("🔐 Enter the password").webApp).toBe("https://bot.example/_tc/drop/t1");
    dialogue.watches.get("L1")?.answered();
    await dialogue.settle();
    expect(dialogue.text()).toContain("Passed on");
    await dialogue.step({ kind: "ask", ask: "password", hint: "the cat", retry: true });
    expect(dialogue.calls).toContain("end h1");
    expect(dialogue.calls).toContain("mint password again");
    expect(dialogue.text()).toContain("That wasn't right");
    await dialogue.step({ kind: "done", userId: OWNER });
    expect(dialogue.text()).toContain("✅ The envoy is logged in to <code>personal</code>");
    expect(dialogue.calls).toContain("end h2");
    expect(dialogue.watches.size).toBe(0);
    const login = dialogue.spans.find((span) => span.name === "envoy login");
    expect(login?.attributes).toMatchObject({
      "teleclaude.envoy.account": "personal",
      "teleclaude.envoy.login.method": "qr",
      "teleclaude.outcome": "done",
    });
    expect(
      dialogue.spans.filter((span) => span.parentSpanId === login?.spanId).map((span) => span.name),
    ).toEqual([
      "envoy login qr",
      "envoy login ask",
      "envoy login answered",
      "envoy login ask",
      "envoy login done",
    ]);
  });

  it("says when the login was made as someone else than the owner", async () => {
    const dialogue = setup();
    await dialogue.open();
    await dialogue.press("📱 Log in by phone");
    await dialogue.step({ kind: "done", userId: 999 });
    expect(dialogue.text()).toContain("as Telegram user 999, not as you");
  });

  it("ends a login that needs a page when the bot has none, telling the envoy", async () => {
    const dialogue = setup({ pages: false });
    await dialogue.open();
    await dialogue.press("📱 Log in by phone");
    await dialogue.step({ kind: "ask", ask: "phone" });
    expect(dialogue.text()).toContain("teleclaude envoy login personal");
    expect(dialogue.sent.at(-1)).toEqual({ type: "envoy-login-cancel", login: "L1" });
  });

  it("cancels: the envoy is told, the code and the page go", async () => {
    const dialogue = setup();
    await dialogue.open();
    await dialogue.press("📷 Log in with a QR code");
    await dialogue.step({ kind: "ask", ask: "api-hash" });
    await dialogue.press("✖ Cancel");
    expect(dialogue.sent.at(-1)).toEqual({ type: "envoy-login-cancel", login: "L1" });
    expect(dialogue.calls).toContain("end h1");
    expect(dialogue.calls.at(-1)).toBe("qr clear");
    expect(dialogue.text()).toContain("The login is cancelled");
    expect(
      dialogue.spans.find((span) => span.name === "envoy login")?.attributes["teleclaude.outcome"],
    ).toBe("cancelled");
  });

  it("shows a failed login's reason", async () => {
    const dialogue = setup();
    await dialogue.open();
    await dialogue.press("📷 Log in with a QR code");
    await dialogue.step({ kind: "failed", error: "Telegram answered PHONE_CODE_EXPIRED" });
    expect(dialogue.text()).toContain("PHONE_CODE_EXPIRED");
  });

  it("fails at once when the envoy isn't linked", async () => {
    const dialogue = setup();
    await dialogue.open();
    dialogue.setLink({ linked: false, state: { state: "logged-out" } });
    await dialogue.press("📷 Log in with a QR code");
    expect(dialogue.text()).toContain("isn't linked to this bot now");
  });

  it("logs a logged-in account out after asking", async () => {
    const dialogue = setup({
      link: { linked: true, state: { state: "logged-in" }, userId: OWNER },
    });
    await dialogue.open();
    expect(dialogue.buttons()).not.toContain("📷 Log in with a QR code");
    await dialogue.press("🚪 Log out");
    expect(dialogue.text()).toContain("deletes its session");
    await dialogue.press("🚪 Yes, log out");
    expect(dialogue.sent).toEqual([{ type: "envoy-logout", account: "personal" }]);
    expect(dialogue.text()).toContain("logging the account out");
    expect(dialogue.spans.some((span) => span.name === "envoy logout")).toBe(true);
  });
});
