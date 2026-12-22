import { describe, expect, it, vi } from "vitest";
import type { ChoicePage, Resolved } from "../runner-sdk/index.js";
import type { SpawnResult, SpawnSpec } from "../shared/spawn.js";
import type { SpawnOptions, SpawnQuery, SpawnQueryEvent } from "../shared/spawn-query.js";
import { FormEngine, type FormMessage, type FormPort } from "./form-engine.js";
import { parseSpawnPrefill, type SpawnInput, type SpawnState, spawnForm } from "./spawn-form.js";
import { type FormRunnerLink, SpawnQueries } from "./spawn-query.js";

const OWNER = 7;
const CHAT = 7;

/** A fake runner: its link, and how it answers the form's queries. */
interface FakeRunner {
  link: FormRunnerLink;
  answer?: (query: SpawnQuery) => unknown;
  /** How long it takes to answer a list (ms). */
  slow?: number;
}

const options = (over: Partial<SpawnOptions> = {}): SpawnOptions => ({
  folder: "/home/zmij/work/own",
  root: "/home/zmij/work/spawns",
  lifetime: "persistent",
  roles: ["dev"],
  model: { name: "opus", provider: "anthropic" },
  models: [
    { provider: "anthropic", available: true, models: ["opus", "sonnet", "haiku"] },
    { provider: "codex", available: false, reason: "not signed in", models: ["gpt-x"] },
  ],
  kinds: [
    {
      extension: "github",
      kind: "worktree",
      label: "Worktree",
      about: "of o/r",
      default: true,
      scope: "github:o/r",
      options: [
        { id: "ongoing", label: "Ongoing work", about: "detached", takes: "none" },
        {
          id: "issue",
          label: "Issue",
          about: "a new branch",
          takes: "list",
          typed: { ask: "Type the issue's number", placeholder: "292" },
        },
        {
          id: "branch",
          label: "New branch",
          about: "from the default",
          takes: "text",
          typed: { ask: "Type the branch's name", placeholder: "feat/x" },
        },
        { id: "existing", label: "Existing worktree", about: "one", takes: "list", across: true },
      ],
    },
  ],
  ...over,
});

const linkOf = (name: string, connection: number, over: Partial<FormRunnerLink> = {}) => ({
  connection,
  hosted: `s-${name}`,
  identity: `id-${name}`,
  name,
  host: name === "mac" ? "macbook" : "linuxbox",
  user: "zmij",
  spawnProtocol: 4,
  owner: true,
  sessions: [name],
  extensions: ["github"],
  ...over,
});

/** What a runner with the GitHub part answers. */
function github(name: string, worktrees: { id: string; path: string; unavailable?: string }[]) {
  return (query: SpawnQuery): unknown => {
    if (query.what === "options") {
      return options();
    }
    if (query.what === "sessions") {
      return {
        items: [
          { id: "11111111-aaaa", label: "2026-12-15 14:02", detail: "fix the tests" },
          {
            id: "22222222-bbbb",
            label: "2026-12-14 09:00",
            detail: "the runner's",
            unavailable: `running in ${name}`,
          },
        ],
        more: false,
        total: 2,
      } satisfies ChoicePage;
    }
    if (query.what === "list") {
      if (query.option === "issue") {
        const all = Array.from({ length: 20 }, (_, index) => ({
          id: String(index + 1),
          label: `#${index + 1} issue <${index + 1}>`,
        }));
        return {
          items: all.slice(query.offset, query.offset + query.limit),
          more: query.offset + query.limit < all.length,
          total: all.length,
        } satisfies ChoicePage;
      }
      return {
        items: worktrees.slice(query.offset, query.offset + query.limit).map((tree) => ({
          id: tree.path,
          label: tree.id,
          path: tree.path,
          ...(tree.unavailable !== undefined && { unavailable: tree.unavailable }),
        })),
        more: false,
        total: worktrees.length,
      } satisfies ChoicePage;
    }
    if (query.what !== "resolve") {
      throw new Error(`unexpected query ${query.what}`);
    }
    const value = query.id ?? query.text ?? "";
    switch (query.option) {
      case "ongoing":
        return {
          spec: { option: "ongoing" },
          summary: `a new worktree on ${name}, detached`,
        } satisfies Resolved;
      case "issue": {
        if (!/^\d+$/.test(value)) {
          return { error: "type the issue's number" };
        }
        const branch = query.edit ?? `feat/${value}-thing`;
        return {
          spec: { option: "issue", number: Number(value), branch },
          summary: `a new worktree for issue #${value}, on ${branch}`,
          suggestName: `issue-${value}`,
          edit: { label: "Branch", value: branch, ask: "Type the branch", placeholder: branch },
        } satisfies Resolved;
      }
      case "branch":
        return { spec: { option: "branch", branch: value }, summary: `a new branch ${value}` };
      default:
        return {
          spec: { option: "existing", path: value },
          summary: `the worktree ${value}`,
          suggestName: value.split("/").at(-1) ?? "",
        } satisfies Resolved;
    }
  };
}

