import { describe, expect, it } from "vitest";
import { type LazyBackfill, parseDuration } from "../shared/config.js";
import type { DialogEntry } from "../shared/envoy.js";
import { type BackfillFormDeps, type BackfillState, backfillForm } from "./backfill-form.js";
import { FormEngine, type FormMessage, type FormPort } from "./form-engine.js";

const OWNER = 7;
const NOW = 1_800_000_000_000;

/** Twelve chats, newest first; 11 and 12 are in secretary mode's record. */
const DIALOGS: DialogEntry[] = Array.from({ length: 12 }, (_, at) => ({
  chatId: 11 + at,
  name: at === 3 ? "Anna Petrova" : `Person ${11 + at}`,
  ...(at === 3 && { username: "annap" }),
  lastAt: NOW - at * 86_400_000,
}));

interface Fake {
  secretary: boolean;
  account?: string | undefined;
  dialogs: DialogEntry[] | Error;
  started: { account: string; chats: number[]; since?: number; threadId?: number }[];
  running?: string;
  lazy: LazyBackfill;
  configured?: LazyBackfill;
  follows: string[];
  progress: string[];
}

function setup(overrides: Partial<Fake> = {}) {
  const fake: Fake = {
    secretary: true,
    account: "personal",
    dialogs: DIALOGS,
    started: [],
    lazy: { on: false },
    follows: [],
    progress: [],
    ...overrides,
  };
  const messages = new Map<number, FormMessage>();
  const prompts: string[] = [];
  let next = 100;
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
  const deps: BackfillFormDeps = {
    account: async () => fake.account,
    secretary: () => fake.secretary,
    dialogs: async () => {
      if (fake.dialogs instanceof Error) {
        throw fake.dialogs;
      }
      return fake.dialogs;
    },
    recordChats: () => [11, 12],
    backfilled: () => new Map([[12, null]]),
    running: () => fake.running,
    ownRun: () => fake.running !== undefined,
    start: (account, chats, since, threadId) => {
      fake.started.push({
        account,
        chats,
        ...(since !== undefined && { since }),
        ...(threadId !== undefined && { threadId }),
      });
      fake.running = `📥 Backfill of ${chats.length} chat(s)`;
      return undefined;
    },
    stop: () => {
      const was = fake.running !== undefined;
      delete fake.running;
      return was;
    },
    lazy: {
      configured: () => fake.configured,
      stored: () => fake.lazy,
      set: (value) => {
        fake.lazy = value;
      },
      waiting: () => 0,
    },
    followUps: () => ({ follows: fake.follows, progress: fake.progress }),
    now: () => NOW,
  };
  const engine = new FormEngine<BackfillState, { threadId?: number }>(backfillForm(deps), port);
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
  const press = async (label: string, from = OWNER) => {
    const answer = engine.press(button(label).data, from);
    await engine.idle();
    return answer;
  };
  const answer = async (typed: string): Promise<void> => {
    await engine.answer(typed);
    for (let round = 0; round < 5; round++) {
      await new Promise((resolve) => setImmediate(resolve));
      await engine.idle();
    }
  };
  return {
    fake,
    open: async (threadId?: number) => {
      await engine.open({
        chatId: OWNER,
        threadId,
        input: threadId === undefined ? {} : { threadId },
      });
      await engine.idle();
    },
    text,
    buttons,
    press,
    answer,
    prompts,
    engine,
  };
}

