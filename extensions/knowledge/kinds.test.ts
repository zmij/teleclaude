import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import {
  type Caller,
  type ExtensionLog,
  type ExtensionStorage,
  type SettingEdit,
  SettingsRefusal,
  type ToolResult,
} from "../../src/extension-sdk/index.js";
import { type KnowledgeConfig, parseKnowledgeSection } from "./config.js";
import { Registry } from "./core/registry.js";
import { renameKinds } from "./kinds.js";
import { Knowledge } from "./knowledge.js";
import { WatchStore } from "./watches.js";

type Section = Record<string, unknown>;

const section = (): Section => ({
  projects: {
    default: {
      kinds: {
        bug: { description: "Something broken", lifetime: "judged", "max-age": "90d" },
        "app-defect": { description: "An app misbehaving", lifetime: "until-closed" },
        defect: { description: "Anything broken", lifetime: "until-superseded" },
        subject: { description: "An area someone works in", lifetime: "judged" },
      },
      watches: {
        breakage: { role: "dev", text: "crashes", kinds: ["bug", "subject"] },
        other: { role: "dev", text: "release notes" },
      },
    },
    family: {
      chats: [-1002],
      kinds: { bug: { description: "Something broken", lifetime: "judged" } },
    },
  },
});

function memoryStorage(): ExtensionStorage {
  const map = new Map<string, unknown>();
  return {
    get: (key) => map.get(key),
    set: (key, value) => map.set(key, value),
    delete: (key) => map.delete(key),
    keys: (prefix = "") => [...map.keys()].filter((key) => key.startsWith(prefix)).sort(),
  };
}

const settingsCaller: Caller = {
  identity: "dev-1",
  name: "dev",
  roles: ["dev"],
  settings: true,
  maySendTo: () => true,
};

/** Applies an edit to a plain section, as the settings API does to the file. */
function apply(target: Section, edit: SettingEdit): void {
  let node = target;
  for (const key of edit.path.slice(0, -1)) {
    node[key] ??= {};
    node = node[key] as Section;
  }
  const last = edit.path[edit.path.length - 1] as string;
  if (edit.value === undefined) {
    delete node[last];
  } else {
    node[last] = structuredClone(edit.value);
  }
}

function harness(options: { refuse?: boolean; initial?: Section } = {}) {
  const db = new DatabaseSync(":memory:");
  const registry = new Registry(db);
  const log: ExtensionLog = { debug: () => {}, info: () => {}, warn: () => {} };
  const watchStore = new WatchStore(db, log);
  const storage = memoryStorage();
  let raw = options.initial ?? section();
  let config: KnowledgeConfig = parseKnowledgeSection(raw, { where: "extensions.knowledge" });
  const edits: SettingEdit[][] = [];
  const knowledge = new Knowledge({
    registry,
    config: () => config,
    ask: async () => ({ data: {} }),
    storage,
    ownerId: 1,
    owner: async () => [1],
    send: async () => [2],
    edit: async () => {},
    history: () => [],
    button: (text, data) => ({ text, data }),
    writeKind: async () => ({ files: [], backups: [] }),
    watchStore,
    now: () => 1_000_000,
    setTimer: () => ({ cancel: () => {} }),
    log,
  });
  const run = (input: Record<string, unknown>): Promise<ToolResult> =>
    renameKinds(
      {
        config: () => config,
        vocabulary: (project) => knowledge.vocabulary(project),
        registry,
        watchStore,
        storage,
        edit: async (_caller, list) => {
          if (options.refuse) {
            throw new SettingsRefusal("the bot's config is managed");
          }
          edits.push([...list]);
          const next = structuredClone(raw);
          for (const entry of list) {
            apply(next, entry);
          }
          // Checked by the parser, then the config reloaded (what onConfigChanged does).
          config = parseKnowledgeSection(next, { where: "extensions.knowledge" });
          raw = next;
          return {
            files: ["/settings.yaml"],
            backups: ["/settings.yaml.bak"],
            reload: { unchanged: false, applied: ["extensions.knowledge"], restart: [] },
          };
        },
        log,
      },
      input,
      settingsCaller,
    );
  const add = (kind: string, text: string, project = "default") =>
    registry.add({
      project,
      conversation: "chat:1/0",
      origin: "extracted",
      concern: { kind, text },
      at: 1000,
    });
  return {
    registry,
    watchStore,
    storage,
    knowledge,
    edits,
    run,
    add,
    raw: () => raw,
    config: () => config,
  };
}

