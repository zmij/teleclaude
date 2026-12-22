import { describe, expect, it } from "vitest";
import { type LazyBackfill, parseDuration } from "../shared/config.js";
import type { SharedUserRef } from "../shared/user-requests.js";
import { type BackfillFormDeps, type BackfillState, backfillForm } from "./backfill-form.js";
import { FormEngine, type FormMessage, type FormPort } from "./form-engine.js";

const OWNER = 7;
const NOW = 1_800_000_000_000;

interface Fake {
  secretary: boolean;
  account?: string | undefined;
  /** The pickers sent, by thread, and how to answer each. */
  pickers: { threadId: number | undefined; take: (users: SharedUserRef[]) => void }[];
  pickerFails?: Error;
  /** How often the open pickers were closed. */
  closed: number;
  started: {
    account: string;
    chats: number[];
    since?: number;
    threadId?: number;
    transcribe?: true;
  }[];
  /** Why the notes can't be transcribed (no transcriber); none: they can. */
  noTranscriber?: string;
  /** The notes of a run that ended are still being transcribed. */
  transcribing?: boolean;
  /** Whether the owner's run is reading (default: while one is running). */
  ownRun?: boolean;
  running?: string;
  lazy: LazyBackfill;
  configured?: LazyBackfill;
  follows: string[];
  progress: string[];
  /** The dialogues following the owner's run. */
  ended: Set<(html: string) => void>;
}

