import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { FormEngine, type FormMessage, type FormPort } from "../../src/switchboard/form-engine.js";
import { parseKnowledgeSection } from "./config.js";
import type { Party } from "./core/model.js";
import { Registry } from "./core/registry.js";
import {
  type ConcernsInput,
  type ConcernsState,
  concernsDialogue,
  messageRef,
} from "./dialogue.js";

const OWNER = 100;
const DAY = 24 * 60 * 60 * 1000;
const NOW = 400 * DAY;

const SECTION = {
  projects: {
    default: {
      kinds: {
        subject: { description: "An area someone works in", lifetime: "judged", "max-age": "90d" },
        risk: { description: "A possible problem", lifetime: "300d" },
      },
    },
    family: { chats: [-2002], kinds: {} },
  },
};

const alice: Party = { kind: "person", id: "1", name: "Alice" };
const bob: Party = { kind: "person", id: "2", name: "Bob" };
const helper: Party = { kind: "session", id: "s-1", name: "helper" };

function setup(
  section: unknown = SECTION,
  spamPage?: (project: string) => string | undefined,
  spamPast?: { offered: (project: string) => boolean; run: () => Promise<string> },
) {
  const registry = new Registry(new DatabaseSync(":memory:"));
  const config = parseKnowledgeSection(section, { where: "extensions.knowledge" });
  const logged: { event: string; fields?: Record<string, unknown> }[] = [];
  const swept: string[] = [];
  const messages = new Map<number, FormMessage>();
  let next = 500;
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
    log: (line) => {
      throw new Error(line);
    },
  };
  const engine = new FormEngine<ConcernsState, ConcernsInput>(
    concernsDialogue({
      registry,
      projects: () => [...config.projects.keys()],
      vocabulary: (project) => config.projects.get(project)?.kinds ?? new Map(),
      partyName: (party) =>
        party.kind === "session" ? `session ${party.name ?? party.id}` : (party.name ?? party.id),
      where: () => "a chat",
      sweep: (project) => void swept.push(project),
      ...(spamPage !== undefined && { spamPage }),
      ...(spamPast !== undefined && { spamPast }),
      now: () => NOW,
      log: {
        debug: (event, _text, fields) =>
          void logged.push({ event, ...(fields !== undefined && { fields }) }),
        info: (event, _text, fields) =>
          void logged.push({ event, ...(fields !== undefined && { fields }) }),
        warn: (event) => void logged.push({ event }),
      },
    }),
    port,
  );
  const form = (): FormMessage => messages.get(Math.max(...messages.keys())) as FormMessage;
  const text = (): string => form().html;
  const buttons = (): string[] => (form().rows ?? []).flat().map((button) => button.text);
  const press = async (label: string): Promise<string | undefined> => {
    const button = (form().rows ?? []).flat().find((candidate) => candidate.text === label);
    if (button === undefined) {
      throw new Error(`no button ${label}: ${buttons().join(" | ")}`);
    }
    expect(Buffer.byteLength(button.data ?? "")).toBeLessThanOrEqual(64);
    const pressed = engine.press(button.data, OWNER);
    await engine.idle();
    return pressed.toast;
  };
  const open = async (input: ConcernsInput = {}): Promise<void> => {
    await engine.open({ chatId: OWNER, threadId: undefined, input });
    await engine.idle();
  };
  const add = (
    text: string,
    kind: string,
    daysAgo: number,
    parties: Party[] = [],
    more: { project?: string; messages?: string[]; firstDaysAgo?: number } = {},
  ) => {
    const record = registry.add({
      project: more.project ?? "default",
      conversation: "chat:-1001:0",
      origin: "extracted",
      concern: { kind, text },
      parties,
      messages: more.messages ?? [],
      at: NOW - (more.firstDaysAgo ?? daysAgo) * DAY,
    });
    registry.touch(record.id, { at: NOW - daysAgo * DAY });
    return record;
  };
  return { registry, open, press, text, buttons, form, add, logged, swept, engine };
}

