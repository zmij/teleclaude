import { describe, expect, it } from "vitest";
import type { EnvoyLinkEvent, LinkInfo, LoginStep } from "../shared/envoy.js";
import { type SpanRecord, Tracer } from "../shared/telemetry/traces.js";
import {
  type EnvoyAccountView,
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

/** A fake backfill: it records where /backfill was opened, and shows a run under way. */
function backfillOf(fake: { running?: string; opened: string[] }) {
  return {
    running: () => fake.running,
    open: (threadId: number | undefined) => {
      fake.opened.push(`in ${threadId ?? "-"}`);
    },
  };
}

function setup(
  options: {
    link?: EnvoyLinkView;
    pages?: boolean;
    account?: string | undefined;
    backfill?: { running?: string; opened: string[] };
    setup?: SetupFake;
  } = {},
) {
  const prompts: string[] = [];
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
    prompt: async (_chat, _thread, text) => {
      prompts.push(text.text);
      return next++;
    },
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
      account: async () =>
        options.setup !== undefined
          ? options.setup.named
          : "account" in options
            ? options.account
            : "personal",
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
      ...(options.setup !== undefined && { setup: setupOf(options.setup) }),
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
    prompts,
    engine,
    watches,
    spans,
    step,
    settle,
    setLink: (value: EnvoyLinkView | undefined) => {
      link = value;
    },
  };
}

/** The setup's switchboard side, faked: what it was asked, and how it answers. */
interface SetupFake {
  accounts: EnvoyAccountView[];
  /** The account the bot's config names (recordBot writes it). */
  named?: string;
  recorded: string[];
  added: { account: string; apiId?: number }[];
  recordError?: string;
  link?: LinkInfo;
  addError?: string;
  removed?: string[];
  removeError?: string;
}

function setupOf(fake: SetupFake) {
  return {
    accounts: async () => fake.accounts,
    recordBot: async (account: string) => {
      if (fake.recordError !== undefined) {
        return fake.recordError;
      }
      fake.recorded.push(account);
      fake.named = account;
      return undefined;
    },
    removeAccount: async (account: string) => {
      if (fake.removeError !== undefined) {
        return fake.removeError;
      }
      fake.removed = [...(fake.removed ?? []), account];
      fake.accounts = fake.accounts.filter((each) => each.name !== account);
      if (fake.named === account) {
        delete fake.named;
      }
      return undefined;
    },
    addAccount: async (account: string, apiId: number | undefined) => {
      fake.added.push({ account, ...(apiId !== undefined && { apiId }) });
      if (fake.addError !== undefined) {
        return { error: fake.addError };
      }
      return {
        created: !fake.accounts.some((each) => each.name === account),
        link: fake.link ?? { bot: "my_bot", state: "linked" as const },
      };
    },
  };
}

const HASH = "0123456789abcdef0123456789abcdef";

