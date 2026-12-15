/**
 * `/plugin` without arguments: Claude Code's plugin screen as one Telegram
 * message with buttons, edited in place as the owner moves through it (the
 * wrapper's buttons are the owner's only). The top lists the installed
 * plugins and the marketplace actions; a plugin's page offers Update,
 * Enable or Disable, Uninstall (after a confirmation), Reload and Back.
 * Marketplaces lists the configured marketplaces: each one's page browses
 * the plugins it offers (a page at a time) to install one, and updates or
 * removes it (after a confirmation). `/plugin search <words>` opens the menu
 * at the plugins on offer that match.
 *
 * Buttons carry the menu's number and a place in the list the menu last
 * showed, never a name: a press under an earlier menu is ignored, and every
 * action is checked against the CLI's lists again.
 */
import type { AskButton } from "./asks.js";
import {
  type AvailablePlugin,
  INSTALL_SCOPES,
  type InstalledPlugin,
  type InstallScope,
  installPlugin,
  keptHere,
  listAvailable,
  listMarketplaces,
  listPlugins,
  type Marketplace,
  managedElsewhere,
  marketplaceKept,
  type PluginCli,
  removeMarketplace,
  searchAvailable,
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
/** Plugins on offer per page of a marketplace's (or a search's) list. */
export const BROWSE_PAGE = 8;
/** The longest description a plugin on offer shows. */
const MAX_DESCRIPTION = 600;
/** The longest plugin name a button shows. */
const MAX_BUTTON_NAME = 40;

type Page =
  | { kind: "top" }
  | { kind: "plugin"; id: string }
  | { kind: "confirm-uninstall"; id: string }
  | { kind: "markets" }
  | { kind: "market"; name: string }
  | { kind: "confirm-remove"; name: string }
  | { kind: "browse"; page: number }
  | { kind: "offer"; index: number };

/** What a list of plugins on offer shows: a marketplace's, or a search's. */
interface Browse {
  title: string;
  items: AvailablePlugin[];
  /** The marketplace it is the list of; none for a search (Back goes to the top). */
  market?: string;
}

interface View {
  text: string;
  buttons: AskButton[][] | undefined;
}

export class PluginMenu {
  readonly #deps: PluginMenuDeps;
  /** The current menu's number: presses under an earlier one are ignored. */
  #n = 0;
  #messageId: number | undefined;
  #plugins: InstalledPlugin[] = [];
  #markets: Marketplace[] = [];
  #browse: Browse | undefined;
  /** One action at a time. */
  #busy: Promise<void> = Promise.resolve();

  constructor(deps: PluginMenuDeps) {
    this.#deps = deps;
  }

  /** Opens a new menu at its top (the previous one stops answering). */
  open(): Promise<void> {
    return this.#start(() => this.#view({ kind: "top" }));
  }

  /** Opens a new menu at the plugins on offer that match a search. */
  search(query: string): Promise<void> {
    return this.#start(async () => {
      const found = searchAvailable(await listAvailable(this.#deps.cli), query);
      this.#browse = { title: `Plugins matching “${query}”`, items: found };
      return this.#view({ kind: "browse", page: 0 });
    });
  }

  #start(view: () => Promise<View>): Promise<void> {
    return this.#serial(async () => {
      this.#n += 1;
      this.#messageId = undefined;
      this.#browse = undefined;
      let shown: View;
      try {
        shown = await view();
      } catch (error) {
        shown = this.#failed(error);
      }
      this.#messageId = await this.#deps.send(shown.text, shown.buttons ?? []);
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
          const view = this.#failed(error);
          await this.#deps.edit(messageId, view.text, view.buttons);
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
    if (action === "close") {
      this.#n += 1;
      await this.#deps.edit(messageId, "Plugins: closed.", undefined);
      return;
    }
    const step = await this.#step(action, index);
    if (step === undefined) {
      return;
    }
    const view = await this.#view(step.page, step.note);
    await this.#deps.edit(messageId, view.text, view.buttons);
  }

  /** What a press does: the page to show next, and a note above it. */
  async #step(
    action: string,
    index: number | undefined,
  ): Promise<{ page: Page; note?: string } | undefined> {
    const cli = this.#deps.cli;
    const plugin = index === undefined ? undefined : this.#plugins[index];
    const market = index === undefined ? undefined : this.#markets[index];
    const offer = index === undefined ? undefined : this.#browse?.items[index];
    switch (action) {
      case "top":
        return { page: { kind: "top" } };
      case "markets":
        return { page: { kind: "top" }, note: await updateMarketplaces(cli) };
      case "reload":
        this.#deps.reload();
        return {
          page: plugin === undefined ? { kind: "top" } : { kind: "plugin", id: plugin.id },
          note: "Reloading the session's plugins.",
        };
      case "open":
      case "update":
      case "toggle":
      case "uninstall":
      case "confirm":
        return plugin === undefined ? { page: { kind: "top" } } : this.#onPlugin(action, plugin);
      case "mkts":
        return { page: { kind: "markets" } };
      case "mkts-up":
        return { page: { kind: "markets" }, note: await updateMarketplaces(cli) };
      case "mkt":
      case "mkt-up":
      case "mkt-rm":
      case "mkt-rm-ok":
      case "browse":
        return market === undefined
          ? { page: { kind: "markets" } }
          : this.#onMarket(action, market);
      case "page":
        return this.#browse === undefined
          ? { page: { kind: "top" } }
          : { page: { kind: "browse", page: index ?? 0 } };
      case "offer":
        return offer === undefined || index === undefined
          ? { page: { kind: "top" } }
          : { page: { kind: "offer", index } };
      case "inst-user":
      case "inst-project":
      case "inst-local": {
        if (offer === undefined) {
          return { page: { kind: "top" } };
        }
        const scope = action.slice("inst-".length) as InstallScope;
        const result = await installPlugin(cli, offer.id, scope);
        if (!result.changed) {
          return { page: { kind: "offer", index: index ?? 0 }, note: result.text };
        }
        // It is installed now: off the list on offer, onto its own page.
        this.#browse?.items.splice(index ?? 0, 1);
        return {
          page: { kind: "plugin", id: result.id ?? offer.id },
          note: `${result.text}\nThe session uses it once its plugins are reloaded.`,
        };
      }
      default:
        return undefined;
    }
  }

  async #onPlugin(action: string, plugin: InstalledPlugin): Promise<{ page: Page; note?: string }> {
    const cli = this.#deps.cli;
    switch (action) {
      case "update":
        return {
          page: { kind: "plugin", id: plugin.id },
          note: (await updatePlugins(cli, plugin.id)).text,
        };
      case "toggle":
        return {
          page: { kind: "plugin", id: plugin.id },
          note: (await setPluginEnabled(cli, plugin.id, !plugin.enabled)).text,
        };
      case "uninstall":
        return { page: { kind: "confirm-uninstall", id: plugin.id } };
      case "confirm": {
        const result = await uninstallPlugin(cli, plugin.id);
        return {
          page: result.changed ? { kind: "top" } : { kind: "plugin", id: plugin.id },
          note: result.text,
        };
      }
      default:
        return { page: { kind: "plugin", id: plugin.id } };
    }
  }

  async #onMarket(action: string, market: Marketplace): Promise<{ page: Page; note?: string }> {
    const cli = this.#deps.cli;
    switch (action) {
      case "mkt-up":
        return {
          page: { kind: "market", name: market.name },
          note: await updateMarketplaces(cli, market.name),
        };
      case "mkt-rm":
        return { page: { kind: "confirm-remove", name: market.name } };
      case "mkt-rm-ok": {
        const result = await removeMarketplace(cli, market.name);
        return {
          page: result.changed ? { kind: "markets" } : { kind: "market", name: market.name },
          note: result.text,
        };
      }
      case "browse": {
        const items = (await listAvailable(cli)).filter(
          (plugin) => plugin.marketplace === market.name,
        );
        this.#browse = { title: market.name, items, market: market.name };
        return { page: { kind: "browse", page: 0 } };
      }
      default:
        return { page: { kind: "market", name: market.name } };
    }
  }

  /** A page's text and buttons, from the CLI's lists as they are now. */
  async #view(page: Page, note?: string): Promise<View> {
    const head = note === undefined || note === "" ? "" : `${note}\n\n`;
    try {
      switch (page.kind) {
        case "markets":
        case "market":
        case "confirm-remove":
          return await this.#marketView(page, head);
        case "browse":
          return this.#browseView(page.page, head);
        case "offer":
          return this.#offerView(page.index, head);
        default:
          return await this.#pluginView(page, head);
      }
    } catch (error) {
      return this.#failed(error, head);
    }
  }

  async #pluginView(page: Page, head: string): Promise<View> {
    this.#plugins = await listPlugins(this.#deps.cli);
    const id = page.kind === "plugin" || page.kind === "confirm-uninstall" ? page.id : undefined;
    const index = id === undefined ? -1 : this.#plugins.findIndex((plugin) => plugin.id === id);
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

  #top(head: string): View {
    const rows = this.#plugins.map((plugin, index) => [
      this.#button(
        `${plugin.enabled ? "●" : "○"} ${plugin.id}${plugin.version === "unknown" ? "" : ` ${plugin.version}`}`,
        "open",
        index,
      ),
    ]);
    return {
      text: `${head}Plugins: ${this.#plugins.length} installed (● enabled, ○ disabled). Pick one to manage it, or Marketplaces to install one.`,
      buttons: [
        ...rows,
        [this.#button("Marketplaces", "mkts"), this.#button("Update marketplaces", "markets")],
        [this.#button("Reload plugins", "reload"), this.#button("Close", "close")],
      ],
    };
  }

  async #marketView(
    page: Extract<Page, { kind: "markets" | "market" | "confirm-remove" }>,
    head: string,
  ): Promise<View> {
    const available = await listAvailable(this.#deps.cli);
    this.#markets = await listMarketplaces(this.#deps.cli, available);
    const offered = (name: string) =>
      available.filter((plugin) => plugin.marketplace === name).length;
    const index =
      page.kind === "markets" ? -1 : this.#markets.findIndex((entry) => entry.name === page.name);
    const market = index < 0 ? undefined : this.#markets[index];
    if (market === undefined) {
      return {
        text: `${head}Marketplaces: ${this.#markets.length}. Pick one to browse its plugins and install one. To add one: /plugin marketplace add <owner/repo|url|path>`,
        buttons: [
          ...this.#markets.map((entry, at) => [
            this.#button(`${entry.name} (${offered(entry.name)})`, "mkt", at),
          ]),
          [this.#button("Update all", "mkts-up"), this.#button("Back", "top")],
        ],
      };
    }
    if (page.kind === "confirm-remove") {
      return {
        text: `${head}Remove the marketplace ${market.name}? Plugins installed from it lose their source: Claude Code may uninstall them.`,
        buttons: [
          [this.#button("Yes, remove", "mkt-rm-ok", index), this.#button("Back", "mkt", index)],
        ],
      };
    }
    const kept = marketplaceKept(market, await listPlugins(this.#deps.cli));
    const count = offered(market.name);
    const actions = [
      ...(count === 0 ? [] : [this.#button("Browse plugins", "browse", index)]),
      this.#button("Update", "mkt-up", index),
      ...(kept === undefined ? [this.#button("Remove", "mkt-rm", index)] : []),
    ];
    const lines = [
      `${head}Marketplace ${market.name}`,
      ...(market.from === undefined ? [] : [`From: ${market.from}`]),
      `Plugins to install: ${count}`,
      ...(kept === undefined ? [] : [`(${kept}.)`]),
    ];
    return {
      text: lines.join("\n"),
      buttons: [actions, [this.#button("Back", "mkts")]],
    };
  }

  #browseView(page: number, head: string): View {
    const browse = this.#browse;
    if (browse === undefined) {
      return { text: `${head}Nothing to browse.`, buttons: [[this.#button("Back", "top")]] };
    }
    const pages = Math.max(1, Math.ceil(browse.items.length / BROWSE_PAGE));
    const at = Math.min(Math.max(0, page), pages - 1);
    const first = at * BROWSE_PAGE;
    const rows = browse.items
      .slice(first, first + BROWSE_PAGE)
      .map((plugin, offset) => [
        this.#button(
          plugin.id.length > MAX_BUTTON_NAME
            ? `${plugin.id.slice(0, MAX_BUTTON_NAME - 1)}…`
            : plugin.id,
          "offer",
          first + offset,
        ),
      ]);
    const nav = [
      ...(at > 0 ? [this.#button("‹ Previous", "page", at - 1)] : []),
      ...(at < pages - 1 ? [this.#button("Next ›", "page", at + 1)] : []),
    ];
    const back =
      browse.market === undefined ? this.#button("Back", "top") : this.#backToMarket(browse.market);
    const text =
      browse.items.length === 0
        ? `${head}${browse.title}: no plugins to install.`
        : `${head}${browse.title}: ${browse.items.length} to install${pages > 1 ? ` (page ${at + 1} of ${pages})` : ""}. Pick one to see it and install it.`;
    return {
      text,
      buttons: [...rows, ...(nav.length === 0 ? [] : [nav]), [back]],
    };
  }

  #offerView(index: number, head: string): View {
    const plugin = this.#browse?.items[index];
    if (plugin === undefined) {
      return {
        text: `${head}That plugin isn't on offer now.`,
        buttons: [[this.#button("Back", "top")]],
      };
    }
    const description =
      plugin.description === undefined
        ? undefined
        : plugin.description.length > MAX_DESCRIPTION
          ? `${plugin.description.slice(0, MAX_DESCRIPTION - 1)}…`
          : plugin.description;
    const facts = [
      ...(plugin.version === undefined ? [] : [`version ${plugin.version}`]),
      ...(plugin.installs === undefined
        ? []
        : [`${plugin.installs.toLocaleString("en-US")} installs`]),
    ];
    const lines = [
      `${head}${plugin.id}`,
      ...(facts.length === 0 ? [] : [facts.join(" · ")]),
      ...(description === undefined ? [] : ["", description]),
      "",
      "Install it for you (user), for this project (project, shared through its .claude/settings.json), or only for you in this project (local)?",
    ];
    return {
      text: lines.join("\n"),
      buttons: [
        INSTALL_SCOPES.map((scope) => this.#button(`Install: ${scope}`, `inst-${scope}`, index)),
        [this.#button("Back", "page", Math.floor(index / BROWSE_PAGE))],
      ],
    };
  }

  /** Back from a marketplace's list of plugins to its page (wherever it is listed now). */
  #backToMarket(name: string): AskButton {
    const index = this.#markets.findIndex((market) => market.name === name);
    return index < 0 ? this.#button("Back", "mkts") : this.#button("Back", "mkt", index);
  }

  #failed(error: unknown, head = ""): View {
    return {
      text: `${head}⚠️ ${(error as Error).message}`,
      buttons: [[this.#button("Back", "top"), this.#button("Close", "close")]],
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
