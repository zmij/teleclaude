import { describe, expect, it } from "vitest";
import { FakeCli, PLUGINS } from "../../test/fixtures/fake-plugin-cli.js";
import {
  addMarketplace,
  findPlugin,
  harnessCommand,
  installPlugin,
  listAvailable,
  listMarketplaces,
  listPlugins,
  MAX_QUERY,
  marketplaceListText,
  pluginListText,
  reloadPrompt,
  removeMarketplace,
  searchAvailable,
  setPluginEnabled,
  uninstallPlugin,
  updateMarketplaces,
  updatePlugins,
} from "./harness-commands.js";

const message = (text: string, command?: { name: string; args: string }) => ({
  text,
  ...(command !== undefined && { command }),
});

describe("harnessCommand", () => {
  it("takes the reload commands in snake case only", () => {
    expect(
      harnessCommand(message("/reload_plugins", { name: "reload_plugins", args: "" })),
    ).toEqual({ kind: "reload", what: "plugins" });
    // Telegram ends a command at the hyphen: /reload-plugins is `reload` with `-plugins`.
    expect(
      harnessCommand(message("/reload-plugins", { name: "reload", args: "-plugins" })),
    ).toBeUndefined();
    expect(harnessCommand(message("/reload-skills"))).toBeUndefined();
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

describe("harnessCommand: installing and marketplaces", () => {
  const plugin = (args: string) =>
    harnessCommand(message(`/plugin ${args}`, { name: "plugin", args }));

  it("takes install, with a scope, and search", () => {
    expect(plugin("install tool1")).toEqual({ kind: "install", name: "tool1" });
    expect(plugin("install tool1@acme project")).toEqual({
      kind: "install",
      name: "tool1@acme",
      scope: "project",
    });
    expect(plugin("install tool1 everywhere")).toEqual({ kind: "usage" });
    expect(plugin("install")).toEqual({ kind: "usage" });
    expect(plugin("install $(rm)")).toEqual({ kind: "usage" });
    expect(plugin("search code review")).toEqual({ kind: "search", query: "code review" });
    expect(plugin("search")).toEqual({ kind: "usage" });
    expect(plugin(`search ${"x".repeat(MAX_QUERY + 1)}`)).toEqual({ kind: "usage" });
  });

  it("takes the marketplace commands, never an option for a source", () => {
    expect(plugin("marketplace")).toEqual({ kind: "marketplaces" });
    expect(plugin("marketplace list")).toEqual({ kind: "marketplaces" });
    expect(plugin("marketplace add acme/plugins")).toEqual({
      kind: "marketplace-add",
      source: "acme/plugins",
    });
    expect(plugin("marketplace add --scope=project")).toEqual({ kind: "usage" });
    expect(plugin("marketplace add a b")).toEqual({ kind: "usage" });
    expect(plugin("marketplace remove acme")).toEqual({ kind: "marketplace-remove", name: "acme" });
    expect(plugin("marketplace rm ../x")).toEqual({ kind: "usage" });
    expect(plugin("marketplace update")).toEqual({ kind: "marketplace-update" });
    expect(plugin("marketplace update all")).toEqual({ kind: "marketplace-update" });
    expect(plugin("marketplace update acme")).toEqual({ kind: "marketplace-update", name: "acme" });
    expect(plugin("marketplace frobnicate")).toEqual({ kind: "usage" });
  });
});

describe("plugin CLI operations: installing and marketplaces", () => {
  it("lists the plugins on offer, the most installed first", async () => {
    const cli = new FakeCli(PLUGINS);
    const offered = await listAvailable(cli);
    expect(cli.calls).toEqual([["plugin", "list", "--json", "--available"]]);
    expect(offered[0]).toEqual({
      id: "tool0@acme",
      name: "tool0",
      marketplace: "acme",
      description: "Tool number 0",
      version: "1.0.0",
      installs: 100,
    });
    expect(offered.at(-1)?.id).toBe("lint@hosted");
    expect(searchAvailable(offered, "number LINTING").map((entry) => entry.id)).toEqual([
      "tool3@acme",
    ]);
  });

  it("lists the configured marketplaces, then those only the offers name", async () => {
    const cli = new FakeCli(PLUGINS);
    const markets = await listMarketplaces(cli, await listAvailable(cli));
    expect(markets).toEqual([
      { name: "acme", from: "acme/plugins", configured: true },
      { name: "teleclaude", from: "zmij/teleclaude", configured: true },
      { name: "hosted", configured: false },
    ]);
    expect(marketplaceListText(markets)).toContain("• hosted (not in your settings)");
  });

  it("installs a plugin on offer by its id or a name only one marketplace has, as the user by default", async () => {
    const cli = new FakeCli(PLUGINS);
    expect(await installPlugin(cli, "tool2")).toEqual({
      text: "✓ tool2@acme installed (user).",
      changed: true,
      id: "tool2@acme",
    });
    expect(cli.calls).toContainEqual([
      "plugin",
      "install",
      "tool2@acme",
      "--scope",
      "user",
      "--json",
    ]);
    expect((await installPlugin(cli, "lint@hosted", "local")).changed).toBe(true);
    expect(cli.calls).toContainEqual([
      "plugin",
      "install",
      "lint@hosted",
      "--scope",
      "local",
      "--json",
    ]);
    // Never -y: a marketplace-declared command is left to a person at a terminal.
    expect(cli.calls.flat()).not.toContain("-y");
  });

  it("refuses an install the marketplaces don't offer, an ambiguous one, or an installed one", async () => {
    const cli = new FakeCli(PLUGINS, [
      { pluginId: "dup@a", name: "dup", marketplaceName: "a" },
      { pluginId: "dup@b", name: "dup", marketplaceName: "b" },
    ]);
    expect((await installPlugin(cli, "nope")).text).toMatch(/^No marketplace offers/);
    expect((await installPlugin(cli, "dup")).text).toBe(
      "Several marketplaces offer dup: dup@a, dup@b. Name one.",
    );
    expect((await installPlugin(cli, "notes")).text).toBe(
      "notes@acme is already installed (project).",
    );
    expect(cli.calls.some((call) => call[1] === "install")).toBe(false);
  });

  it("adds, updates and removes marketplaces, never teleclaude's", async () => {
    const cli = new FakeCli(PLUGINS);
    expect(await addMarketplace(cli, "acme/more")).toBe(
      "✓ ✔ Successfully added marketplace: acme/more",
    );
    expect(cli.calls).toContainEqual(["plugin", "marketplace", "add", "acme/more"]);
    expect(await addMarketplace(cli, "-y")).toMatch(/isn't a marketplace's source/);
    expect(await updateMarketplaces(cli, "acme")).toBe("✓ Marketplace acme updated.");
    expect(cli.calls).toContainEqual(["plugin", "marketplace", "update", "acme"]);
    const kept = await removeMarketplace(cli, "teleclaude");
    expect(kept.changed).toBe(false);
    expect(kept.text).toMatch(/^Not removed: teleclaude comes from teleclaude/);
    expect((await removeMarketplace(cli, "hosted")).text).toBe(
      "No marketplace is called hosted: see /plugin marketplace.",
    );
    expect(await removeMarketplace(cli, "acme")).toEqual({
      text: "✓ Marketplace acme removed.",
      changed: true,
    });
    expect(cli.calls).toContainEqual(["plugin", "marketplace", "remove", "acme"]);
  });
});
