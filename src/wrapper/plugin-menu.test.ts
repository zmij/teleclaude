import { describe, expect, it } from "vitest";
import { FakeCli, PLUGINS } from "../../test/fixtures/fake-plugin-cli.js";
import type { AskButton } from "./asks.js";
import { PluginMenu } from "./plugin-menu.js";

function setup() {
  const cli = new FakeCli(PLUGINS);
  const screens: { id: number; text: string; buttons: AskButton[][] | undefined }[] = [];
  let reloads = 0;
  const menu = new PluginMenu({
    cli,
    send: async (text, buttons) => {
      screens.push({ id: 9, text, buttons });
      return 9;
    },
    edit: async (id, text, buttons) => {
      screens.push({ id, text, buttons });
    },
    reload: () => {
      reloads += 1;
    },
  });
  const last = () => {
    const screen = screens.at(-1);
    if (screen === undefined) {
      throw new Error("no screen");
    }
    return screen;
  };
  /** Presses the button with this text on the latest screen. */
  const press = async (text: string) => {
    const button = last()
      .buttons?.flat()
      .find((entry) => entry.text === text || entry.text.includes(text));
    if (button === undefined) {
      throw new Error(`no button ${text} on: ${JSON.stringify(last())}`);
    }
    expect(menu.onPress(button.label)).toBe(true);
    // The press runs in the background; the fake CLI answers at once.
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  const texts = () =>
    last()
      .buttons?.flat()
      .map((button) => button.text) ?? [];
  return { cli, menu, screens, last, press, texts, reloads: () => reloads };
}

describe("PluginMenu", () => {
  it("opens with the installed plugins and the marketplace actions", async () => {
    const { menu, last, texts } = setup();
    await menu.open();
    expect(last().text).toMatch(/^Plugins: 3 installed/);
    expect(texts()).toEqual([
      "● teleclaude@teleclaude 0.1.216",
      "○ notes@acme 1.2.0",
      "● cc-plugin-privacy@builtin",
      "Update marketplaces",
      "Reload plugins",
      "Close",
    ]);
  });

  it("walks a plugin's page in the same message: enable, update, reload, back", async () => {
    const { menu, screens, last, press, texts, cli, reloads } = setup();
    await menu.open();
    await press("notes@acme");
    expect(last().id).toBe(9);
    expect(last().text).toContain("State: disabled");
    expect(texts()).toEqual(["Update", "Enable", "Uninstall", "Reload plugins", "Back"]);
    await press("Enable");
    expect(last().text).toMatch(/^✓ notes@acme enabled\./);
    expect(texts()).toContain("Disable");
    await press("Update");
    expect(cli.calls).toContainEqual(["plugin", "update", "notes@acme"]);
    expect(last().text).toContain("1.2.0 → 1.2.0.1");
    await press("Reload plugins");
    expect(reloads()).toBe(1);
    await press("Back");
    expect(last().text).toMatch(/^Plugins: 3 installed/);
    // Every screen after the first is an edit of the same message.
    expect(screens.every((screen) => screen.id === 9)).toBe(true);
  });

  it("uninstalls only after a confirmation", async () => {
    const { menu, last, press, cli } = setup();
    await menu.open();
    await press("notes@acme");
    await press("Uninstall");
    expect(last().text).toMatch(/^Uninstall notes@acme \(project\)\?/);
    expect(cli.calls.some((call) => call[1] === "uninstall")).toBe(false);
    await press("Yes, uninstall");
    expect(cli.calls).toContainEqual(["plugin", "uninstall", "notes@acme", "--scope", "project"]);
    expect(last().text).toMatch(/^✓ notes@acme uninstalled\.\n\nPlugins: 2 installed/);
  });

  it("offers neither Disable nor Uninstall for teleclaude, nor Update for a built-in one", async () => {
    const { menu, press, texts, last } = setup();
    await menu.open();
    await press("teleclaude@teleclaude");
    expect(texts()).toEqual(["Update", "Reload plugins", "Back"]);
    expect(last().text).toContain("teleclaude carries this chat");
    await press("Back");
    await press("cc-plugin-privacy@builtin");
    expect(texts()).toEqual(["Reload plugins", "Back"]);
  });

  it("ignores presses under an earlier menu, and closes", async () => {
    const { menu, last, screens } = setup();
    await menu.open();
    const old = last().buttons?.[1]?.[0]?.label ?? "";
    await menu.open();
    const count = screens.length;
    expect(menu.onPress(old)).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screens.length).toBe(count);
    expect(menu.onPress("stop:1")).toBe(false);
    const close =
      last()
        .buttons?.flat()
        .find((button) => button.text === "Close")?.label ?? "";
    menu.onPress(close);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(last()).toEqual({ id: 9, text: "Plugins: closed.", buttons: undefined });
  });

  it("updates the marketplaces from the top", async () => {
    const { menu, press, cli, last } = setup();
    await menu.open();
    await press("Update marketplaces");
    expect(cli.calls).toContainEqual(["plugin", "marketplace", "update"]);
    expect(last().text).toMatch(/^✓ Marketplaces updated\./);
  });
});
