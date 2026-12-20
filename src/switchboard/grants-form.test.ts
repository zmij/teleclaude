import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { GrantSubject, GrantsConfig } from "../shared/grants.js";
import { FormEngine, type FormMessage, type FormPort } from "./form-engine.js";
import { type GrantsInput, type GrantsState, grantsForm } from "./grants-form.js";
import { MessageStore } from "./store.js";

const OWNER = 7;
const DAY = 86_400_000;

describe("the /grants dialogue", () => {
  let dir: string;
  let store: MessageStore;
  let config: GrantsConfig | undefined;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-grants-form-"));
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    config = undefined;
  });
  afterEach(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  function setup() {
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
      removeButtons: async () => {},
      log: () => {},
    };
    const subjectText = (subject: GrantSubject): string =>
      subject.kind === "person"
        ? subject.id === 5
          ? "Ann <Smith> (5)"
          : `${subject.id}`
        : subject.kind === "timer"
          ? `timer ${subject.timer}`
          : `watch ${subject.watch}`;
    const engine = new FormEngine<GrantsState, GrantsInput>(
      grantsForm({ store: store.permissionGrants, config: () => config, subjectText }),
      port,
    );
    const form = (): FormMessage => messages.get(Math.max(...messages.keys())) as FormMessage;
    const buttons = (): string[] => (form().rows ?? []).flat().map((button) => button.text);
    const press = async (label: string): Promise<void> => {
      const button = (form().rows ?? []).flat().find((candidate) => candidate.text === label);
      if (button === undefined) {
        throw new Error(`no button ${label}: ${buttons().join(" | ")}`);
      }
      engine.press(button.data, OWNER);
      await engine.idle();
    };
    const open = async (): Promise<void> => {
      await engine.open({ chatId: OWNER, threadId: undefined, input: {} });
      await engine.idle();
    };
    return { open, press, text: () => form().html, buttons };
  }

  const put = (subject: GrantSubject, verdict: "allow" | "deny", at: number) =>
    store.permissionGrants.put({
      subject,
      capability: "images.generate",
      verdict,
      givenAt: at,
      source: { kind: "session", name: "artist" },
    });

  it("lists the grants and denials with a Revoke button each, and the config's apart", async () => {
    put({ kind: "person", id: 5 }, "allow", 20 * 365 * DAY);
    put({ kind: "timer", timer: "tm-ab", person: 5 }, "deny", 20 * 365 * DAY + DAY);
    config = new Map([["images.generate", [{ people: ["creator"] }, { role: "artist" }]]]);
    const t = setup();
    await t.open();
    const shown = t.text();
    expect(shown).toContain("🔑 <b>Grants</b>");
    expect(shown).toContain("<code>images.generate</code>");
    expect(shown).toContain("♾ allow · Ann &lt;Smith&gt; (5) · 1989-12-27, from session artist");
    expect(shown).toContain("⛔ deny · timer tm-ab · 1989-12-28, from session artist");
    expect(shown).toContain("<b>From the config</b>");
    expect(shown).toContain("<code>images.generate</code>: people: creator; role: artist");
    expect(t.buttons()).toEqual(["🗑 timer tm-ab", "🗑 Ann <Smith> (5)", "↻ Refresh", "✖️ Cancel"]);
    await t.press("🗑 Ann <Smith> (5)");
    expect(t.text()).toContain("🗑 Revoked: the grant of images.generate for Ann &lt;Smith&gt; (5)");
    expect(store.permissionGrants.list()).toHaveLength(1);
    expect(t.buttons()).toEqual(["🗑 timer tm-ab", "↻ Refresh", "✖️ Cancel"]);
  });

  it("pages a long list, and says when there is nothing", async () => {
    const t = setup();
    await t.open();
    expect(t.text()).toContain("<i>No grants or denials given from prompts.</i>");
    expect(t.text()).toContain("<i>None.</i>");
    for (let id = 1; id <= 10; id++) {
      put({ kind: "person", id: 100 + id }, "allow", id);
    }
    await t.press("↻ Refresh");
    expect(t.text()).toContain("(page 1 of 2)");
    expect(t.buttons().filter((text) => text.startsWith("🗑"))).toHaveLength(8);
    await t.press("›");
    expect(t.text()).toContain("(page 2 of 2)");
    expect(t.buttons().filter((text) => text.startsWith("🗑"))).toHaveLength(2);
  });
});
