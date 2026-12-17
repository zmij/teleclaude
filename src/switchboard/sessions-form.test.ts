import { describe, expect, it } from "vitest";
import type { SpawnControl, SpawnControlAnswer, SpawnEntry } from "../shared/spawn-query.js";
import { FormEngine, type FormMessage, type FormPort } from "./form-engine.js";
import {
  type SessionsInput,
  type SessionsState,
  sessionsForm,
  spawnVerbPointer,
} from "./sessions-form.js";
import type { FormRunnerLink } from "./spawn-query.js";

const OWNER = 7;

function linkOf(name: string, connection: number, over: Partial<FormRunnerLink> = {}) {
  return {
    connection,
    hosted: `h-${name}`,
    identity: `id-${name}`,
    name,
    host: "macbook",
    user: "me",
    spawnProtocol: 5,
    owner: true,
    sessions: [name],
    extensions: [],
    models: [
      { provider: "anthropic", available: true, models: ["opus", "sonnet"] },
      { provider: "codex", available: false, reason: "not signed in", models: ["gpt-x"] },
    ],
    ...over,
  } satisfies FormRunnerLink;
}

const own = (name: string): SpawnEntry => ({
  name,
  own: true,
  running: true,
  model: "opus",
  provider: "anthropic",
  folder: `/home/me/${name}`,
});

const spawned = (name: string, over: Partial<SpawnEntry> = {}): SpawnEntry => ({
  name,
  lifetime: "persistent",
  running: true,
  model: "sonnet",
  provider: "anthropic",
  folder: `/home/me/spawns/${name}`,
  ...over,
});

interface FakeRunner {
  link: FormRunnerLink;
  sessions?: SpawnEntry[];
  error?: string;
  refuse?: string;
}

function setup(runners: FakeRunner[]) {
  const controls: { runner: string; control: SpawnControl }[] = [];
  const messages = new Map<number, FormMessage>();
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
    prompt: async () => next++,
    delete: async (_chat, id) => {
      messages.delete(id);
    },
    dialog: () => 1,
    endDialog: () => {},
    removeButtons: async (_chat, id) => {
      const message = messages.get(id);
      if (message !== undefined) {
        messages.set(id, { html: message.html });
      }
    },
    log: () => {},
  };
  const engine = new FormEngine<SessionsState, SessionsInput>(
    sessionsForm({
      runners: () => runners.map((runner) => runner.link),
      queries: {
        spawns: async (link) => {
          const runner = runners.find((candidate) => candidate.link.connection === link.connection);
          if (runner?.error !== undefined) {
            throw new Error(runner.error);
          }
          return runner?.sessions ?? [];
        },
      },
      control: async (key, control): Promise<SpawnControlAnswer> => {
        controls.push({ runner: key, control });
        const runner = runners.find((candidate) => candidate.link.identity === key);
        if (runner?.refuse !== undefined) {
          return { ok: false, reason: runner.refuse };
        }
        if (runner !== undefined && control.action === "end") {
          runner.sessions = (runner.sessions ?? []).filter((entry) => entry.name !== control.name);
        }
        if (runner !== undefined && control.action === "stop") {
          runner.sessions = (runner.sessions ?? []).map((entry) =>
            entry.name === control.name ? { ...entry, stopped: true, running: false } : entry,
          );
        }
        return { ok: true };
      },
      topicUrl: (_runner, name) => (name === "fix" ? "https://t.me/bot/42" : undefined),
      host: "macbook",
    }),
    port,
  );
  const form = (): FormMessage => {
    const id = Math.max(...messages.keys());
    return messages.get(id) as FormMessage;
  };
  const text = (): string => form().html;
  const buttons = (): string[] => (form().rows ?? []).flat().map((button) => button.text);
  const press = async (label: string): Promise<string | undefined> => {
    const button = (form().rows ?? []).flat().find((candidate) => candidate.text === label);
    if (button === undefined) {
      throw new Error(`no button ${label}: ${buttons().join(" | ")}`);
    }
    const pressed = engine.press(button.data, OWNER);
    await engine.idle();
    return pressed.toast;
  };
  const open = async (): Promise<void> => {
    await engine.open({ chatId: OWNER, threadId: undefined, input: {} });
    await engine.idle();
  };
  return { open, press, text, buttons, form, controls };
}

