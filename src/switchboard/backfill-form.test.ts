import { describe, expect, it } from "vitest";
import { type LazyBackfill, parseDuration } from "../shared/config.js";
import type { SharedUserRef } from "../shared/user-requests.js";
import {
  type BackfillFormDeps,
  type BackfillPerson,
  type BackfillState,
  backfillForm,
} from "./backfill-form.js";
import { FormEngine, type FormMessage, type FormPort } from "./form-engine.js";

const OWNER = 7;
const NOW = 1_800_000_000_000;

/** Secretary mode's record: ten chats, newest first; one with no name, one with a username only. */
const RECORD: BackfillPerson[] = Array.from({ length: 10 }, (_, at) => ({
  chatId: 11 + at,
  ...(at !== 8 && at !== 9 && { name: `Person ${11 + at}` }),
  ...(at === 8 && { username: "nameless" }),
}));

interface Fake {
  secretary: boolean;
  account?: string | undefined;
  record: BackfillPerson[];
  /** The pickers sent, by thread, and how to answer each. */
  pickers: { threadId: number | undefined; take: (users: SharedUserRef[]) => void }[];
  pickerFails?: Error;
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
    record: RECORD,
    pickers: [],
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
    recordChats: () => fake.record,
    pickPeople: async (threadId, take) => {
      if (fake.pickerFails !== undefined) {
        throw fake.pickerFails;
      }
      fake.pickers.push({ threadId, take });
    },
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
  /** The owner picks these people in Telegram's picker (the latest one sent). */
  const pick = async (users: SharedUserRef[]): Promise<void> => {
    fake.pickers.at(-1)?.take(users);
    for (let round = 0; round < 5; round++) {
      await new Promise((resolve) => setImmediate(resolve));
      await engine.idle();
    }
  };
  return {
    fake,
    pick,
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
  it("lists the record's chats by name, the record's marked, an unnamed one as its id", async () => {
    const dialogue = setup();
    await dialogue.open();
    await dialogue.press("👥 People: 0");
    expect(dialogue.text()).toContain("the 10 chat(s) of secretary mode's record");
    expect(dialogue.text()).toContain("▫️ 📒 Person 11");
    expect(dialogue.text()).toContain("📥 all read");
    expect(dialogue.buttons()).toContain("👥 Choose people");
    expect(dialogue.buttons()).toContain("▫️ Person 11");
    expect(dialogue.buttons()).not.toContain("▫️ Person 19");
    expect(dialogue.buttons()).toContain("1/2");
    await dialogue.press("›");
    expect(dialogue.buttons()).toContain("▫️ @nameless");
    expect(dialogue.buttons()).toContain("▫️ 20 (unknown)");
    expect(dialogue.text()).not.toMatch(/(^|[^0-9])20([^0-9 ]|$)/m);
  });

  it("takes people from Telegram's picker, the picks adding up, chosen at once", async () => {
    const dialogue = setup();
    await dialogue.open(5);
    await dialogue.press("👥 People: 0");
    await dialogue.press("👥 Choose people");
    expect(dialogue.fake.pickers.map((picker) => picker.threadId)).toEqual([5]);
    expect(dialogue.text()).toContain("up to 10 at a time");
    await dialogue.pick([{ id: 501, firstName: "Anna", lastName: "Petrova", username: "annap" }]);
    expect(dialogue.text()).toContain("👥 Picked: Anna Petrova.");
    expect(dialogue.text()).toContain("✅ Anna Petrova @annap");
    expect(dialogue.text()).toContain("<b>1</b> chosen");
    await dialogue.press("👥 Choose people");
    await dialogue.pick([
      { id: 502, username: "boris" },
      { id: 503 },
      { id: 501, firstName: "Anna" },
    ]);
    expect(dialogue.text()).toContain("<b>3</b> chosen");
    expect(dialogue.text()).toContain("(1 chosen already)");
    expect(dialogue.buttons()).toContain("✅ @boris");
    expect(dialogue.buttons()).toContain("✅ 503 (unknown)");
    // The latest picks first, then the record's chats.
    expect(dialogue.buttons().slice(1, 5)).toEqual([
      "✅ @boris",
      "✅ 503 (unknown)",
      "✅ Anna",
      "▫️ Person 11",
    ]);
    await dialogue.press("✅ @boris");
    expect(dialogue.text()).toContain("<b>2</b> chosen");
  });

  it("says so when the picker can't be sent", async () => {
    const dialogue = setup({ pickerFails: new Error("Telegram said no") });
    await dialogue.open();
    await dialogue.press("👥 People: 0");
    await dialogue.press("👥 Choose people");
    expect(dialogue.text()).toContain("The picker couldn't be sent: Telegram said no");
  });

  it("chooses all of the record's chats at once, and none", async () => {
    const dialogue = setup();
    await dialogue.open();
    await dialogue.press("👥 People: 0");
    await dialogue.press("▫️ Person 13");
    expect(dialogue.buttons()).toContain("✅ Person 13");
    await dialogue.press("✅ Person 13");
    expect(dialogue.buttons()).toContain("▫️ Person 13");
    await dialogue.press("📒 All chats in the record");
    expect(dialogue.text()).toContain("<b>10</b> chosen");
    await dialogue.press("🧹 None");
    expect(dialogue.text()).toContain("<b>0</b> chosen");
  });

  it("never shows a raw %d", async () => {
    const dialogue = setup({
      running: "📥 Backfill of 1 chat(s) · ⏳ Telegram asked to wait 28 s",
    });
    await dialogue.open();
    await dialogue.press("👥 People: 0");
    await dialogue.press("👥 Choose people");
    await dialogue.pick([{ id: 501 }]);
    expect(dialogue.text()).not.toContain("%d");
    await dialogue.press("⬅️ Done");
    expect(dialogue.text()).toContain("Telegram asked to wait 28 s");
    expect(dialogue.text()).not.toContain("%d");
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
    expect(dialogue.text()).toContain("Choose the people first");
    await dialogue.press("👥 People: 0");
    await dialogue.press("▫️ Person 11");
    await dialogue.press("👥 Choose people");
    await dialogue.pick([{ id: 501, firstName: "Anna", lastName: "Petrova" }]);
    await dialogue.press("⬅️ Done");
    await dialogue.press("🗓 How far back");
    await dialogue.press("6 months");
    await dialogue.press("➡️ Review and start");
    expect(dialogue.text()).toContain("<b>People</b> (2): Person 11, Anna Petrova");
    expect(dialogue.text()).toContain("pages of up to 100 messages");
    expect(dialogue.text()).toContain("<code>secretary.exclude</code> applied");
    expect(dialogue.text()).toContain("from its cache");
    expect(dialogue.text()).toContain("Knowledge then reads the imported messages.");
    expect(dialogue.fake.started).toEqual([]);
    await dialogue.press("📥 Start");
    expect(dialogue.fake.started).toEqual([
      { account: "personal", chats: [11, 501], since: NOW - parseDuration("6m"), threadId: 5 },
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
    const answer = await dialogue.press("👥 People: 0", 99);
    expect(answer.toast).toContain("Only the bot's owner");
    expect(dialogue.text()).not.toContain("People to backfill");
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