describe("/envoy's setup walkthrough", () => {
  it("walks through from nothing in two steps: the api_id, then the login", async () => {
    const fake: SetupFake = { accounts: [], recorded: [], added: [] };
    const dialogue = setup({ setup: fake });
    await dialogue.open();
    expect(dialogue.text()).toContain("step 1 of 2");
    expect(dialogue.text()).toContain("API development tools");
    expect(dialogue.text()).toContain("https://core.telegram.org/api/terms");
    expect(dialogue.text()).toContain("never in a chat");
    expect(dialogue.button("🌐 my.telegram.org").url).toBe("https://my.telegram.org");
    await dialogue.press("🔢 Enter the api_id");
    expect(dialogue.prompts.at(-1)).toContain("api_id");
    // Deleted from the chat at once (the api_hash may be pasted by mistake).
    expect(dialogue.engine.awaitingSecret()).toBe(true);
    await dialogue.engine.answer("12ab");
    expect(dialogue.prompts.at(-1)).toContain("isn't an api_id");
    await dialogue.engine.answer(HASH);
    expect(dialogue.prompts.at(-1)).toContain("looks like the api_hash");
    expect(dialogue.prompts.join("\n")).not.toContain(HASH);
    await dialogue.engine.answer(" 1234567 ");
    expect(dialogue.text()).toContain("step 2 of 2");
    expect(dialogue.text()).toContain("<code>personal</code>");
    expect(dialogue.text()).toContain("<code>1234567</code>");
    await dialogue.press("📷 Set up, log in by QR code");
    expect(fake.recorded).toEqual(["personal"]);
    expect(fake.added).toEqual([{ account: "personal", apiId: 1234567 }]);
    expect(dialogue.sent).toEqual([
      { type: "envoy-login", account: "personal", login: "L1", method: "qr" },
    ]);
    // The login's first question: the api_hash, on a page.
    await dialogue.step({ kind: "ask", ask: "api-hash" });
    expect(dialogue.calls).toContain("mint api-hash");
    expect(dialogue.button("🔐 Enter the api_hash").webApp).toBe("https://bot.example/_tc/drop/t1");
    const names = dialogue.spans.map((span) => span.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "envoy setup guide",
        "envoy setup api-id",
        "envoy setup",
        "envoy login ask",
      ]),
    );
    expect(dialogue.spans.find((span) => span.name === "envoy setup")?.attributes).toMatchObject({
      "teleclaude.envoy.account": "personal",
      "teleclaude.outcome": "login",
    });
    expect(JSON.stringify(dialogue.spans)).not.toContain(HASH);
  });

  it("names a new account without asking: personal-2 when personal is taken", async () => {
    const fake: SetupFake = {
      accounts: [{ name: "personal", apiId: 99, bots: ["office_bot"] }],
      recorded: [],
      added: [],
    };
    const dialogue = setup({ setup: fake });
    await dialogue.open();
    await dialogue.press("🔢 Enter the api_id");
    await dialogue.engine.answer("1234567");
    expect(dialogue.text()).toContain("<code>personal-2</code>");
    expect(dialogue.text()).toContain("rename it there");
    expect(dialogue.buttons().some((label) => label.includes("Account name"))).toBe(false);
    await dialogue.press("📱 Set up, log in by phone");
    expect(fake.added).toEqual([{ account: "personal-2", apiId: 1234567 }]);
    expect(dialogue.sent[0]).toMatchObject({ type: "envoy-login", method: "phone" });
  });

  it("joins an account envoy.yaml has: no api_id asked", async () => {
    const fake: SetupFake = {
      accounts: [{ name: "personal", apiId: 5, bots: ["other_bot"] }],
      recorded: [],
      added: [],
    };
    const dialogue = setup({ setup: fake });
    await dialogue.open();
    await dialogue.press("🔗 Use account personal");
    expect(dialogue.text()).toContain("in envoy.yaml already");
    expect(dialogue.buttons()).toContain("🔒 🔢 api_id");
    await dialogue.press("📷 Set up, log in by QR code");
    expect(fake.added).toEqual([{ account: "personal" }]);
    expect(fake.recorded).toEqual(["personal"]);
  });

  it("says why when the bot's config or the envoy refuses, or the link isn't made", async () => {
    const refused: SetupFake = { accounts: [], recorded: [], added: [], recordError: "no section" };
    let dialogue = setup({ setup: refused });
    await dialogue.open();
    await dialogue.press("🔢 Enter the api_id");
    await dialogue.engine.answer("42");
    await dialogue.press("📷 Set up, log in by QR code");
    expect(dialogue.text()).toContain("couldn't name the account: no section");
    expect(refused.added).toEqual([]);
    expect(dialogue.sent).toEqual([]);
    expect(dialogue.text()).toContain("step 2 of 2");

    const unlinked: SetupFake = {
      accounts: [],
      recorded: [],
      added: [],
      link: { bot: "my_bot", state: "refused", reason: "envoy-refused: nope" },
    };
    dialogue = setup({ setup: unlinked });
    await dialogue.open();
    await dialogue.press("🔢 Enter the api_id");
    await dialogue.engine.answer("42");
    await dialogue.press("📷 Set up, log in by QR code");
    expect(dialogue.text()).toContain("its link to this bot is refused: envoy-refused: nope");
    expect(dialogue.sent).toEqual([]);
    expect(dialogue.spans.find((span) => span.name === "envoy setup")?.attributes).toMatchObject({
      "teleclaude.outcome": "link-refused",
      "error.type": "link-refused",
    });
  });

  it("is the owner's alone", async () => {
    const fake: SetupFake = { accounts: [], recorded: [], added: [] };
    const dialogue = setup({ setup: fake });
    await dialogue.open();
    expect(dialogue.engine.press(dialogue.button("🔢 Enter the api_id").data, OWNER + 1)).toEqual({
      handled: true,
      toast: "Only the bot's owner can do this.",
    });
    await dialogue.engine.idle();
    expect(dialogue.prompts).toEqual([]);
  });

  it("offers the setup for an account the config names that never linked", async () => {
    const fake: SetupFake = {
      accounts: [{ name: "personal", apiId: 5, bots: ["my_bot"] }],
      named: "personal",
      recorded: [],
      added: [],
    };
    const dialogue = setup({ setup: fake });
    dialogue.setLink(undefined);
    await dialogue.open();
    await dialogue.press("🧭 Set it up here");
    expect(dialogue.text()).toContain("step 2 of 2");
    dialogue.setLink({ linked: true, state: { state: "logged-in" }, userId: OWNER });
    await dialogue.press("📷 Set up, log in by QR code");
    expect(fake.added).toEqual([{ account: "personal" }]);
    // Logged in already (another bot's login): nothing to log in.
    expect(dialogue.text()).toContain("logged in to already");
    expect(dialogue.sent).toEqual([]);
  });
});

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
  it("opens /backfill from a logged-in account, and shows a run under way", async () => {
    const backfill: { running?: string; opened: string[] } = { opened: [] };
    const dialogue = setup({
      link: { linked: true, state: { state: "logged-in" }, userId: OWNER },
      backfill,
    });
    await dialogue.open(5);
    await dialogue.press("📥 Backfill…");
    expect(backfill.opened).toEqual(["in 5"]);
    expect(dialogue.text()).toContain("/backfill opened below");
    backfill.running = "📥 Backfill of 2 chat(s)";
    await dialogue.press("↻ Refresh");
    expect(dialogue.text()).toContain("📥 Backfill of 2 chat(s)");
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

  it("says up front how the secrets go: on pages, or in the chat with QR only", async () => {
    const withPages = setup();
    await withPages.open();
    expect(withPages.text()).toContain("goes on a page of its own");
    expect(withPages.buttons()).toContain("📱 Log in by phone");
    const without = setup({ pages: false });
    await without.open();
    expect(without.text()).toContain("sent in this chat");
    expect(without.text()).toContain("deleted at once");
    expect(without.text()).toContain("QR code only");
    expect(without.buttons()).toContain("📷 Log in with a QR code");
    expect(without.buttons()).not.toContain("📱 Log in by phone");
  });

  it("without pages, takes the api_hash and the password as secret answers in the chat", async () => {
    const dialogue = setup({ pages: false });
    await dialogue.open();
    await dialogue.press("📷 Log in with a QR code");
    await dialogue.step({ kind: "ask", ask: "api-hash" });
    expect(dialogue.calls.filter((call) => call.startsWith("mint"))).toEqual([]);
    expect(dialogue.engine.awaitingSecret()).toBe(true);
    expect(dialogue.prompts.at(-1)).toContain("deleted from the chat at once");
    expect(dialogue.prompts.at(-1)).toContain("api_hash");
    // A malformed api_hash is refused, never repeated, never passed on.
    await dialogue.engine.answer("0123-not-a-hash-xyz");
    expect(dialogue.prompts.at(-1)).toContain("isn't an api_hash");
    expect(dialogue.prompts.join("\n")).not.toContain("0123-not-a-hash-xyz");
    expect(dialogue.sent).toHaveLength(1);
    await dialogue.engine.answer(` ${HASH} `);
    expect(dialogue.sent.at(-1)).toEqual({ type: "envoy-login-answer", login: "L1", answer: HASH });
    expect(dialogue.engine.awaitingSecret()).toBe(false);
    expect(dialogue.text()).toContain("Passed on");
    // Then the 2FA password, again a secret answer; a wrong one asks again.
    await dialogue.step({ kind: "ask", ask: "password", hint: "the cat" });
    expect(dialogue.engine.awaitingSecret()).toBe(true);
    await dialogue.engine.answer("hunter2");
    expect(dialogue.sent.at(-1)).toEqual({
      type: "envoy-login-answer",
      login: "L1",
      answer: "hunter2",
    });
    await dialogue.step({ kind: "ask", ask: "password", retry: true });
    expect(dialogue.engine.awaitingSecret()).toBe(true);
    // Cancelled back to the form: its button asks again.
    await dialogue.engine.dialogEnded(1, "cancelled");
    await dialogue.settle();
    expect(dialogue.engine.awaitingSecret()).toBe(false);
    expect(dialogue.text()).toContain("That wasn't right");
    await dialogue.press("✍️ Send the password");
    expect(dialogue.engine.awaitingSecret()).toBe(true);
    await dialogue.engine.answer("hunter3");
    await dialogue.step({ kind: "done", userId: OWNER });
    expect(dialogue.text()).toContain("✅ The envoy is logged in");
    const asks = dialogue.spans.filter((span) => span.name === "envoy login ask");
    expect(asks.map((span) => span.attributes["teleclaude.envoy.login.via"])).toEqual([
      "chat",
      "chat",
      "chat",
    ]);
    const traced = JSON.stringify(dialogue.spans);
    for (const secret of [HASH, "hunter2", "hunter3", "0123-not-a-hash-xyz"]) {
      expect(traced).not.toContain(secret);
    }
  });

  it("without pages, ends a login that asks for a phone number or a code", async () => {
    const dialogue = setup({ pages: false });
    await dialogue.open();
    await dialogue.press("📷 Log in with a QR code");
    await dialogue.step({ kind: "ask", ask: "code" });
    expect(dialogue.text()).toContain("teleclaude envoy login --phone personal");
    expect(dialogue.sent.at(-1)).toEqual({ type: "envoy-login-cancel", login: "L1" });
  });

  it("without pages, the setup offers a QR login only and says the api_hash comes in the chat", async () => {
    const fake: SetupFake = { accounts: [], recorded: [], added: [] };
    const dialogue = setup({ setup: fake, pages: false });
    await dialogue.open();
    expect(dialogue.text()).toContain("QR code only");
    await dialogue.press("🔢 Enter the api_id");
    await dialogue.engine.answer("1234567");
    expect(dialogue.text()).toContain("the api_hash in this chat first, deleted at once");
    expect(dialogue.buttons()).toContain("📷 Set up, log in by QR code");
    expect(dialogue.buttons()).not.toContain("📱 Set up, log in by phone");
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

describe("/envoy and the registry of accounts", () => {
  const registry = (): EnvoyAccountView[] => [
    { name: "anna", apiId: 5, bots: ["other_bot"], state: "logged-in", username: "anna" },
    { name: "personal", apiId: 7, bots: ["staging_bot"], state: "logged-out" },
  ];

  it("offers every entry, whichever bots it serves: logged-in ones by username", async () => {
    const fake: SetupFake = { accounts: registry(), recorded: [], added: [] };
    const dialogue = setup({ setup: fake });
    await dialogue.open();
    expect(dialogue.buttons()).toEqual(
      expect.arrayContaining([
        "🔗 Use account anna (@anna)",
        "🔗 Use account personal (not logged in)",
        "🗑 Remove personal",
      ]),
    );
    expect(dialogue.buttons()).not.toContain("🗑 Remove anna");
    await dialogue.press("🔗 Use account anna (@anna)");
    dialogue.setLink({ linked: true, state: { state: "logged-in" }, userId: OWNER });
    // Logged in already: joining it needs no login.
    await dialogue.press("🔗 Use this account");
    expect(fake.recorded).toEqual(["anna"]);
    expect(fake.added).toEqual([{ account: "anna" }]);
    expect(dialogue.sent).toEqual([]);
    expect(dialogue.text()).toContain("logged in to already");
  });

  it("takes up an entry with the typed api_id that never logged in, rather than adding one", async () => {
    const fake: SetupFake = { accounts: registry(), recorded: [], added: [] };
    const dialogue = setup({ setup: fake });
    await dialogue.open();
    await dialogue.press("🔢 Enter the api_id");
    await dialogue.engine.answer("7");
    expect(dialogue.text()).toContain("<code>personal</code>");
    expect(dialogue.text()).toContain("in envoy.yaml already");
    await dialogue.press("📷 Set up, log in by QR code");
    expect(fake.added).toEqual([{ account: "personal" }]);
  });

  it("offers a logged-in entry with the typed api_id instead of a new one", async () => {
    const fake: SetupFake = { accounts: registry(), recorded: [], added: [] };
    const dialogue = setup({ setup: fake });
    await dialogue.open();
    await dialogue.press("🔢 Enter the api_id");
    await dialogue.engine.answer("5");
    expect(dialogue.text()).toContain("<code>personal-2</code>");
    await dialogue.press("🔗 Use account anna (@anna) instead");
    expect(dialogue.text()).toContain("<code>anna</code>");
    expect(dialogue.buttons()).toContain("🔗 Use this account");
  });

  it("removes an entry that never logged in, after asking", async () => {
    const fake: SetupFake = { accounts: registry(), recorded: [], added: [] };
    const dialogue = setup({ setup: fake });
    await dialogue.open();
    await dialogue.press("🗑 Remove personal");
    expect(dialogue.text()).toContain("Remove personal?");
    await dialogue.press("🗑 Yes, remove personal");
    expect(fake.removed).toEqual(["personal"]);
    expect(dialogue.text()).toContain("is removed from envoy.yaml");
    expect(dialogue.buttons()).not.toContain("🗑 Remove personal");
    expect(
      dialogue.spans.find((span) => span.name === "envoy setup remove")?.attributes,
    ).toMatchObject({ "teleclaude.envoy.setup.removed": true });
  });

  it("offers to remove the bot's own account while it isn't logged in", async () => {
    const fake: SetupFake = {
      accounts: [{ name: "personal", apiId: 7, bots: ["my_bot"], state: "logged-out" }],
      named: "personal",
      recorded: [],
      added: [],
    };
    const dialogue = setup({ setup: fake });
    await dialogue.open();
    await dialogue.press("🗑 Remove this account");
    await dialogue.press("🗑 Yes, remove personal");
    expect(fake.removed).toEqual(["personal"]);
    // The bot names none now: the walkthrough is back.
    expect(dialogue.text()).toContain("step 1 of 2");
  });

  it("shows the name the login ended under: renamed after the username, or merged", async () => {
    let dialogue = setup();
    await dialogue.open();
    await dialogue.press("📷 Log in with a QR code");
    await dialogue.step({ kind: "done", userId: OWNER, account: "anna" });
    expect(dialogue.text()).toContain("<b>Account</b>: <code>anna</code>");
    expect(dialogue.text()).toContain("named after your Telegram username");
    expect(
      dialogue.spans.find((span) => span.name === "envoy login done")?.attributes,
    ).toMatchObject({ "teleclaude.envoy.renamed": true, "teleclaude.envoy.merged": false });

    dialogue = setup();
    await dialogue.open();
    await dialogue.press("📷 Log in with a QR code");
    await dialogue.step({ kind: "done", userId: OWNER, account: "anna", merged: true });
    expect(dialogue.text()).toContain("one account per Telegram user");
    expect(dialogue.text()).toContain("<b>Account</b>: <code>anna</code>");

    dialogue = setup();
    await dialogue.open();
    await dialogue.press("📷 Log in with a QR code");
    await dialogue.step({ kind: "done", userId: OWNER, kept: "taken" });
    expect(dialogue.text()).toContain("another account in envoy.yaml has your username's");
  });
});