describe("/backfill", () => {
  it("lists the account's chats newest first, a page at a time, the record's marked", async () => {
    const dialogue = setup();
    await dialogue.open();
    await dialogue.press("💬 Chats: 0");
    expect(dialogue.text()).toContain("Your private chats, newest first: 12");
    expect(dialogue.text()).toContain("▫️ 📒 Person 11");
    expect(dialogue.text()).toContain("@annap");
    expect(dialogue.text()).toContain("📥 all read");
    expect(dialogue.buttons()).toContain("▫️ Person 11");
    expect(dialogue.buttons()).not.toContain("▫️ Person 19");
    expect(dialogue.buttons()).toContain("1/2");
    await dialogue.press("›");
    expect(dialogue.buttons()).toContain("▫️ Person 19");
    expect(dialogue.buttons()).toContain("2/2");
  });

  it("toggles chats, and chooses all of the record's at once", async () => {
    const dialogue = setup();
    await dialogue.open();
    await dialogue.press("💬 Chats: 0");
    await dialogue.press("▫️ Person 13");
    expect(dialogue.buttons()).toContain("✅ Person 13");
    await dialogue.press("✅ Person 13");
    expect(dialogue.buttons()).toContain("▫️ Person 13");
    await dialogue.press("📒 All chats in the record");
    expect(dialogue.text()).toContain("<b>2</b> chosen");
    expect(dialogue.buttons()).toContain("✅ Person 11");
    expect(dialogue.buttons()).toContain("✅ Person 12");
    await dialogue.press("🧹 None");
    expect(dialogue.text()).toContain("<b>0</b> chosen");
  });

  it("narrows the list by a typed part of a name", async () => {
    const dialogue = setup();
    await dialogue.open();
    await dialogue.press("💬 Chats: 0");
    await dialogue.press("🔎 Search");
    expect(dialogue.prompts.at(-1)).toContain("a part of a name");
    await dialogue.answer("anna");
    expect(dialogue.text()).toContain("with “anna” in the name: 1");
    expect(dialogue.buttons()).toContain("▫️ Anna Petrova");
    expect(dialogue.buttons()).not.toContain("▫️ Person 11");
    await dialogue.press("✖ All chats");
    expect(dialogue.buttons()).toContain("▫️ Person 11");
  });

  it("takes a span from the choices, or typed", async () => {
    const dialogue = setup();
    await dialogue.open();
    expect(dialogue.text()).toContain("the last 1y");
    await dialogue.press("🗓 How far back");
    await dialogue.press("3 months");
    expect(dialogue.text()).toContain("the last 3m");
    await dialogue.press("🗓 How far back");
    await dialogue.press("Full history");
    expect(dialogue.text()).toContain("<b>How far back</b>: the full history");
    await dialogue.press("🗓 How far back");
    await dialogue.press("✍️ Another span");
    await dialogue.answer("soon");
    expect(dialogue.prompts.at(-1)).toContain("must be a duration");
    await dialogue.answer("2w");
    expect(dialogue.text()).toContain("the last 2w");
  });

  it("starts what was confirmed: the chosen chats and span, in the dialogue's thread", async () => {
    const dialogue = setup({ follows: ["Knowledge then reads the imported messages."] });
    await dialogue.open(5);
    await dialogue.press("➡️ Review and start");
    expect(dialogue.text()).toContain("Choose the chats first");
    await dialogue.press("💬 Chats: 0");
    await dialogue.press("▫️ Person 11");
    await dialogue.press("▫️ Anna Petrova");
    await dialogue.press("⬅️ Done");
    await dialogue.press("🗓 How far back");
    await dialogue.press("6 months");
    await dialogue.press("➡️ Review and start");
    expect(dialogue.text()).toContain("<b>Chats</b> (2): Person 11, Anna Petrova");
    expect(dialogue.text()).toContain("pages of up to 100 messages");
    expect(dialogue.text()).toContain("<code>secretary.exclude</code> applied");
    expect(dialogue.text()).toContain("from its cache");
    expect(dialogue.text()).toContain("Knowledge then reads the imported messages.");
    expect(dialogue.fake.started).toEqual([]);
    await dialogue.press("📥 Start");
    expect(dialogue.fake.started).toEqual([
      { account: "personal", chats: [11, 14], since: NOW - parseDuration("6m"), threadId: 5 },
    ]);
    expect(dialogue.text()).toContain("The backfill started");
    expect(dialogue.text()).toContain("📥 Backfill of 2 chat(s)");
    await dialogue.press("⏹ Stop the backfill");
    expect(dialogue.text()).toContain("The backfill is stopped");
  });

  it("shows the knowledge work's progress", async () => {
    const dialogue = setup({ progress: ["Backfilling knowledge: 1 of 2 conversation(s)"] });
    await dialogue.open();
    expect(dialogue.text()).toContain("🧠 Backfilling knowledge: 1 of 2 conversation(s)");
  });

  it("refuses a press of anyone but the owner", async () => {
    const dialogue = setup();
    await dialogue.open();
    const answer = await dialogue.press("💬 Chats: 0", 99);
    expect(answer.toast).toContain("Only the bot's owner");
    expect(dialogue.text()).not.toContain("newest first");
  });

  it("keeps the explanation when the bot keeps no secretary record", async () => {
    const dialogue = setup({ secretary: false });
    await dialogue.open();
    expect(dialogue.text()).toContain("set <code>secretary:</code>");
  });

  it("sends a bot with no account to /envoy", async () => {
    const dialogue = setup({ account: undefined });
    await dialogue.open();
    expect(dialogue.text()).toContain("/envoy");
  });

  it("offers the record's chats when the chat list can't be read", async () => {
    const dialogue = setup({ dialogs: new Error("the envoy isn't linked") });
    await dialogue.open();
    await dialogue.press("💬 Chats: 0");
    expect(dialogue.text()).toContain("couldn't be read (the envoy isn't linked)");
    expect(dialogue.buttons()).toContain("▫️ 11");
  });

  it("sets the lazy backfill, 1 year by default; the config's wins", async () => {
    const dialogue = setup();
    await dialogue.open();
    expect(dialogue.text()).toContain("<b>Lazy backfill</b>: off");
    await dialogue.press("⚡ Lazy backfill");
    await dialogue.press("On, 1 year");
    expect(dialogue.fake.lazy).toEqual({ on: true, spanMs: parseDuration("1y") });
    expect(dialogue.text()).toContain("<b>Lazy backfill</b>: on, the last 1y");

    const configured = setup({ configured: { on: true } });
    await configured.open();
    expect(configured.text()).toContain("on, the full history (the config's)");
    await configured.press("⚡ Lazy backfill");
    expect(configured.text()).toContain("which wins: change it there");
    configured.fake.lazy = { on: true };
    const locked = await configured.press("🔒 Off");
    expect(locked.toast).toContain("envoy.lazy-backfill");
    expect(configured.fake.lazy).toEqual({ on: true });
  });
});