function setup(
  runners: FakeRunner[],
  spawn: (
    runner: string,
    spec: SpawnSpec,
  ) => Promise<
    { ok: true; spawn: SpawnResult } | { ok: false; reason: string; gone?: true }
  > = async () => ({ ok: false, reason: "not wired" }),
) {
  const queries: SpawnQueries = new SpawnQueries({
    write: (connection, event: SpawnQueryEvent) => {
      const runner = runners.find((candidate) => candidate.link.connection === connection);
      const wait = event.query.what === "list" ? (runner?.slow ?? 1) : 1;
      setTimeout(() => {
        if (runner?.answer === undefined) {
          return;
        }
        try {
          queries.answer(connection, event.request, { answer: runner.answer(event.query) });
        } catch (error) {
          queries.answer(connection, event.request, { error: (error as Error).message });
        }
      }, wait);
    },
    queryMs: 400,
    resolveMs: 200,
  });
  const messages = new Map<number, FormMessage>();
  const prompts: { id: number; text: string; placeholder: string }[] = [];
  const deleted: number[] = [];
  let nextMessage = 100;
  let nextDialog = 1;
  const dialogs = new Set<number>();
  const spawned: { runner: string; spec: SpawnSpec }[] = [];
  const port: FormPort = {
    ownerId: OWNER,
    send: async (_chat, _thread, message) => {
      const id = nextMessage++;
      messages.set(id, message);
      return id;
    },
    edit: async (_chat, id, message) => {
      messages.set(id, message);
    },
    prompt: async (_chat, _thread, text, placeholder) => {
      const id = nextMessage++;
      prompts.push({ id, text: text.text, placeholder });
      return id;
    },
    delete: async (_chat, id) => {
      deleted.push(id);
      messages.delete(id);
    },
    dialog: (_name, _chat, _thread, _prompt, id) => {
      if (id !== undefined && dialogs.has(id)) {
        return id;
      }
      const made = nextDialog++;
      dialogs.add(made);
      return made;
    },
    endDialog: (id) => {
      dialogs.delete(id);
    },
    removeButtons: async (_c, id) => {
      const message = messages.get(id);
      if (message !== undefined) {
        messages.set(id, { html: message.html });
      }
    },
    log: () => {},
  };
  const engine = new FormEngine<SpawnState, SpawnInput>(
    spawnForm({
      runners: (here) => ({
        runners: runners.map((runner) => runner.link),
        ...(here !== undefined && {
          here: `id-${here.identity}`,
        }),
      }),
      queries,
      spawn: async (runner, spec) => {
        spawned.push({ runner, spec });
        return spawn(runner, spec);
      },
      roles: () => [
        { name: "dev", holders: ["mac"] },
        { name: "review", holders: [] },
      ],
      host: "macbook",
      firstWaitMs: 100,
    }),
    port,
  );
  /** The newest message with buttons: the form as it shows now. */
  const form = (): FormMessage & { id: number } => {
    const ids = [...messages.keys()].sort((a, b) => b - a);
    for (const id of ids) {
      const message = messages.get(id) as FormMessage;
      if (message.rows !== undefined && message.rows.length > 0) {
        return { ...message, id };
      }
    }
    const last = ids[0] ?? 0;
    return { ...(messages.get(last) as FormMessage), id: last };
  };
  const text = (): string => form().html;
  const buttons = (): string[] => (form().rows ?? []).flat().map((button) => button.text);
  const press = async (label: string, from = OWNER): Promise<string | undefined> => {
    const button = (form().rows ?? []).flat().find((candidate) => candidate.text === label);
    if (button === undefined) {
      throw new Error(`no button ${label}: ${buttons().join(" | ")}`);
    }
    const pressed = engine.press(button.data, from);
    await engine.idle();
    return pressed.toast;
  };
  const type = async (value: string): Promise<void> => {
    await engine.answer(value);
    await engine.idle();
  };
  const open = async (input: SpawnInput): Promise<void> => {
    await engine.open({ chatId: CHAT, threadId: undefined, input });
    await engine.idle();
  };
  return {
    engine,
    open,
    press,
    type,
    text,
    buttons,
    form,
    prompts,
    deleted,
    dialogs,
    spawned,
    messages,
  };
}

