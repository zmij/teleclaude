import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseMarkdown } from "../shared/format.js";
import { CHAT_ASK_PROMPT } from "./envoy-form.js";
import {
  type FormDefinition,
  FormEngine,
  type FormLive,
  type FormMessage,
  type FormPort,
  FormRegistry,
  promptText,
} from "./form-engine.js";

interface Toy {
  name?: string;
  color: string;
}

function setup(definition: Partial<FormDefinition<Toy, { name?: string }>> = {}) {
  const messages = new Map<number, FormMessage>();
  let next = 1;
  const done: Toy[] = [];
  const prompts: string[] = [];
  /** Messages whose buttons were taken off alone. */
  const stripped: number[] = [];
  /** Telegram refuses edits and deletes of these messages (too old, say). */
  const refused = new Set<number>();
  const logs: string[] = [];
  const deleted: number[] = [];
  const port: FormPort = {
    ownerId: 1,
    send: async (_c, _t, message) => {
      messages.set(next, message);
      return next++;
    },
    edit: async (_c, id, message) => {
      if (refused.has(id)) {
        throw new Error("Bad Request: message can't be edited");
      }
      messages.set(id, message);
    },
    removeButtons: async (_c, id) => {
      stripped.push(id);
      const message = messages.get(id);
      if (message !== undefined) {
        messages.set(id, { html: message.html });
      }
    },
    prompt: async (_c, _t, text) => {
      prompts.push(text.text);
      return next++;
    },
    delete: async (_c, id) => {
      if (refused.has(id)) {
        throw new Error("Bad Request: message can't be deleted");
      }
      deleted.push(id);
      messages.delete(id);
    },
    dialog: () => 9,
    endDialog: () => {},
    log: (line) => {
      logs.push(line);
    },
  };
  const engine = new FormEngine<Toy, { name?: string }>(
    {
      name: "toy",
      title: () => "<b>Toy</b>",
      fields: (state) => [
        {
          button: "Name",
          line: `Name: ${state.name ?? "—"}`,
          typed: {
            ask: "Its name?",
            placeholder: "x",
            // An availability check that takes a while.
            take: async (text, ctx) => {
              await new Promise((resolve) => setTimeout(resolve, 5));
              if (text === "taken") {
                return "taken is taken";
              }
              ctx.state.name = text;
              return undefined;
            },
          },
        },
        { button: "Color", line: `Color: ${state.color}`, open: { id: "color" } },
        { button: "Size", line: "Size: one", locked: "One size only." },
      ],
      missing: (state) => (state.name === undefined ? "Name it first." : undefined),
      view: () => ({
        html: "Which color?",
        rows: [
          ["red", "blue"].map((color) => ({
            text: color,
            run: (ctx) => {
              ctx.state.color = color;
              ctx.home();
            },
          })),
        ],
      }),
      action: {
        button: "Go",
        run: async (state, progress) => {
          await progress("going…");
          done.push({ ...state });
          return { done: `done: ${state.name}` };
        },
      },
      init: async (input) => ({
        state: { ...(input.name !== undefined && { name: input.name }), color: "red" },
        ...(input.name !== undefined && { act: true as const }),
      }),
      ...definition,
    },
    port,
  );
  const last = (): FormMessage => [...messages.values()].at(-1) as FormMessage;
  const press = async (text: string) => {
    const button = (last().rows ?? []).flat().find((candidate) => candidate.text === text);
    const result = engine.press(button?.data, 1);
    await engine.idle();
    return result.toast;
  };
  return { engine, last, press, done, prompts, messages, stripped, refused, logs, deleted };
}