const project = (raw: Section, name = "default") =>
  (raw.projects as Record<string, Section>)[name] as Section;

describe("knowledge_kinds_rename", () => {
  it("merges kinds into an existing one, carrying concerns and watches", async () => {
    const h = harness();
    const crash = h.add("bug", "A crash on start");
    const typo = h.add("bug", "A typo in the help");
    h.registry.end(typo.id, "fixed", 2000);
    const app = h.add("app-defect", "The app forgets the language");
    const other = h.add("bug", "Another project's bug", "family");
    h.watchStore.put({
      identity: "s1",
      name: "mine",
      project: "default",
      query: { text: "crash", kinds: ["app-defect", "defect"] },
      on: new Set(["new"]),
      owner: false,
      created: 5,
    });

    const result = await h.run({
      project: "default",
      from: ["bug", "app-defect"],
      to: "defect",
    });
    expect(result.error).toBeUndefined();
    expect(result.text).toContain("Moved bug, app-defect to defect in project default.");
    expect(result.text).toContain("- bug: 1 live, 1 ended, 2 in all");
    expect(result.text).toContain("- app-defect: 1 live, 0 ended, 1 in all");
    expect(result.text).toContain("bug, app-defect removed; defect kept as it is");
    expect(result.text).toContain("Session watches updated: mine (s1)");
    expect(result.text).toContain("Config watches updated: breakage");

    // The vocabulary: the from kinds gone, defect as it was.
    const kinds = project(h.raw()).kinds as Section;
    expect(Object.keys(kinds).sort()).toEqual(["defect", "subject"]);
    expect(h.config().projects.get("default")?.kinds.get("defect")?.lifetime.type).toBe(
      "until-superseded",
    );
    // The concerns, ended ones too; other projects untouched.
    expect(h.registry.get(crash.id)?.concern.kind).toBe("defect");
    expect(h.registry.get(typo.id)?.concern.kind).toBe("defect");
    expect(h.registry.get(app.id)?.concern.kind).toBe("defect");
    expect(h.registry.get(other.id)?.concern.kind).toBe("bug");
    // The watches: the session's at once, the config's in the same edit.
    expect(h.watchStore.ofSession("s1")[0]?.query.kinds).toEqual(["defect"]);
    expect(h.watchStore.ofSession("s1")[0]?.created).toBe(5);
    expect(h.edits).toHaveLength(1);
    expect(h.config().projects.get("default")?.watches.get("breakage")?.query.kinds).toEqual([
      "defect",
      "subject",
    ]);
    expect(h.knowledge.vocabulary("default").has("bug")).toBe(false);
  });

  it("renames a kind, the new one taking its config", async () => {
    const h = harness();
    const crash = h.add("bug", "A crash on start");
    const result = await h.run({ project: "default", from: "bug", to: "fault" });
    expect(result.error).toBeUndefined();
    expect(result.text).toContain("fault added with bug's config (lifetime judged, max-age 90d)");
    expect((project(h.raw()).kinds as Section).fault).toEqual({
      description: "Something broken",
      lifetime: "judged",
      "max-age": "90d",
    });
    expect(h.knowledge.vocabulary("default").get("fault")?.maxAge?.text).toBe("90d");
    expect(h.registry.get(crash.id)?.concern.kind).toBe("fault");
  });

  it("changes nothing on a dry run, and reports what it would do", async () => {
    const h = harness();
    const crash = h.add("bug", "A crash on start");
    h.add("bug", "Old", "default");
    const result = await h.run({
      project: "default",
      from: ["bug", "app-defect"],
      to: "defect",
      dry_run: true,
    });
    expect(result.error).toBeUndefined();
    expect(result.text).toContain("Would move bug, app-defect to defect");
    expect(result.text).toContain("(dry run: nothing changed)");
    expect(result.text).toContain("- bug: 2 live, 0 ended, 2 in all");
    expect(result.text).toContain("Config watches to update in the same edit: breakage.");
    expect(h.edits).toHaveLength(0);
    expect(h.registry.get(crash.id)?.concern.kind).toBe("bug");
    expect(Object.keys(project(h.raw()).kinds as Section)).toContain("bug");
  });

  it("rescues the concerns of a kind the vocabulary no longer has", async () => {
    const h = harness();
    const orphan = h.add("code-defect", "A flaky test");
    const result = await h.run({ project: "default", from: ["code-defect"], to: "defect" });
    expect(result.error).toBeUndefined();
    expect(result.text).toContain("- code-defect (not in the vocabulary: orphaned): 1 live");
    expect(h.registry.get(orphan.id)?.concern.kind).toBe("defect");
    // Nothing in the settings needed writing.
    expect(h.edits).toHaveLength(0);
  });

  it("refuses what it can't do", async () => {
    const h = harness();
    h.add("orphan", "An orphaned concern");
    const refusals: [Record<string, unknown>, RegExp][] = [
      [{ project: "nope", from: ["bug"], to: "defect" }, /project must be one of/],
      [{ project: "default", from: [], to: "defect" }, /from must name one or more kinds/],
      [{ project: "default", from: ["Bug!"], to: "defect" }, /not a kind's name/],
      [{ project: "default", from: ["bug"], to: "Defect" }, /to must be a kind's name/],
      [{ project: "default", from: ["bug", "defect"], to: "defect" }, /leave it out/],
      [{ project: "default", from: ["bgu"], to: "defect" }, /has no kind bgu/],
      [{ project: "default", from: ["bug"], to: "defect", extra: 1 }, /unknown field/],
      [{ project: "default", from: ["bug"], to: "defect", dry_run: "yes" }, /dry_run/],
      [
        { project: "default", from: ["bug", "app-defect"], to: "fault" },
        /define fault first, or name the one whose config it takes with config_from/,
      ],
      [{ project: "default", from: ["orphan"], to: "fault" }, /define fault first/],
      [{ project: "default", from: ["bug"], to: "defect", config_from: "bug" }, /keeps its config/],
      [
        { project: "default", from: ["bug", "orphan"], to: "fault", config_from: "orphan" },
        /config_from must be one of the from kinds in the vocabulary: bug/,
      ],
    ];
    for (const [input, problem] of refusals) {
      const result = await h.run(input);
      expect(result.error, JSON.stringify(input)).toBe(true);
      expect(result.text).toMatch(problem);
    }
    expect(h.edits).toHaveLength(0);
  });

  it("takes the config of the from kind config_from names", async () => {
    const h = harness();
    const result = await h.run({
      project: "default",
      from: ["bug", "app-defect"],
      to: "fault",
      config_from: "app-defect",
    });
    expect(result.error).toBeUndefined();
    expect(h.config().projects.get("default")?.kinds.get("fault")?.lifetime.type).toBe(
      "until-closed",
    );
  });

  it("changes nothing when the settings can't be written", async () => {
    const h = harness({ refuse: true });
    const crash = h.add("bug", "A crash on start");
    const result = await h.run({ project: "default", from: ["bug"], to: "defect" });
    expect(result.error).toBe(true);
    expect(result.text).toContain("Not changed: the settings could not be written");
    expect(h.registry.get(crash.id)?.concern.kind).toBe("bug");
  });

  it("moves a kind the extension keeps, where the settings can't be written", async () => {
    const h = harness({ refuse: true });
    h.storage.set("adopted:default:chore", { description: "A small task", lifetime: "30d" });
    const chore = h.add("chore", "Water the plants");
    const result = await h.run({ project: "default", from: ["chore"], to: "task" });
    expect(result.error).toBeUndefined();
    expect(result.text).toContain("task is kept by the extension");
    expect(h.storage.get("adopted:default:chore")).toBeUndefined();
    expect(h.knowledge.vocabulary("default").get("task")?.lifetime).toEqual({
      type: "age",
      ms: 30 * 24 * 60 * 60 * 1000,
    });
    expect(h.registry.get(chore.id)?.concern.kind).toBe("task");
  });
});
