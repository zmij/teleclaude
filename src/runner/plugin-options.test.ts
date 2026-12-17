import { describe, expect, it } from "vitest";
import { FakeCli, PLUGINS } from "../../test/fixtures/fake-plugin-cli.js";
import { installPlugin } from "./harness-commands.js";
import {
  optionProblem,
  optionPrompt,
  type PluginOption,
  readOptions,
  saveOption,
} from "./plugin-options.js";

const option = (spec: Partial<PluginOption>): PluginOption => ({
  key: "k",
  type: "string",
  title: "K",
  required: false,
  sensitive: false,
  multiple: false,
  ...spec,
});

describe("plugin options", () => {
  it("reads the schema and the values set, never a secret's value", async () => {
    const cli = new FakeCli(PLUGINS, [
      {
        pluginId: "svc@acme",
        name: "svc",
        marketplaceName: "acme",
        options: {
          token: { type: "string", title: "Token", sensitive: true, required: true },
          mode: { type: "string", options: ["a", "b"], default: "a" },
          on: { type: "boolean", default: false },
        },
      },
    ]);
    const installed = await installPlugin(cli, "svc");
    expect(installed.unsetOptions).toBe(3);
    await saveOption(cli, "svc@acme", "token", "sk-FAKE", true);
    await saveOption(cli, "svc@acme", "mode", "b");
    const options = await readOptions(cli, "svc@acme");
    expect(options.options).toEqual([
      {
        key: "token",
        type: "string",
        title: "Token",
        required: true,
        sensitive: true,
        multiple: false,
      },
      {
        key: "mode",
        type: "string",
        title: "mode",
        required: false,
        sensitive: false,
        multiple: false,
        default: "a",
        choices: ["a", "b"],
      },
      {
        key: "on",
        type: "boolean",
        title: "on",
        required: false,
        sensitive: false,
        multiple: false,
        default: "false",
        choices: ["true", "false"],
      },
    ]);
    expect([...options.configured]).toEqual(["token", "mode"]);
    expect([...options.values]).toEqual([["mode", "b"]]);
  });

  it("checks a value at once: one line, a number in range, a boolean, a choice", () => {
    expect(optionProblem(option({}), "a\nb")).toBe("It must be a single line.");
    expect(optionProblem(option({ required: true }), " ")).toBe(
      "It is required: it can't be blank.",
    );
    expect(optionProblem(option({ type: "number", min: 1, max: 3 }), "x")).toBe(
      "It must be a number.",
    );
    expect(optionProblem(option({ type: "number", min: 1, max: 3 }), "4")).toBe(
      "It must be from 1 to 3.",
    );
    expect(optionProblem(option({ type: "number", min: 1, max: 3 }), "2")).toBeUndefined();
    expect(optionProblem(option({ type: "boolean" }), "Yes")).toBeUndefined();
    expect(optionProblem(option({ type: "boolean" }), "maybe")).toMatch(/true or false/);
    expect(optionProblem(option({ choices: ["eu", "us"] }), "mars")).toBe(
      "It must be one of eu, us.",
    );
  });

  it("says what an option takes, and that a secret's message is deleted", () => {
    const text = optionPrompt(
      option({ title: "API key", description: "The key", required: true, sensitive: true }),
      { at: 1, of: 2 },
    );
    expect(text).toMatch(
      /^Option 1 of 2: API key \(required\)\nThe key\n\nTakes: text, one line\./,
    );
    expect(text).toContain("deleted from the chat at once");
  });

  it("gives the CLI's refusal, and never a secret's other output", async () => {
    const cli = new FakeCli(PLUGINS);
    cli.fail.set("configure", { code: 1, stderr: "something echoing sk-FAKE" });
    expect(await saveOption(cli, "x@y", "k", "sk-FAKE", true)).toEqual({
      saved: false,
      refused: "Saving the option failed (exit 1).",
    });
  });
});