function setup(overrides: Partial<Fake> = {}) {
  const fake: Fake = {
    secretary: true,
    account: "personal",
    pickers: [],
    closed: 0,
    started: [],
    lazy: { on: false },
    follows: [],
    progress: [],
    ended: new Set(),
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
    pickPeople: async (threadId, take) => {
      if (fake.pickerFails !== undefined) {
        throw fake.pickerFails;
      }
      fake.pickers.push({ threadId, take });
    },
    closePickers: async () => {
      fake.closed += 1;
    },
    backfilled: () => new Map([[12, null]]),
    running: () => fake.running,
    ownRun: () => fake.ownRun ?? fake.running !== undefined,
    start: (account, chats, since, threadId, transcribe) => {
      fake.started.push({
        account,
        chats,
        ...(since !== undefined && { since }),
        ...(threadId !== undefined && { threadId }),
        ...(transcribe && { transcribe: true as const }),
      });
      fake.running = `📥 Backfill of ${chats.length} chat(s)`;
      return undefined;
    },
    stop: () => {
      const was = fake.running !== undefined;
      delete fake.running;
      if (was) {
        for (const ended of [...fake.ended]) {
          ended("⏹ Stopped by you.");
        }
      }
      return was;
    },
    transcriber: () => fake.noTranscriber,
    transcribing: () => fake.transcribing === true,
    stopTranscribing: () => {
      const was = fake.transcribing === true;
      fake.transcribing = false;
      return was;
    },
    whenEnded: (ended) => {
      fake.ended.add(ended);
      return () => fake.ended.delete(ended);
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
  /** The owner's run ends by itself, with this closing line. */
  const end = async (html: string): Promise<void> => {
    delete fake.running;
    for (const ended of [...fake.ended]) {
      ended(html);
    }
    await engine.idle();
  };
  return {
    fake,
    end,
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
  it("offers only Telegram's picker: no list of chats, none chosen", async () => {
    const dialogue = setup();
    await dialogue.open();
    await dialogue.press("👥 People: 0");
    expect(dialogue.text()).toContain("Nobody yet: pick people.");
    expect(dialogue.text()).not.toContain("record (📒)");
    expect(dialogue.buttons()).toEqual(["👥 Choose people", "⬅️ Done"]);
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
    expect(dialogue.fake.closed).toBe(1);
    await dialogue.press("👥 Choose people");
    // A new picker closes the one before it.
    expect(dialogue.fake.closed).toBe(2);
    await dialogue.pick([
      { id: 502, username: "boris" },
      { id: 503 },
      { id: 501, firstName: "Anna" },
    ]);
    expect(dialogue.text()).toContain("<b>3</b> chosen");
    expect(dialogue.text()).toContain("(1 chosen already)");
    // The latest picks first; a press drops one.
    expect(dialogue.buttons().slice(1, 4)).toEqual(["✖️ @boris", "✖️ 503 (unknown)", "✖️ Anna"]);
    await dialogue.press("✖️ @boris");
    expect(dialogue.text()).toContain("<b>2</b> chosen");
    expect(dialogue.buttons()).not.toContain("✖️ @boris");
  });

  it("closes the open pickers when the form ends", async () => {
    const dialogue = setup();
    await dialogue.open();
    await dialogue.press("👥 People: 0");
    await dialogue.press("👥 Choose people");
    const before = dialogue.fake.closed;
    await dialogue.press("⬅️ Done");
    await dialogue.press("✖️ Cancel");
    expect(dialogue.fake.closed).toBe(before + 1);
  });

  it("says so when the picker can't be sent", async () => {
    const dialogue = setup({ pickerFails: new Error("Telegram said no") });
    await dialogue.open();
    await dialogue.press("👥 People: 0");
    await dialogue.press("👥 Choose people");
    expect(dialogue.text()).toContain("The picker couldn't be sent: Telegram said no");
  });

  it("never shows a raw %d", async () => {
    const dialogue = setup({
      running: "📥 Backfill of 1 chat(s) · ⏳ Telegram asked to wait 28 s",
    });
    await dialogue.open();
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
    await dialogue.press("👥 Choose people");
    await dialogue.pick([{ id: 11, firstName: "Person", lastName: "11" }]);
    await dialogue.press("👥 Choose people");
    await dialogue.pick([{ id: 501, firstName: "Anna", lastName: "Petrova" }]);
    await dialogue.press("⬅️ Done");
    await dialogue.press("🗓 How far back");
    await dialogue.press("6 months");
    await dialogue.press("➡️ Review and start");
    expect(dialogue.text()).toContain("<b>People</b> (2): Anna Petrova, Person 11");
    expect(dialogue.text()).toContain("pages of up to 100 messages");
    expect(dialogue.text()).toContain("<code>secretary.exclude</code> applied");
    expect(dialogue.text()).toContain("from its cache");
    expect(dialogue.text()).toContain("Knowledge then reads the imported messages.");
    expect(dialogue.fake.started).toEqual([]);
    await dialogue.press("📥 Start");
    expect(dialogue.fake.started).toEqual([
      { account: "personal", chats: [501, 11], since: NOW - parseDuration("6m"), threadId: 5 },
    ]);
    expect(dialogue.text()).toContain("The backfill started");
    expect(dialogue.text()).toContain("📥 Backfill of 2 chat(s)");
    // While it runs, Stop alone stays; stopped, the message keeps no buttons.
    expect(dialogue.buttons()).toEqual(["⏹ Stop the backfill"]);
    await dialogue.press("⏹ Stop the backfill");
    expect(dialogue.text()).toContain("The backfill is stopped");
    expect(dialogue.buttons()).toEqual([]);
    expect(dialogue.fake.ended.size).toBe(0);
  });

  it("drops every button once the run ends by itself, with its closing line", async () => {
    const dialogue = setup();
    await dialogue.open();
    await dialogue.press("👥 People: 0");
    await dialogue.press("👥 Choose people");
    await dialogue.pick([{ id: 11, firstName: "Person", lastName: "11" }]);
    await dialogue.press("⬅️ Done");
    await dialogue.press("➡️ Review and start");
    await dialogue.press("📥 Start");
    expect(dialogue.buttons()).toEqual(["⏹ Stop the backfill"]);
    await dialogue.end("✅ Done.");
    expect(dialogue.text()).toContain("✅ Done.");
    expect(dialogue.buttons()).toEqual([]);
    expect(dialogue.fake.ended.size).toBe(0);
  });

  it("opened while the owner's run goes on: shows it with Stop alone, then no buttons", async () => {
    const dialogue = setup({ running: "📥 Backfill of 3 chat(s)" });
    await dialogue.open();
    expect(dialogue.text()).toContain("📥 Backfill of 3 chat(s)");
    expect(dialogue.buttons()).toEqual(["⏹ Stop the backfill"]);
    await dialogue.end("✅ Done.");
    expect(dialogue.buttons()).toEqual([]);
  });

  it("transcribes the notes only when ticked, off by default, and the confirmation says so", async () => {
    const dialogue = setup();
    await dialogue.open();
    expect(dialogue.text()).toContain("<b>Transcribe voice and video notes</b>: no");
    expect(dialogue.buttons()).toContain("⬜ 🎙 Transcribe notes");
    await dialogue.press("👥 People: 0");
    await dialogue.press("👥 Choose people");
    await dialogue.pick([{ id: 11, firstName: "Person", lastName: "11" }]);
    await dialogue.press("⬅️ Done");
    await dialogue.press("➡️ Review and start");
    expect(dialogue.text()).toContain("<b>Voice and video notes</b>: not transcribed");
    await dialogue.press("⬅️ Back");
    await dialogue.press("⬜ 🎙 Transcribe notes");
    expect(dialogue.text()).toContain("<b>Transcribe voice and video notes</b>: yes");
    await dialogue.press("✅ 🎙 Transcribe notes");
    await dialogue.press("⬜ 🎙 Transcribe notes");
    await dialogue.press("➡️ Review and start");
    expect(dialogue.text()).toContain("<b>Voice and video notes</b>: transcribed as each page");
    expect(dialogue.text()).toContain("Stop drops the notes still waiting");
    await dialogue.press("📥 Start");
    expect(dialogue.fake.started).toEqual([
      {
        account: "personal",
        chats: [11],
        since: NOW - parseDuration("1y"),
        transcribe: true,
      },
    ]);
  });

  it("locks the toggle, with the reason, where the bot has no transcriber", async () => {
    const dialogue = setup({ noTranscriber: "This bot has no transcriber: set transcribe:." });
    await dialogue.open();
    const locked = await dialogue.press("🔒 ⬜ 🎙 Transcribe notes");
    expect(locked.toast).toContain("set transcribe:");
    expect(dialogue.text()).toContain("<b>Transcribe voice and video notes</b>: no");
  });

  it("ends with the reading, and lets the notes still waiting be dropped later", async () => {
    const dialogue = setup();
    await dialogue.open();
    await dialogue.press("👥 People: 0");
    await dialogue.press("👥 Choose people");
    await dialogue.pick([{ id: 11, firstName: "Person", lastName: "11" }]);
    await dialogue.press("⬅️ Done");
    await dialogue.press("⬜ 🎙 Transcribe notes");
    await dialogue.press("➡️ Review and start");
    await dialogue.press("📥 Start");
    dialogue.fake.transcribing = true;
    await dialogue.end(
      "✅ Done.\n🎙 The notes are still being transcribed: the progress message shows how it goes.",
    );
    expect(dialogue.text()).toContain("still being transcribed");
    expect(dialogue.buttons()).toEqual([]);
    // Opened again: the transcription that goes on shows, and its notes can be dropped.
    const reopened = setup({
      transcribing: true,
      running: "📥 Backfill of 1 chat(s)\n🎙 Notes: 3 queued, 1 transcribed",
      ownRun: false,
    });
    await reopened.open();
    expect(reopened.text()).toContain("🎙 Notes: 3 queued, 1 transcribed");
    await reopened.press("⏹ Stop transcribing");
    expect(reopened.text()).toContain("The notes still waiting are dropped");
    expect(reopened.fake.transcribing).toBe(false);
    expect(reopened.buttons()).not.toContain("⏹ Stop transcribing");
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