describe("the /sessions dialogue", () => {
  it("lists each runner's own session and its spawns with their state", async () => {
    const t = setup([
      {
        link: linkOf("mac", 1),
        sessions: [
          own("mac"),
          spawned("fix", { busy: true, label: "worktree on feat/42" }),
          spawned("idle-one", { lifetime: "transient", stopped: true, running: false }),
        ],
      },
      {
        link: linkOf("linux", 2, { host: "server" }),
        error: "linux's runner is too old for this: update it",
      },
      // Another OS user's runner, not trusted: not the owner's to manage.
      { link: linkOf("guest", 3, { owner: false }), sessions: [own("guest")] },
    ]);
    await t.open();
    const shown = t.text();
    expect(shown).toContain("🖥 <b>mac</b>'s runner");
    expect(shown).toContain(
      "🟢 <b>mac</b>: idle · own · <code>opus</code> (Anthropic)\n      📂 <code>~/mac</code>",
    );
    expect(shown).toContain(
      "⏳ <b>fix</b>: busy · persistent · <code>sonnet</code> (Anthropic)\n      📂 <code>~/spawns/fix</code> (worktree on feat/42)",
    );
    expect(shown).toContain("⏹ <b>idle-one</b>: stopped · transient");
    expect(shown).toContain(
      "🖥 <b>linux</b>'s runner on server\n<i>⚠️ linux's runner is too old for this: update it</i>",
    );
    expect(shown).not.toContain("guest");
    expect(t.buttons()).toEqual(["🟢 mac", "⏳ fix", "⏹ idle-one", "↻ Refresh", "✖️ Cancel"]);
  });

  it("refuses without a runner", async () => {
    const t = setup([]);
    await t.open();
    expect(t.text()).toBe(
      "🗂 No runner is attached: sessions are managed here only under a runner (teleclaude).",
    );
  });

  it("shows a spawn's panel and stops it, the panel drawn again from the runner", async () => {
    const t = setup([{ link: linkOf("mac", 1), sessions: [own("mac"), spawned("fix")] }]);
    await t.open();
    await t.press("🟢 fix");
    expect(t.text()).toContain("🗂 <b>fix</b> · mac's runner");
    expect(
      t
        .form()
        .rows?.flat()
        .find((button) => button.text === "💬 Topic")?.url,
    ).toBe("https://t.me/bot/42");
    expect(t.buttons()).toEqual([
      "🧠 Model",
      "💬 Topic",
      "↻ Restart",
      "🧹 Clear",
      "⏹ Stop",
      "🗑 End",
      "⬅️ Sessions",
    ]);
    await t.press("⏹ Stop");
    expect(t.controls).toEqual([{ runner: "id-mac", control: { name: "fix", action: "stop" } }]);
    expect(t.text()).toContain("⏹ <b>State</b>: stopped");
    expect(t.text()).toContain("⏹ <b>fix</b> stops; its topic stays open.");
    expect(t.buttons()).toContain("▶️ Start");
  });

  it("offers no End for the runner's own session", async () => {
    const t = setup([{ link: linkOf("mac", 1), sessions: [own("mac")] }]);
    await t.open();
    await t.press("🟢 mac");
    expect(t.buttons()).toEqual(["🧠 Model", "↻ Restart", "🧹 Clear", "⏹ Stop", "⬅️ Sessions"]);
  });

  it("asks before End and Clear, as the runner's plugin menu does before Uninstall", async () => {
    const t = setup([{ link: linkOf("mac", 1), sessions: [own("mac"), spawned("fix")] }]);
    await t.open();
    await t.press("🟢 fix");
    await t.press("🧹 Clear");
    expect(t.text()).toMatch(/^🗂 <b>Clear fix\?<\/b>/);
    await t.press("⬅️ Back");
    expect(t.controls).toEqual([]);
    await t.press("🧹 Clear");
    await t.press("🧹 Yes, clear it");
    expect(t.controls.at(-1)?.control).toEqual({ name: "fix", action: "clear" });
    expect(t.text()).toContain("🧹 <b>fix</b> starts a new conversation.");
    await t.press("🗑 End");
    expect(t.text()).toContain("Its folder <code>~/spawns/fix</code> stays");
    await t.press("🗑 Yes, end it");
    expect(t.controls.at(-1)?.control).toEqual({ name: "fix", action: "end" });
    // Back on the list, without it.
    expect(t.text()).toContain("🗑 <b>fix</b> ended");
    expect(t.buttons()).toEqual(["🟢 mac", "↻ Refresh", "✖️ Cancel"]);
  });

  it("picks a model from the runner's, the current one marked, and says why one is refused", async () => {
    const runner: FakeRunner = { link: linkOf("mac", 1), sessions: [own("mac"), spawned("fix")] };
    const t = setup([runner]);
    await t.open();
    await t.press("🟢 fix");
    await t.press("🧠 Model");
    expect(t.text()).toContain("🔒 <i>Codex: unavailable (not signed in)</i>");
    expect(t.buttons()).toEqual(["opus", "✓ sonnet", "⬅️ Back"]);
    expect(await t.press("✓ sonnet")).toBe("fix is on sonnet already");
    await t.press("opus");
    expect(t.controls.at(-1)?.control).toEqual({ name: "fix", action: "model", model: "opus" });
    expect(t.text()).toContain("🔀 <b>fix</b> switches to <code>opus</code>.");
    runner.refuse = "no provider offers opus here";
    await t.press("🧠 Model");
    await t.press("opus");
    expect(t.text()).toContain("⚠️ Not done: no provider offers opus here.");
  });

  it("names the runner on the buttons of sessions two runners share a name of", async () => {
    const t = setup([
      { link: linkOf("mac", 1), sessions: [own("main")] },
      { link: linkOf("linux", 2), sessions: [own("main")] },
    ]);
    await t.open();
    expect(t.buttons()).toEqual(["🟢 main · mac", "🟢 main · linux", "↻ Refresh", "✖️ Cancel"]);
  });
});

describe("spawnVerbPointer", () => {
  it("points /spawn's management words to /sessions, and leaves spawns alone", () => {
    expect(spawnVerbPointer("end fix-42")).toContain("send /sessions");
    expect(spawnVerbPointer("Stop")).toContain('takes no "stop"');
    expect(spawnVerbPointer("helper /w/x")).toBeUndefined();
    expect(spawnVerbPointer("")).toBeUndefined();
  });
});
