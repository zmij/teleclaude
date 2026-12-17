import { describe, expect, it } from "vitest";
import {
  type FormDefinition,
  FormEngine,
  type FormLive,
  type FormMessage,
  type FormPort,
  FormRegistry,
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
  const port: FormPort = {
    ownerId: 1,
    send: async (_c, _t, message) => {
      messages.set(next, message);
      return next++;
    },
    edit: async (_c, id, message) => {
      messages.set(id, message);
    },
    prompt: async (_c, _t, text) => {
      prompts.push(text);
      return next++;
    },
    delete: async (_c, id) => {
      messages.delete(id);
    },
    dialog: () => 9,
    endDialog: () => {},
    log: () => {},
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
  return { engine, last, press, done, prompts };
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
