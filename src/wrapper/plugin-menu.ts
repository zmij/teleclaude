/**
 * `/plugin` without arguments: Claude Code's plugin screen as one Telegram
 * message with buttons, edited in place as the owner moves through it (the
 * wrapper's buttons are the owner's only). The top lists the installed
 * plugins and the marketplace actions; a plugin's page offers Update,
 * Enable or Disable, Uninstall (after a confirmation), Reload and Back.
 *
 * Buttons carry the menu's number and a plugin's place in the list the menu
 * last showed, never a name: a press under an earlier menu is ignored, and
 * every action is checked against the installed list again.
 */
import type { AskButton } from "./asks.js";
import {
  type InstalledPlugin,
  keptHere,
  listPlugins,
  managedElsewhere,
  type PluginCli,
  setPluginEnabled,
  uninstallPlugin,
  updateMarketplaces,
  updatePlugins,
} from "./harness-commands.js";

export interface PluginMenuDeps {
  cli: PluginCli;
  /** Sends the menu's message; its id, or undefined on failure. */
  send(text: string, buttons: AskButton[][]): Promise<number | undefined>;
  edit(messageId: number, text: string, buttons: AskButton[][] | undefined): Promise<void>;
  /** Reloads the session's plugins (written to claude like a message). */
  reload(): void;
}

/** The prefix of the menu's button labels. */
export const PLUGIN_MENU_PREFIX = "plg:";

type Page =
  | { kind: "top" }
  | { kind: "plugin"; id: string }
  | { kind: "confirm-uninstall"; id: string };

export class PluginMenu {
  readonly #deps: PluginMenuDeps;
  /** The current menu's number: presses under an earlier one are ignored. */
  #n = 0;
  #messageId: number | undefined;
  #plugins: InstalledPlugin[] = [];
  /** One action at a time. */
  #busy: Promise<void> = Promise.resolve();

  constructor(deps: PluginMenuDeps) {
    this.#deps = deps;
  }