describe("the /concerns dialogue", () => {
  it("asks for the project first when there are several, then lists it", async () => {
    const d = setup();
    d.add("Flaky upload test", "risk", 1);
    d.add("Holiday plans", "subject", 2, [], { project: "family" });
    await d.open();
    expect(d.text()).toContain("Pick a project");
    expect(d.buttons()).toEqual(["default (1)", "family (1)", "✖️ Close"]);
    await d.press("default (1)");
    expect(d.text()).toContain("project <b>default</b>");
    expect(d.text()).toContain("Flaky upload test");
    expect(d.text()).not.toContain("Holiday plans");
    expect(d.swept).toContain("default");
    // The project button switches, and the filters start again.
    await d.press("🏷 Kind: all");
    await d.press("risk (1)");
    await d.press("📁 default");
    await d.press("family (1)");
    expect(d.text()).toContain("project <b>family</b>");
    expect(d.text()).toContain("Kind: all");
    expect(d.text()).toContain("Holiday plans");
    expect(d.logged.find((entry) => entry.event === "knowledge.dialogue_opened")).toMatchObject({
      fields: { named: false, projects: 2 },
    });
  });

  it("skips the pick when the command named the project or there is only one, and refuses an unknown one", async () => {
    const d = setup();
    d.add("Flaky upload test", "risk", 1);
    await d.open({ project: "default" });
    expect(d.text()).toContain("project <b>default</b>");
    expect(d.buttons()).toContain("📁 default");
    await d.open({ project: "nope" });
    expect(d.text()).toContain("There is no project nope");

    const single = setup({ projects: { default: { kinds: {} } } });
    single.add("Only one", "note", 1, [], { project: "default" });
    await single.open();
    expect(single.text()).toContain("project <b>default</b>");
    expect(single.buttons()).not.toContain("📁 default");
  });

  it("lists the latest seen first and pages through", async () => {
    const d = setup();
    for (let index = 1; index <= 10; index += 1) {
      d.add(`Concern ${index}`, "subject", index);
    }
    await d.open({ project: "default" });
    expect(d.text()).toContain("10 live, the latest seen first");
    expect(d.text()).toMatch(
      /<b>1\.<\/b> <code>\d{4}-\d\d-\d\d<\/code> <b>subject<\/b>: Concern 1\n/,
    );
    expect(d.text()).toContain("<b>8.</b>");
    expect(d.text()).not.toContain("Concern 9");
    expect(d.buttons().slice(0, 8)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8"]);
    expect(d.buttons()).toContain("1/2");
    await d.press("›");
    expect(d.text()).toContain("<b>9.</b>");
    expect(d.text()).toContain("Concern 10");
    expect(d.text()).not.toContain("Concern 8");
    expect(d.buttons()).toContain("2/2");
    await d.press("‹");
    expect(d.text()).toContain("Concern 1\n");
  });

  it("filters by age, kind and party, together", async () => {
    const d = setup();
    d.add("Recent risk with Alice", "risk", 2, [alice]);
    d.add("Older risk with Bob", "risk", 20, [bob]);
    d.add("Old subject with Alice", "subject", 60, [alice]);
    d.add("Ancient subject", "subject", 200);
    await d.open({ project: "default" });
    expect(d.text()).toContain("4 live");
    expect(d.buttons()).toContain("✓ all");

    await d.press("30d");
    expect(d.text()).toContain("Seen: the last 30 days");
    expect(d.text()).toContain("2 live");
    expect(d.buttons()).toContain("✓ 30d");

    await d.press("🏷 Kind: all");
    // The kinds under the other filters, with their counts.
    expect(d.buttons()).toEqual(["✓ All kinds", "risk (2)", "⬅️ Back"]);
    await d.press("⬅️ Back");
    await d.press("all");
    await d.press("🏷 Kind: all");
    expect(d.buttons()).toEqual(["✓ All kinds", "risk (2)", "subject (2)", "⬅️ Back"]);
    await d.press("subject (2)");
    expect(d.text()).toContain("Kind: <b>subject</b>");
    expect(d.text()).toContain("2 live");

    await d.press("👥 Parties");
    expect(d.text()).toContain("Parties</b> · project <b>default</b>");
    expect(d.text()).toContain("Kind: <b>subject</b>");
    expect(d.text()).toContain("<b>1.</b> Alice: 1 live");
    await d.press("1");
    expect(d.text()).toContain("Party: <b>Alice</b>");
    expect(d.text()).toContain("1 live");
    expect(d.text()).toContain("Old subject with Alice");
    expect(d.buttons()).toContain("👥 Alice");

    await d.press("7d");
    expect(d.text()).toContain("<i>None live with these filters.</i>");
    // The debug lines name the view and whether filters are on, never a party.
    const view = d.logged.filter((entry) => entry.event === "knowledge.dialogue_view").at(-1);
    expect(view?.fields).toEqual({ view: "list", page: 0, kind: true, age: "7d", party: true });
  });

  it("lists the parties with their live counts, the most recent first, and clears the filter", async () => {
    const d = setup();
    d.add("One", "risk", 30, [alice]);
    d.add("Two", "risk", 10, [alice, helper]);
    d.add("Three", "subject", 5, [bob]);
    const ended = d.add("Four", "subject", 1, [alice]);
    d.registry.end(ended.id, "done", NOW);
    await d.open({ project: "default" });
    await d.press("👥 Parties");
    const lines = d
      .text()
      .split("\n")
      .filter((line) => /^<b>\d+\.<\/b>/.test(line));
    expect(lines).toEqual([
      expect.stringMatching(/^<b>1\.<\/b> Bob: 1 live, last seen/),
      expect.stringMatching(/^<b>2\.<\/b> Alice: 2 live, last seen/),
      expect.stringMatching(/^<b>3\.<\/b> session helper: 1 live, last seen/),
    ]);
    expect(d.buttons()).toEqual(["1", "2", "3", "✓ All parties", "⬅️ Back"]);
    await d.press("2");
    expect(d.text()).toContain("2 live");
    expect(d.text()).not.toContain("Three");
    await d.press("👥 Alice");
    await d.press("All parties");
    expect(d.text()).toContain("Party: all");
    expect(d.text()).toContain("3 live");
  });

  it("pages the parties", async () => {
    const d = setup();
    for (let index = 1; index <= 9; index += 1) {
      d.add(`Concern ${index}`, "risk", index, [
        { kind: "person", id: `${index}`, name: `P${index}` },
      ]);
    }
    await d.open({ project: "default" });
    await d.press("👥 Parties");
    expect(d.text()).toContain("<b>8.</b> P8");
    expect(d.text()).not.toContain("P9");
    await d.press("›");
    expect(d.text()).toContain("<b>9.</b> P9");
    await d.press("9");
    // Picked from the second page: back on the list, filtered.
    expect(d.text()).toContain("Party: <b>P9</b>");
  });

  it("shows a concern's details, and Back keeps the page and the filters", async () => {
    const d = setup();
    for (let index = 1; index <= 9; index += 1) {
      d.add(`Filler ${index}`, "risk", index, [alice]);
    }
    const target = d.registry.add({
      project: "default",
      conversation: "chat:-1001:0",
      session: "s-1",
      origin: "extracted",
      concern: {
        kind: "subject",
        text: "Retry <b>uploads</b> with a backoff that grows",
        references: [{ kind: "file", uri: "src/upload.ts" }],
      },
      parties: [alice, helper],
      messages: ["-1001234:55", "secretary:42:7"],
      at: NOW - 50 * DAY,
    });
    d.registry.touch(target.id, { at: NOW - 12 * DAY });
    await d.open({ project: "default" });
    await d.press("👥 Parties");
    await d.press("1"); // Alice
    await d.press("›");
    expect(d.text()).toContain("<b>9.</b>");
    await d.press("30d");
    // 30d resets to the first page: 9 fillers and the target are within 30 days, all with Alice.
    await d.press("›");
    expect(d.text()).toContain("<b>10.</b>");
    expect(d.text()).toContain("Retry &lt;b&gt;uploads&lt;/b&gt;");
    await d.press("10");
    const details = d.text();
    expect(details).toContain(`Concern #${target.id}`);
    expect(details).toContain("<b>subject</b> (lifetime judged, max-age 90d)");
    expect(details).toContain("Retry &lt;b&gt;uploads&lt;/b&gt; with a backoff that grows");
    expect(details).toMatch(/First seen: \d{4}-\d\d-\d\d \d\d:\d\d UTC/);
    expect(details).toMatch(/Last seen: \d{4}-\d\d-\d\d \d\d:\d\d UTC/);
    expect(details).toContain("Where: a chat; from session s-1; extracted");
    expect(details).toContain("Parties: Alice, session helper");
    expect(details).toContain("References: file <code>src/upload.ts</code>");
    expect(details).toContain(
      'Messages: <a href="https://t.me/c/1234/55">55</a>, <code>secretary:42:7</code>',
    );
    expect(d.buttons()).toEqual(["⬅️ Back"]);
    await d.press("⬅️ Back");
    expect(d.text()).toContain("Party: <b>Alice</b>");
    expect(d.text()).toContain("Seen: the last 30 days");
    expect(d.text()).toContain("<b>10.</b>");
    expect(d.buttons()).toContain("2/2");
  });

  it("shows an ended concern's state, and a kind gone from the vocabulary", async () => {
    const d = setup();
    const record = d.add("Gone kind", "custom", 1);
    await d.open({ project: "default" });
    await d.press("1");
    d.registry.end(record.id, "resolved", NOW);
    await d.press("⬅️ Back");
    expect(d.text()).toContain("None live");
    d.registry.add({
      project: "default",
      conversation: "c",
      origin: "extracted",
      concern: { kind: "custom", text: "Back again" },
      at: NOW,
    });
    await d.press("↻ Refresh");
    await d.press("1");
    expect(d.text()).toContain("(not in the vocabulary now)");
  });

  it("closes, and a press on the closed dialogue is told it is out of date", async () => {
    const d = setup();
    d.add("One", "risk", 1);
    await d.open({ project: "default" });
    const stale = d.form();
    await d.press("✖️ Close");
    expect(d.text()).toBe("🧠 Concerns closed.");
    const button = (stale.rows ?? []).flat().find((candidate) => candidate.text === "1");
    expect(d.engine.press(button?.data, OWNER).toast).toMatch(/out of date: send \/concerns/);
  });
});

describe("messageRef", () => {
  it("links a supergroup's message, and gives other ids as they are, escaped", () => {
    expect(messageRef("-1009876:12")).toBe('<a href="https://t.me/c/9876/12">12</a>');
    expect(messageRef("100:5")).toBe("<code>100:5</code>");
    expect(messageRef("session:a<b>@1")).toBe("<code>session:a&lt;b&gt;@1</code>");
  });

  it("shows a screening project's Spam page, escaped, and no Spam button elsewhere", async () => {
    const d = setup(SECTION, (project) =>
      project === "family" ? "🛡 Spam filter · project family\nFlags: 1 waiting <b>" : undefined,
    );
    await d.open({ project: "default" });
    expect(d.buttons()).not.toContain("🛡 Spam");
    await d.open({ project: "family" });
    await d.press("🛡 Spam");
    expect(d.text()).toBe("🛡 Spam filter · project family\nFlags: 1 waiting &lt;b&gt;");
    expect(d.buttons()).toContain("↻ Refresh");
  });

  it("flags the secretary chats' senders marked spam earlier from the Spam page, on a press", async () => {
    let runs = 0;
    const d = setup(SECTION, () => "🛡 Spam filter", {
      offered: (project) => project === "family",
      run: async () => {
        runs += 1;
        return "Sent 2 flag(s) for senders <marked> spam earlier";
      },
    });
    await d.open({ project: "default" });
    await d.press("🛡 Spam");
    expect(d.buttons()).not.toContain("⛔ Spam senders not blocked");
    await d.open({ project: "family" });
    await d.press("🛡 Spam");
    expect(runs).toBe(0);
    await d.press("⛔ Spam senders not blocked");
    expect(runs).toBe(1);
    expect(d.text()).toContain("Sent 2 flag(s) for senders &lt;marked&gt; spam earlier");
  });
});