describe("FormEngine", () => {
  it("draws the form, opens pickers, refuses the action while a field is missing", async () => {
    const t = setup();
    await t.engine.open({ chatId: 1, threadId: undefined, input: {} });
    await t.engine.idle();
    expect(t.last().html).toBe("<b>Toy</b>\n\nName: —\nColor: red\nSize: one");
    expect((t.last().rows ?? []).flat().map((b) => b.text)).toEqual([
      "Name",
      "Color",
      "🔒 Size",
      "Go",
      "✖️ Cancel",
    ]);
    expect(await t.press("🔒 Size")).toBe("One size only.");
    await t.press("Color");
    expect(t.last().html).toBe("Which color?");
    await t.press("blue");
    expect(t.last().html).toContain("Color: blue");
    await t.press("Go");
    expect(t.last().html).toContain("⚠️ Name it first.");
    // A typed field, checked asynchronously.
    await t.press("Name");
    await t.engine.answer("taken");
    await t.engine.idle();
    expect(t.prompts.at(-1)).toMatch(/^⚠️ taken is taken\n\n✍️ Its name\?/);
    expect(t.last().html).toBe("<i>The form comes back after your answer below.</i>");
    await t.engine.answer("pip");
    await t.engine.idle();
    expect(t.last().html).toContain("Name: pip");
    await t.press("Go");
    expect(t.done).toEqual([{ name: "pip", color: "blue" }]);
    expect(t.last()).toEqual({ html: "done: pip" });
  });

  it("acts at once when init says so, and refuses others' presses and stale ones", async () => {
    const t = setup();
    await t.engine.open({ chatId: 1, threadId: undefined, input: { name: "now" } });
    await t.engine.idle();
    expect(t.done).toEqual([{ name: "now", color: "red" }]);
    expect(t.engine.press("toy:1:1:0", 1).toast).toMatch(/out of date/);
    expect(t.engine.press("toy:1:1:0", 2).toast).toBe("Only the bot's owner can do this.");
    expect(t.engine.press("other:1:1:0", 1).handled).toBe(false);
  });

  it("keeps a form live on its action's view, draws it again on update, and finishes it", async () => {
    let held: FormLive<Toy> | undefined;
    const t = setup({
      action: {
        button: "Go",
        run: async (_state, _progress, live) => {
          held = live;
          return { view: { id: "progress" } };
        },
      },
      view: (ref, ctx) =>
        ref.id === "progress"
          ? {
              html: `waiting (${ctx.state.color})`,
              back: false,
              rows: [
                [
                  { text: "Open", url: "https://example.com/x" },
                  { text: "Page", webApp: "https://example.com/p" },
                  { text: "Copy", copy: "https://example.com/x" },
                ],
                [{ text: "Done", run: (c) => c.finish("all done") }],
              ],
            }
          : { html: "?", rows: [] },
    });
    await t.engine.open({ chatId: 1, threadId: undefined, input: { name: "x" } });
    await t.engine.idle();
    expect(t.last().html).toBe("waiting (red)");
    expect(t.last().rows).toEqual([
      [
        { text: "Open", url: "https://example.com/x" },
        { text: "Page", webApp: "https://example.com/p" },
        { text: "Copy", copy: "https://example.com/x" },
      ],
      [{ text: "Done", data: "toy:1:1:0" }],
    ]);
    expect(
      held?.update((ctx) => {
        ctx.state.color = "green";
      }),
    ).toBe(true);
    await t.engine.idle();
    expect(t.last().html).toBe("waiting (green)");
    await t.press("Done");
    expect(t.last()).toEqual({ html: "all done" });
    expect(held?.live).toBe(false);
    expect(held?.update()).toBe(false);
  });
});

describe("FormRegistry", () => {
  it("routes presses and dialogues to the form they belong to", async () => {
    const one = setup();
    const registry = new FormRegistry();
    registry.add(one.engine);
    expect(() => registry.add(one.engine)).toThrow(/already/);
    expect(registry.forDialog("builtin:toy")).toBe(one.engine);
    expect(registry.forDialog("builtin:other")).toBeUndefined();
    expect(registry.press("other:1:1:0", 1).handled).toBe(false);
    expect(registry.press("toy:1:1:0", 1)).toEqual({
      handled: true,
      toast: "This form is out of date: send /toy for a fresh one.",
    });
  });
});