  /** Opens a new menu at its top (the previous one stops answering). */
  open(): Promise<void> {
    return this.#serial(async () => {
      this.#n += 1;
      this.#messageId = undefined;
      const view = await this.#view({ kind: "top" });
      this.#messageId = await this.#deps.send(view.text, view.buttons ?? []);
    });
  }

  /** A press under the menu's message; false when the label isn't the menu's. */
  onPress(label: string): boolean {
    if (!label.startsWith(PLUGIN_MENU_PREFIX)) {
      return false;
    }
    const match = /^plg:(\d+):([a-z-]+)(?::(\d+))?$/.exec(label);
    if (match === null || Number(match[1]) !== this.#n || this.#messageId === undefined) {
      return true;
    }
    const action = match[2] ?? "";
    const index = match[3] === undefined ? undefined : Number(match[3]);
    void this.#serial(() =>
      this.#act(action, index).catch(async (error: unknown) => {
        const messageId = this.#messageId;
        if (messageId !== undefined) {
          await this.#deps.edit(messageId, `⚠️ ${(error as Error).message}`, [
            [this.#button("Back", "top"), this.#button("Close", "close")],
          ]);
        }
      }),
    );
    return true;
  }

  async #act(action: string, index: number | undefined): Promise<void> {
    const messageId = this.#messageId;
    if (messageId === undefined) {
      return;
    }
    const plugin = index === undefined ? undefined : this.#plugins[index];
    let page: Page = { kind: "top" };
    let note: string | undefined;
    switch (action) {
      case "top":
        break;
      case "close":
        this.#n += 1;
        await this.#deps.edit(messageId, "Plugins: closed.", undefined);
        return;
      case "markets":
        note = await updateMarketplaces(this.#deps.cli);
        break;
      case "reload":
        this.#deps.reload();
        note = "Reloading the session's plugins.";
        if (plugin !== undefined) {
          page = { kind: "plugin", id: plugin.id };
        }
        break;
      case "open":
      case "update":
      case "toggle":
      case "uninstall":
      case "confirm": {
        if (plugin === undefined) {
          break;
        }
        page = { kind: "plugin", id: plugin.id };
        if (action === "update") {
          note = (await updatePlugins(this.#deps.cli, plugin.id)).text;
        } else if (action === "toggle") {
          note = (await setPluginEnabled(this.#deps.cli, plugin.id, !plugin.enabled)).text;
        } else if (action === "uninstall") {
          page = { kind: "confirm-uninstall", id: plugin.id };
        } else if (action === "confirm") {
          const result = await uninstallPlugin(this.#deps.cli, plugin.id);
          note = result.text;
          if (result.changed) {
            page = { kind: "top" };
          }
        }
        break;
      }
      default:
        return;
    }
    const view = await this.#view(page, note);
    await this.#deps.edit(messageId, view.text, view.buttons);
  }

  /** A page's text and buttons, from the installed list as it is now. */
  async #view(
    page: Page,
    note?: string,
  ): Promise<{ text: string; buttons: AskButton[][] | undefined }> {
    const head = note === undefined || note === "" ? "" : `${note}\n\n`;
    try {
      this.#plugins = await listPlugins(this.#deps.cli);
    } catch (error) {
      return {
        text: `${head}⚠️ ${(error as Error).message}`,
        buttons: [[this.#button("Try again", "top"), this.#button("Close", "close")]],
      };
    }
    const index =
      page.kind === "top" ? -1 : this.#plugins.findIndex((plugin) => plugin.id === page.id);
    const plugin = index < 0 ? undefined : this.#plugins[index];
    if (plugin === undefined) {
      return this.#top(head);
    }
    if (page.kind === "confirm-uninstall") {
      return {
        text: `${head}Uninstall ${plugin.id} (${plugin.scope})? Its data folder goes too.`,
        buttons: [
          [this.#button("Yes, uninstall", "confirm", index), this.#button("Back", "open", index)],
        ],
      };
    }
    const kept = keptHere(plugin);
    const actions: AskButton[] = [];
    if (!managedElsewhere(plugin)) {
      actions.push(this.#button("Update", "update", index));
    }
    if (!plugin.enabled) {
      actions.push(this.#button("Enable", "toggle", index));
    } else if (kept === undefined) {
      actions.push(this.#button("Disable", "toggle", index));
    }
    if (kept === undefined) {
      actions.push(this.#button("Uninstall", "uninstall", index));
    }
    const lines = [
      `${head}${plugin.id}`,
      `Version: ${plugin.version}`,
      `Scope: ${plugin.scope}`,
      `State: ${plugin.enabled ? "enabled" : "disabled"}`,
      ...(kept === undefined ? [] : [`(${kept}.)`]),
    ];
    return {
      text: lines.join("\n"),
      buttons: [
        ...(actions.length === 0 ? [] : [actions]),
        [this.#button("Reload plugins", "reload", index), this.#button("Back", "top")],
      ],
    };
  }

  #top(head: string): { text: string; buttons: AskButton[][] } {
    const rows = this.#plugins.map((plugin, index) => [
      this.#button(
        `${plugin.enabled ? "●" : "○"} ${plugin.id}${plugin.version === "unknown" ? "" : ` ${plugin.version}`}`,
        "open",
        index,
      ),
    ]);
    return {
      text: `${head}Plugins: ${this.#plugins.length} installed (● enabled, ○ disabled). Pick one to manage it.`,
      buttons: [
        ...rows,
        [this.#button("Update marketplaces", "markets"), this.#button("Reload plugins", "reload")],
        [this.#button("Close", "close")],
      ],
    };
  }

  #button(text: string, action: string, index?: number): AskButton {
    return {
      text,
      label: `${PLUGIN_MENU_PREFIX}${this.#n}:${action}${index === undefined ? "" : `:${index}`}`,
    };
  }

  #serial(task: () => Promise<void>): Promise<void> {
    const next = this.#busy.then(task, task);
    this.#busy = next.catch(() => undefined);
    return next;
  }
}
