import { describe, expect, it } from "vitest";
import { FakeCli, PLUGINS } from "../../test/fixtures/fake-plugin-cli.js";
import {
  findPlugin,
  harnessCommand,
  listPlugins,
  pluginListText,
  reloadPrompt,
  setPluginEnabled,
  uninstallPlugin,
  updatePlugins,
} from "./harness-commands.js";

const message = (text: string, command?: { name: string; args: string }) => ({
  text,
  ...(command !== undefined && { command }),
});

describe("harnessCommand", () => {
  it("takes both spellings of the reload commands", () => {
    // Telegram ends a command at the hyphen: /reload-plugins comes as `reload`.
    expect(
      harnessCommand(message("/reload-plugins", { name: "reload", args: "-plugins" })),
    ).toEqual({ kind: "reload", what: "plugins" });
    expect(harnessCommand(message("/reload_skills", { name: "reload_skills", args: "" }))).toEqual({
      kind: "reload",
      what: "skills",
    });
    expect(harnessCommand(message("/reload_plugins@tcldbot"))).toEqual({
      kind: "reload",
      what: "plugins",
    });
    expect(harnessCommand(message("/reload-plugins now"))).toBeUndefined();
    expect(reloadPrompt("skills")).toBe("/reload-skills");
  });

  it("opens the menu without arguments, and takes the shortcuts", () => {
    expect(harnessCommand(message("/plugin", { name: "plugin", args: "" }))).toEqual({
      kind: "menu",
    });
    expect(harnessCommand(message("/plugins", { name: "plugins", args: "" }))).toEqual({
      kind: "menu",
    });
    expect(harnessCommand(message("/plugin list", { name: "plugin", args: "list" }))).toEqual({
      kind: "list",
    });
    expect(harnessCommand(message("/plugin update", { name: "plugin", args: "update" }))).toEqual({
      kind: "update",
    });
    expect(
      harnessCommand(message("/plugin update all", { name: "plugin", args: "update all" })),
    ).toEqual({ kind: "update" });
    expect(
      harnessCommand(message("/plugin disable notes", { name: "plugin", args: "disable notes" })),
    ).toEqual({ kind: "disable", name: "notes" });
  });

  it("answers usage for anything else under /plugin, and leaves other text alone", () => {
    expect(harnessCommand(message("/plugin enable", { name: "plugin", args: "enable" }))).toEqual({
      kind: "usage",
    });
    expect(
      harnessCommand(message("/plugin disable a;rm", { name: "plugin", args: "disable a;rm" })),
    ).toEqual({ kind: "usage" });
    expect(
      harnessCommand(message("/plugin update a b", { name: "plugin", args: "update a b" })),
    ).toEqual({ kind: "usage" });
    expect(harnessCommand(message("hello"))).toBeUndefined();
    expect(harnessCommand(message("/deploy", { name: "deploy", args: "" }))).toBeUndefined();
  });
});

describe("plugin CLI operations", () => {
  it("lists the plugins", async () => {
    const cli = new FakeCli(PLUGINS);
    const plugins = await listPlugins(cli);
    expect(plugins.map((plugin) => plugin.id)).toEqual(PLUGINS.map((plugin) => plugin.id));
    expect(cli.calls).toEqual([["plugin", "list", "--json"]]);
    expect(pluginListText(plugins)).toContain("○ notes@acme 1.2.0 (project, disabled)");
  });

  it("finds a plugin by its id, or by a name only one has", () => {
    expect(findPlugin(PLUGINS, "notes")?.id).toBe("notes@acme");
    expect(findPlugin(PLUGINS, "notes@acme")?.id).toBe("notes@acme");
    expect(findPlugin(PLUGINS, "nope")).toBeUndefined();
  });

  it("updates the marketplaces, then every plugin from one (not Claude Code's own)", async () => {
    const cli = new FakeCli(PLUGINS);
    const result = await updatePlugins(cli, undefined);
    expect(cli.calls).toContainEqual(["plugin", "marketplace", "update"]);
    expect(cli.calls).toContainEqual(["plugin", "update", "teleclaude@teleclaude"]);
    expect(cli.calls).toContainEqual(["plugin", "update", "notes@acme"]);
    expect(cli.calls).not.toContainEqual(["plugin", "update", "cc-plugin-privacy@builtin"]);
    expect(result.updated).toBe(true);
    expect(result.text).toContain("teleclaude@teleclaude: 0.1.216 → 0.1.216.1");
    // Never -y: a changed marketplace command is left to a person at a terminal.
    expect(cli.calls.flat()).not.toContain("-y");
  });

  it("refuses names it doesn't know, and says what an update failure said", async () => {
    const cli = new FakeCli(PLUGINS);
    expect((await updatePlugins(cli, "nope")).text).toMatch(/No installed plugin/);
    cli.fail.set("update notes@acme", { code: 1, stderr: "needs confirmation\nmore" });
    const result = await updatePlugins(cli, "notes");
    expect(result.updated).toBe(false);
    expect(result.text).toBe("⚠️ notes@acme: update failed (exit 1): needs confirmation");
  });

  it("enables and disables, but never disables teleclaude itself", async () => {
    const cli = new FakeCli(PLUGINS);
    expect(await setPluginEnabled(cli, "notes", true)).toEqual({
      text: "✓ notes@acme enabled.",
      changed: true,
    });
    const kept = await setPluginEnabled(cli, "teleclaude", false);
    expect(kept.changed).toBe(false);
    expect(kept.text).toMatch(/^Not disabled: teleclaude carries this chat/);
    expect(cli.calls).not.toContainEqual(["plugin", "disable", "teleclaude@teleclaude"]);
  });

  it("uninstalls from the plugin's own scope, never teleclaude or a built-in one", async () => {
    const cli = new FakeCli(PLUGINS);
    expect((await uninstallPlugin(cli, "notes")).changed).toBe(true);
    expect(cli.calls).toContainEqual(["plugin", "uninstall", "notes@acme", "--scope", "project"]);
    expect((await uninstallPlugin(cli, "teleclaude")).changed).toBe(false);
    expect((await uninstallPlugin(cli, "cc-plugin-privacy@builtin")).text).toMatch(
      /comes with Claude Code/,
    );
  });
});