const mac = (): FakeRunner => ({
  link: linkOf("mac", 1),
  answer: github("mac", [
    { id: "wt-a", path: "/Users/zmij/wt/a" },
    { id: "wt-b", path: "/Users/zmij/wt/b", unavailable: "in use by other" },
  ]),
});
const linux = (): FakeRunner => ({
  link: linkOf("linux", 2),
  answer: github("linux", [{ id: "wt-c", path: "/home/zmij/wt/c" }]),
});

describe("the /spawn form", () => {
  it("opens with every field's default from the only runner", async () => {
    const t = setup([mac()]);
    await t.open({ here: undefined });
    const shown = t.text();
    expect(shown).toContain("🖥 <b>Runner</b>: mac, on this machine (zmij)");
    expect(shown).toContain("📂 <b>Folder</b>: 🌿 a new worktree on mac, detached");
    expect(shown).toContain("🧵 <b>Session</b>: 🆕 fresh");
    expect(shown).toContain(
      "persistent: back after every restart, until you end it (the runner's default)",
    );
    expect(shown).toContain("🎭 <b>Roles</b>: <code>dev</code> (the runner's)");
    expect(shown).toContain("💬 <b>First message</b>: none: it starts idle");
    expect(shown).toContain("🏷 <b>Name</b>: <code>mac-2</code>");
    expect(shown).toContain("🧠 <b>Model</b>: <code>opus</code> (the runner's)");
    expect(t.buttons()).toEqual([
      "🖥 Runner",
      "📂 Folder",
      "🔒 🧵 Session",
      "⏳ Lifetime",
      "🎭 Roles",
      "💬 Message",
      "🏷 Name",
      "🧠 Model",
      "🚀 Spawn",
      "✖️ Cancel",
    ]);
    // A new folder has no conversations: the session field says why.
    expect(await t.press("🔒 🧵 Session")).toMatch(/no earlier conversations/);
  });

  it("takes picks from each picker and spawns with them", async () => {
    const t = setup([mac()], async (_runner, spec) => ({
      ok: true,
      spawn: {
        name: spec.name ?? "",
        folder: "/home/zmij/work/own",
        lifetime: spec.lifetime ?? "persistent",
        runner: "mac",
      },
    }));
    await t.open({ here: undefined });
    await t.press("📂 Folder");
    expect(t.text()).toContain("Where does it run?");
    await t.press("🔗 Runner's");
    expect(t.text()).toContain("the runner's own, <code>~/work/own</code>");
    // The runner's folder has earlier conversations: the running one is locked.
    await t.press("🧵 Session");
    expect(t.buttons()).toContain("🔒 2026-12-14 09:00");
    expect(await t.press("🔒 2026-12-14 09:00")).toBe("running in mac");
    await t.press("🧵 2026-12-15 14:02");
    expect(t.text()).toContain("continues the conversation of 2026-12-15 14:02");
    await t.press("⏳ Lifetime");
    await t.press("⏳ Transient");
    expect(t.text()).toContain("⏳ transient");
    await t.press("🎭 Roles");
    await t.press("☑ dev");
    await t.press("☐ review");
    expect(t.text()).toContain("☑ <b>review</b>");
    await t.press("✅ Done");
    expect(t.text()).toContain("🎭 <b>Roles</b>: <code>review</code>");
    await t.press("🧠 Model");
    await t.press("📋 Other…");
    await t.press("sonnet");
    expect(t.text()).toContain("🧠 <b>Model</b>: <code>sonnet</code>");
    await t.press("🏷 Name");
    await t.press("💡 mac-2");
    await t.press("🚀 Spawn");
    expect(t.spawned).toEqual([
      {
        runner: "id-mac",
        spec: {
          folder: { kind: "same" },
          name: "mac-2",
          roles: ["review"],
          lifetime: "transient",
          model: "sonnet",
          resume: "11111111-aaaa",
        },
      },
    ]);
    expect(t.text()).toMatch(/^✅ Spawned <b>mac-2<\/b> \(transient\)/);
    // Done: its buttons are out of date.
    expect(t.engine.press("spawn:1:1:0", OWNER).toast).toMatch(/out of date/);
  });

  it("asks typed fields through a prompt, asks again with the reason, and brings the form back", async () => {
    const t = setup([mac()]);
    await t.open({ here: undefined });
    const first = t.form().id;
    await t.press("🏷 Name");
    await t.press("✍️ Another…");
    expect(t.prompts.at(-1)?.text).toContain("Its name?");
    expect(t.dialogs.size).toBe(1);
    expect(t.messages.get(first)?.html).toContain("The form comes back after your answer below.");
    await t.type("Not A Name");
    expect(t.prompts.at(-1)?.text).toMatch(/^⚠️ Not A Name isn't a name/);
    await t.type("mac");
    expect(t.prompts.at(-1)?.text).toMatch(/already runs mac/);
    await t.type("helper");
    expect(t.dialogs.size).toBe(0);
    expect(t.deleted).toContain(first);
    expect(t.form().id).toBeGreaterThan(first);
    expect(t.text()).toContain("🏷 <b>Name</b>: <code>helper</code>");
    // A first message: the name stays, typed.
    await t.press("💬 Message");
    await t.press("✍️ Write…");
    await t.type("Look at the flaky test");
    expect(t.text()).toContain("“Look at the flaky test”");
    expect(t.text()).toContain("<code>helper</code>");
    // /cancel (the dialogue ends): the form as it was.
    await t.press("📂 Folder");
    await t.press("✍️ A path…");
    expect(t.prompts.at(-1)?.text).toContain("An absolute path on this machine (zmij)");
    const dialog = [...t.dialogs][0] as number;
    await t.engine.dialogEnded(dialog, "cancelled");
    await t.engine.idle();
    expect(t.text()).toContain("🌿 a new worktree on mac");
  });

  it("resolves a typed option value and lets the folder's branch be edited", async () => {
    const t = setup([mac()]);
    await t.open({ here: undefined });
    await t.press("📂 Folder");
    await t.press("🌿 Worktree…");
    await t.press("Issue…");
    await t.press("✍️ Type…");
    await t.type("abc");
    expect(t.prompts.at(-1)?.text).toMatch(/^⚠️ type the issue's number/);
    await t.type("292");
    expect(t.text()).toContain("a new worktree for issue #292, on feat/292-thing");
    expect(t.text()).toContain("<code>issue-292</code>");
    await t.press("✏️ Branch…");
    await t.type("fix/292-other");
    expect(t.text()).toContain("on fix/292-other");
  });

  it("pages a long list, escapes what runners send, and goes back and cancels", async () => {
    const t = setup([mac()]);
    await t.open({ here: undefined });
    await t.press("📂 Folder");
    await t.press("🌿 Worktree…");
    await t.press("Issue…");
    expect(t.text()).toContain("#1 issue &lt;1&gt;");
    expect(t.buttons()).toContain("1/3");
    await t.press("›");
    expect(t.text()).toContain("#9 issue");
    expect(t.buttons()).toContain("2/3");
    expect(await t.press("2/3")).toBe("Page 2 of 3");
    await t.press("‹");
    expect(t.buttons()).toContain("1/3");
    await t.press("#3 issue <3>");
    expect(t.text()).toContain("issue #3");
    // Back walks up the pickers.
    await t.press("📂 Folder");
    await t.press("🌿 Worktree…");
    expect(t.text()).toContain("Worktree: for what?");
    await t.press("⬅️ Back");
    expect(t.text()).toContain("Where does it run?");
    await t.press("⬅️ Back");
    expect(t.text()).toContain("Spawn a session");
    await t.press("✖️ Cancel");
    expect(t.text()).toBe("🧙 Spawn cancelled: nothing was created.");
    expect(t.spawned).toEqual([]);
  });

  it("shows another user's untrusted runner locked, and an older runner's limits", async () => {
    const stranger: FakeRunner = { link: linkOf("guest", 3, { owner: false, user: "guest" }) };
    const old: FakeRunner = { link: linkOf("old", 4, { spawnProtocol: 1, extensions: [] }) };
    const t = setup([mac(), stranger, old]);
    await t.open({ here: undefined });
    expect(t.text()).toContain("More than one runner is attached");
    expect(t.buttons()).toEqual(["🖥 Runner", "🚀 Spawn", "✖️ Cancel"]);
    await t.press("🚀 Spawn");
    expect(t.text()).toContain("⚠️ Pick the runner first.");
    await t.press("🖥 Runner");
    expect(t.buttons()).toContain("🔒 guest");
    expect(await t.press("🔒 guest")).toMatch(/does not trust/);
    await t.press("old");
    expect(t.text()).toContain("📁 a new folder under the runner's spawn root");
    expect(await t.press("🔒 🧠 Model")).toMatch(/older/);
    expect(t.text()).toContain("🏷 <b>Name</b>: <code>old-2</code>");
  });

  it("changes the target when another runner's worktree is picked", async () => {
    const t = setup([mac(), linux()]);
    await t.open({ here: { identity: "mac", threadId: 5 } });
    await t.press("📂 Folder");
    await t.press("🌿 Worktree…");
    await t.press("Existing worktree…");
    const shown = t.text();
    expect(shown).toContain("• <b>wt-a</b> · mac");
    expect(shown).toContain("🔒 <b>wt-b</b> · mac (in use by other)");
    expect(shown).toContain("<b>wt-c</b> · linux");
    expect(t.buttons()).toContain("🔒 wt-b");
    await t.press("wt-c");
    const form = t.text();
    expect(form).toContain("🖥 <b>Runner</b>: linux, on linuxbox (zmij)");
    expect(form).toContain("the worktree /home/zmij/wt/c");
    expect(form).toContain("⚠️ Runner changed to linux: the folder is on linuxbox (zmij).");
    expect(form).toContain("<code>c</code>");
  });

  it("shows a slow runner's part of a merged list when it comes", async () => {
    const t = setup([mac(), { ...linux(), slow: 200 }]);
    await t.open({ here: { identity: "mac", threadId: 5 } });
    await t.press("📂 Folder");
    await t.press("🌿 Worktree…");
    await t.press("Existing worktree…");
    expect(t.text()).toContain("<i>linux: still listing…</i>");
    expect(t.text()).not.toContain("wt-c");
    await vi.waitFor(() => expect(t.text()).toContain("<b>wt-c</b> · linux"));
    expect(t.text()).not.toContain("still listing");
  });

  it("offers only the models the runner reports, an unavailable provider locked", async () => {
    const t = setup([mac()]);
    await t.open({ here: undefined });
    await t.press("🧠 Model");
    await t.press("📋 Other…");
    expect(t.text()).toContain("🔒 <i>codex: unavailable (not signed in)</i>");
    expect(t.buttons()).toEqual(["opus", "sonnet", "haiku", "⬅️ Back"]);
    await t.press("opus");
    expect(t.text()).toContain("<code>opus</code> (the runner's)");
  });

  it("says preparing the worktree, then the outcome; a refusal brings the form back", async () => {
    let answer: { ok: true; spawn: SpawnResult } | { ok: false; reason: string } = {
      ok: false,
      reason: "mac-2 is running already",
    };
    let release: () => void = () => {};
    const t = setup([mac()], async () => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return answer;
    });
    await t.open({ here: undefined });
    const pressing = t.press("🚀 Spawn");
    await vi.waitFor(() =>
      expect(t.text()).toBe("🚀 Spawning <b>mac-2</b> on mac: preparing the worktree…"),
    );
    release();
    await pressing;
    expect(t.text()).toContain("⚠️ Not spawned: mac-2 is running already.");
    expect(t.buttons()).toContain("🚀 Spawn");
    answer = {
      ok: true,
      spawn: {
        name: "mac-2",
        folder: "/home/zmij/w/mac-2",
        lifetime: "persistent",
        runner: "mac",
        label: "worktree, detached",
      },
    };
    const again = t.press("🚀 Spawn");
    await vi.waitFor(() => expect(t.text()).toContain("preparing the worktree"));
    release();
    await again;
    expect(t.text()).toBe(
      "✅ Spawned <b>mac-2</b> (persistent) in <code>~/w/mac-2</code> (worktree, detached), run by mac's runner. It answers in its own topic.",
    );
  });

  it("spawns a clear /spawn <name> [folder] at once, after the lifetime", async () => {
    const t = setup([mac()], async (_runner, spec) => ({
      ok: true,
      spawn: {
        name: spec.name ?? "",
        folder: "/x",
        lifetime: spec.lifetime ?? "persistent",
        runner: "mac",
      },
    }));
    await t.open({
      here: undefined,
      prefill: parseSpawnPrefill("helper /work/x\nFix CI.") as never,
    });
    expect(t.text()).toContain(
      "🧙 Spawn <b>helper</b> in <code>/work/x</code>, run by mac's runner.",
    );
    expect(t.buttons()).toEqual(["♾️ Persistent (default)", "⏳ Transient", "📝 More…", "✖️ Cancel"]);
    await t.press("⏳ Transient");
    expect(t.spawned.at(-1)?.spec).toEqual({
      folder: { kind: "path", path: "/work/x" },
      name: "helper",
      message: "Fix CI.",
      lifetime: "transient",
    });
  });

  it("opens the form pre-filled when the request is unclear", async () => {
    const t = setup([mac()]);
    await t.open({ here: undefined, prefill: parseSpawnPrefill("helper work/x") as never });
    expect(t.text()).toContain("⚠️ work/x isn't a folder the runner takes");
    expect(t.text()).toContain("<code>helper</code>");
    // A taken name: the form, with the runner's reason.
    await t.open({ here: undefined, prefill: parseSpawnPrefill("mac .") as never });
    expect(t.text()).toContain("⚠️ mac's runner already runs mac: pick another name.");
    expect(t.text()).toContain("the runner's own");
    // More than one runner: the form, asking for one, with the rest kept.
    const two = setup([mac(), linux()]);
    await two.open({ here: undefined, prefill: parseSpawnPrefill("helper .") as never });
    expect(two.text()).toContain("More than one runner is attached");
    await two.press("🖥 Runner");
    await two.press("linux");
    expect(two.text()).toContain("<code>helper</code>");
    expect(two.text()).toContain("the runner's own, <code>~/work/own</code>");
  });
});

describe("parseSpawnPrefill", () => {
  it("reads a name, a folder and a first message, with notes on what is unclear", () => {
    expect(parseSpawnPrefill("")).toBeUndefined();
    expect(parseSpawnPrefill("helper")).toEqual({ name: "helper", notes: [] });
    expect(parseSpawnPrefill("helper .")).toEqual({
      name: "helper",
      folder: { kind: "same" },
      notes: [],
    });
    expect(parseSpawnPrefill("helper /w/x\n  Fix CI.\nThen tell me.")).toEqual({
      name: "helper",
      folder: { kind: "path", path: "/w/x" },
      message: "Fix CI.\nThen tell me.",
      notes: [],
    });
    expect(parseSpawnPrefill("Helper")?.notes[0]).toMatch(/isn't a name/);
    expect(parseSpawnPrefill("helper ~/x")?.notes[0]).toMatch(/isn't a folder/);
    expect(parseSpawnPrefill("helper /a/../b")?.notes[0]).toMatch(/isn't a folder/);
    expect(parseSpawnPrefill("a b c")?.notes[0]).toMatch(/a name and a folder/);
    expect(parseSpawnPrefill(`h\n${"x".repeat(16_001)}`)?.notes[0]).toMatch(/16000/);
  });
});