describe("FormEngine: a form that ends loses its buttons", () => {
  const rowsOf = (message: FormMessage | undefined) => (message?.rows ?? []).flat();

  it("takes the buttons off when the edit of a finished form fails, and sends the outcome", async () => {
    const t = setup();
    await t.engine.open({ chatId: 1, threadId: undefined, input: {} });
    await t.engine.idle();
    await t.press("Name");
    await t.engine.answer("pip");
    await t.engine.idle();
    const form = [...t.messages.keys()].at(-1) as number;
    expect(rowsOf(t.messages.get(form)).length).toBeGreaterThan(0);
    t.refused.add(form);
    await t.press("Go");
    expect(t.stripped).toEqual([form]);
    expect(rowsOf(t.messages.get(form))).toEqual([]);
    expect(t.last()).toEqual({ html: "done: pip" });
    expect(t.logs.some((line) => line.includes("can't be edited"))).toBe(true);
  });

  it("takes the buttons off a cancelled form whose edit fails", async () => {
    const t = setup();
    await t.engine.open({ chatId: 1, threadId: undefined, input: {} });
    await t.engine.idle();
    const form = [...t.messages.keys()].at(-1) as number;
    t.refused.add(form);
    await t.press("✖️ Cancel");
    expect(t.stripped).toEqual([form]);
    expect(rowsOf(t.messages.get(form))).toEqual([]);
  });

  it("names its dismiss button as the definition says, and it ends the form as Cancel does", async () => {
    const t = setup({ dismiss: "✖️ Close", cancelled: "closed" });
    await t.engine.open({ chatId: 1, threadId: undefined, input: {} });
    await t.engine.idle();
    expect((t.last().rows ?? []).flat().map((b) => b.text)).toEqual([
      "Name",
      "Color",
      "🔒 Size",
      "Go",
      "✖️ Close",
    ]);
    await t.press("✖️ Close");
    expect(t.last().html).toBe("closed");
  });

  it("takes the buttons off a form replaced by a newer one whose edit fails", async () => {
    const t = setup();
    await t.engine.open({ chatId: 1, threadId: undefined, input: {} });
    await t.engine.idle();
    const first = [...t.messages.keys()].at(-1) as number;
    t.refused.add(first);
    await t.engine.open({ chatId: 1, threadId: undefined, input: {} });
    await t.engine.idle();
    expect(t.stripped).toEqual([first]);
    expect(rowsOf(t.messages.get(first))).toEqual([]);
    expect(rowsOf(t.last()).length).toBeGreaterThan(0);
  });

  it("takes the buttons off the old message when it can't be deleted as the form comes back", async () => {
    const t = setup();
    await t.engine.open({ chatId: 1, threadId: undefined, input: {} });
    await t.engine.idle();
    const first = [...t.messages.keys()].at(-1) as number;
    await t.press("Name");
    t.refused.add(first);
    // The answer timed out: the form comes back at the bottom, the old message can't go.
    await t.engine.dialogEnded(9, "timeout");
    await t.engine.idle();
    expect(t.stripped).toEqual([first]);
    expect(rowsOf(t.messages.get(first))).toEqual([]);
    expect(t.last().html).toContain("The answer timed out");
    expect(rowsOf(t.last()).length).toBeGreaterThan(0);
  });

  it("ends the live form when the switchboard stops: its text stays, its buttons and prompt go", async () => {
    const t = setup();
    const registry = new FormRegistry();
    registry.add(t.engine);
    await t.engine.open({ chatId: 1, threadId: undefined, input: {} });
    await t.engine.idle();
    const form = [...t.messages.keys()].at(-1) as number;
    await t.press("Color");
    const shown = t.messages.get(form)?.html;
    expect(rowsOf(t.messages.get(form)).length).toBeGreaterThan(0);
    await registry.stop();
    const after = t.messages.get(form);
    expect(rowsOf(after)).toEqual([]);
    expect(after?.html).toContain(shown as string);
    expect(after?.html).toContain("The switchboard stopped");
    expect(t.engine.press(`toy:1:1:0`, 1).toast).toMatch(/out of date/);
    // A typed field's prompt goes too.
    const u = setup();
    await u.engine.open({ chatId: 1, threadId: undefined, input: {} });
    await u.engine.idle();
    await u.press("Name");
    expect(u.prompts).toHaveLength(1);
    await u.engine.stop();
    // The form's message is 1; its prompt, the next one, is deleted.
    expect(u.deleted).toEqual([2]);
    expect(rowsOf(u.messages.get(1))).toEqual([]);
  });

  it("does nothing on stop without a live form", async () => {
    const t = setup();
    await t.engine.stop();
    expect(t.messages.size).toBe(0);
  });
});

describe("a typed field's prompt", () => {
  it("renders the question's markdown as entities", () => {
    const prompt = promptText("The **api_id** of your app, such as `personal`.");
    expect(prompt.text).toBe(
      "✍️ The api_id of your app, such as personal.\n\nReply here, or send /cancel to go back to the form.",
    );
    const at = (needle: string) => prompt.text.indexOf(needle);
    expect(prompt.entities).toEqual([
      { type: "bold", offset: at("api_id"), length: "api_id".length },
      { type: "code", offset: at("personal"), length: "personal".length },
    ]);
  });

  it("keeps the refusal's reason and the engine's lines literal", () => {
    const prompt = promptText("Its **name**?", "a_b and *c* and `d` are not _names_");
    expect(prompt.text.startsWith("⚠️ a_b and *c* and `d` are not _names_\n\n✍️ Its name?")).toBe(
      true,
    );
    expect(prompt.entities).toEqual([
      { type: "bold", offset: prompt.text.indexOf("name?"), length: 4 },
    ]);
  });

  it("leaves words with underscores and a lone _ as they are", () => {
    const ask = "The api_id and api_hash in envoy.yaml: letters, digits, _ and -.";
    const prompt = promptText(ask);
    expect(prompt.text).toContain(ask);
    expect(prompt.entities).toEqual([]);
  });

  it("every form's asks are valid markdown: no markers left, only bold and code", () => {
    const files = ["src/switchboard", "extensions"].flatMap((root) =>
      readdirSync(root, { recursive: true, encoding: "utf8" })
        .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
        .map((file) => path.join(root, file)),
    );
    // The envoy's chat prompts, and every ask's literal.
    const asks: string[] = Object.values(CHAT_ASK_PROMPT);
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      for (const match of source.matchAll(/\bask:\s+("(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`)/g)) {
        // A template's parts filled with a plain word.
        const literal = (match[1] as string).slice(1, -1).replace(/\$\{[^}]*\}/g, "X");
        asks.push(literal.replace(/\\(.)/g, "$1"));
      }
    }
    expect(asks.length).toBeGreaterThan(15);
    for (const ask of asks) {
      const parsed = parseMarkdown(ask);
      expect(parsed.text, ask).not.toMatch(/\*\*|`|<\/?[a-z]+>/);
      for (const entity of parsed.entities) {
        expect(["bold", "code"], ask).toContain(entity.type);
      }
    }
  });
});
