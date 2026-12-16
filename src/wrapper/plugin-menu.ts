/**
 * `/plugin` without arguments: Claude Code's plugin screen as one Telegram
 * message with buttons, edited in place as the owner moves through it (the
 * wrapper's buttons are the owner's only). The top lists the installed
 * plugins and the marketplace actions; a plugin's page offers Update,
 * Enable or Disable, Uninstall (after a confirmation), Reload and Back.
 * Marketplaces lists the configured marketplaces: each one's page browses
 * the plugins it offers (a page at a time) to install one, and updates or
 * removes it (after a confirmation). `/plugin search <words>` opens the menu
 * at the plugins on offer that match, `/plugin install <name>` at the
 * install's outcome.
 *
 * A plugin whose marketplace declares a command to install it shows that
 * command, exactly as the CLI reported it, with Accept and install and
 * Cancel: only the owner's press accepts it, by its sha256, for exactly that
 * command. After an install, the options the plugin declares (`userConfig`)
 * and that aren't set are asked for one at a time (plugin-options.ts); a
 * plugin's page has Options to see and change them later.
 *
 * Buttons carry the menu's number and a place in the list the menu last
 * showed, never a name: a press under an earlier menu is ignored, and every
 * action is checked against the CLI's lists again.
 */
import type { AskButton } from "./asks.js";
import {
  type AvailablePlugin,
  firstLine,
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
  type ShownCommand,
  searchAvailable,
  setPluginEnabled,
  uninstallPlugin,
  updateMarketplaces,
  updatePlugins,
} from "./harness-commands.js";
import {
  optionProblem,
  optionPrompt,
  type PluginOption,
  type PluginOptions,
  readOptions,
  saveOption,
} from "./plugin-options.js";

export interface PluginMenuDeps {
  cli: PluginCli;
  /** Sends the menu's message; its id, or undefined on failure. */
  send(text: string, buttons: AskButton[][]): Promise<number | undefined>;
  edit(messageId: number, text: string, buttons: AskButton[][] | undefined): Promise<void>;
  /** Reloads the session's plugins (written to claude like a message). */
  reload(): void;
  /** The time, in ms (for how long an option waits for its answer). */
  now?(): number;
  /** Runs `run` after `ms`, unless cancelled (an option's wait); setTimeout when not given. */
  setTimer?(ms: number, run: () => void): { cancel(): void };
}

/** The prefix of the menu's button labels. */
export const PLUGIN_MENU_PREFIX = "plg:";
/** Plugins on offer per page of a marketplace's (or a search's) list. */
export const BROWSE_PAGE = 8;
/** The longest description a plugin on offer shows. */
const MAX_DESCRIPTION = 600;
/** The longest plugin name a button shows. */
const MAX_BUTTON_NAME = 40;
/** The longest command shown to accept: Telegram takes 4096 characters a message, with the rest. */
export const MAX_SHOWN_COMMAND = 3_000;
/**
 * How long an option waits for its answer: after it, the asking stops (the
 * rest of a walk too), the owner is told which options are left unset, and
 * their next message is claude's again.
 */
export const OPTION_WAIT_MS = 10 * 60_000;

type Page =
  | { kind: "top" }
  | { kind: "plugin"; id: string }
  | { kind: "confirm-uninstall"; id: string }
  | { kind: "markets" }
  | { kind: "market"; name: string }
  | { kind: "confirm-remove"; name: string }
  | { kind: "browse"; page: number }
  | { kind: "offer"; index: number }
  | { kind: "accept" }
  | { kind: "options"; id: string }
  | { kind: "option" };

/** An install waiting for the owner to accept the command its marketplace declares. */
interface PendingAccept {
  id: string;
  scope: InstallScope;
  shown: ShownCommand;
  /** Where Cancel goes. */
  back: Page;
}

/** Options being asked for: a walk through the unset ones after an install, or one picked. */
interface Asking {
  options: PluginOptions;
  /** The keys to ask, in order. */
  keys: string[];
  at: number;
  /** After an install (walk on to the next), or one picked from the options' page. */
  walk: boolean;
  /** When the current option was asked (it waits OPTION_WAIT_MS for a message). */
  since: number;
}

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
  #pending: PendingAccept | undefined;
  #askingNow: Asking | undefined;
  /** The current option's wait: its end stops the asking. */
  #askingTimer: { cancel(): void } | undefined;
  /** The options' page's plugin, and its options as last read. */
  #options: PluginOptions | undefined;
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

  /**
   * Opens a new menu at an install's outcome: the plugin's page (and its
   * options), or the command its marketplace declares, to accept.
   */
  install(name: string, scope: InstallScope = "user"): Promise<void> {
    return this.#start(async () => {
      const step = await this.#install(name, scope, { kind: "top" });
      return this.#view(step.page, step.note);
    });
  }

  /**
   * The owner's message while an option waits for its answer: taken as the
   * value (it never reaches claude). "secret" when the option is sensitive:
   * the caller deletes the message from the chat at once. Undefined when no
   * option waits (or it waited too long).
   */
  takeText(text: string): "secret" | "plain" | undefined {
    const asking = this.#asking;
    const option = asking === undefined ? undefined : this.#current(asking);
    if (asking === undefined || option === undefined || this.#messageId === undefined) {
      return undefined;
    }
    if (this.#now() - asking.since > OPTION_WAIT_MS) {
      this.#asking = undefined;
      return undefined;
    }
    void this.#serial(() =>
      this.#answer(asking, option, text, true).catch(async (error: unknown) => {
        await this.#show(this.#failed(error), true);
      }),
    );
    return option.sensitive ? "secret" : "plain";
  }

  /** Whether an option waits for its answer as a message. */
  get asking(): boolean {
    const asking = this.#asking;
    return asking !== undefined && this.#now() - asking.since <= OPTION_WAIT_MS;
  }

  #now(): number {
    return this.#deps.now?.() ?? Date.now();
  }

  /** The option asked for, if any; setting it (re)starts its wait. */
  get #asking(): Asking | undefined {
    return this.#askingNow;
  }

  set #asking(asking: Asking | undefined) {
    this.#askingTimer?.cancel();
    this.#askingTimer = undefined;
    this.#askingNow = asking;
    if (asking === undefined) {
      return;
    }
    const run = () => {
      void this.#serial(() => this.#timedOut(asking));
    };
    const setTimer = this.#deps.setTimer;
    if (setTimer !== undefined) {
      this.#askingTimer = setTimer(OPTION_WAIT_MS, run);
    } else {
      const timer = setTimeout(run, OPTION_WAIT_MS);
      timer.unref?.();
      this.#askingTimer = { cancel: () => clearTimeout(timer) };
    }
  }

  /**
   * No answer in OPTION_WAIT_MS: the asking stops, the rest of a walk with
   * it, and the menu says which options are left unset.
   */
  async #timedOut(asking: Asking): Promise<void> {
    if (this.#askingNow !== asking) {
      return;
    }
    this.#asking = undefined;
    const left = asking.keys
      .slice(asking.at)
      .map((key) => asking.options.options.find((option) => option.key === key))
      .filter(
        (option): option is PluginOption =>
          option !== undefined && !asking.options.configured.has(option.key),
      )
      .map((option) => option.title);
    const minutes = Math.round(OPTION_WAIT_MS / 60_000);
    const note = `⏱ No answer in ${minutes} minutes, so the options stopped. ${
      left.length === 0 ? "Nothing is left unset." : `Left unset: ${left.join(", ")}.`
    } The plugin's Options button sets them later.`;
    const view = await this.#view({ kind: "plugin", id: asking.options.id }, note);
    await this.#show(view);
  }

  #start(view: () => Promise<View>): Promise<void> {
    return this.#serial(async () => {
      this.#n += 1;
      this.#messageId = undefined;
      this.#browse = undefined;
      this.#pending = undefined;
      this.#asking = undefined;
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
      this.#pending = undefined;
      this.#asking = undefined;
      await this.#deps.edit(messageId, "Plugins: closed.", undefined);
      return;
    }
    if (!action.startsWith("opt-")) {
      // Any other press leaves the option that waited for a message.
      this.#asking = undefined;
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
        return this.#install(offer.id, scope, { kind: "offer", index: index ?? 0 });
      }
      case "acc": {
        const pending = this.#pending;
        if (pending === undefined) {
          return { page: { kind: "top" } };
        }
        return this.#install(pending.id, pending.scope, pending.back, pending.shown.sha256);
      }
      case "acc-no": {
        const back = this.#pending?.back ?? { kind: "top" };
        this.#pending = undefined;
        return { page: back, note: "Not installed: the command was not accepted." };
      }
      case "options":
        return plugin === undefined
          ? { page: { kind: "top" } }
          : { page: { kind: "options", id: plugin.id } };
      case "opt": {
        const options = this.#options;
        const option = index === undefined ? undefined : options?.options[index];
        if (options === undefined || option === undefined) {
          return { page: { kind: "top" } };
        }
        this.#asking = {
          options,
          keys: [option.key],
          at: 0,
          walk: false,
          since: this.#now(),
        };
        return { page: { kind: "option" } };
      }
      case "opt-pick":
      case "opt-default":
      case "opt-skip": {
        const asking = this.#asking;
        const option = asking === undefined ? undefined : this.#current(asking);
        if (asking === undefined || option === undefined) {
          return { page: { kind: "top" } };
        }
        if (action === "opt-skip") {
          return this.#next(asking, `${option.title}: left as it was.`);
        }
        const value =
          action === "opt-default"
            ? option.default
            : index === undefined
              ? undefined
              : option.choices?.[index];
        if (value === undefined) {
          return { page: { kind: "option" } };
        }
        await this.#answer(asking, option, value, false);
        return undefined;
      }
      case "opt-done": {
        const id = this.#asking?.options.id ?? this.#options?.id;
        this.#asking = undefined;
        return { page: id === undefined ? { kind: "top" } : { kind: "plugin", id } };
      }
      default:
        return undefined;
    }
  }

  /**
   * Runs an install (with `accept`, the sha256 of the command the owner
   * accepted): the plugin's page after it, its unset options asked for, or
   * the command its marketplace declares, to accept.
   */
  async #install(
    name: string,
    scope: InstallScope,
    back: Page,
    accept?: string,
  ): Promise<{ page: Page; note?: string }> {
    const cli = this.#deps.cli;
    const result = await installPlugin(cli, name, scope, accept);
    this.#pending = undefined;
    if (result.shown !== undefined && result.id !== undefined) {
      if (result.shown.command.length > MAX_SHOWN_COMMAND) {
        return {
          page: back,
          note: `${result.id} is installed by running a command too long to show here (${result.shown.command.length} characters): install it in a terminal, where Claude Code shows it in full.`,
        };
      }
      this.#pending = { id: result.id, scope, shown: result.shown, back };
      return {
        page: { kind: "accept" },
        ...(result.commandChanged === true && {
          note: "⚠️ The marketplace's command changed since it was shown, so nothing was run. This is the command it declares now.",
        }),
      };
    }
    if (!result.changed || result.id === undefined) {
      return { page: back, note: result.text };
    }
    // It is installed now: off the list on offer, onto its own page.
    const offered = this.#browse?.items.findIndex((plugin) => plugin.id === result.id) ?? -1;
    if (offered >= 0) {
      this.#browse?.items.splice(offered, 1);
    }
    const note = `${result.text}\nThe session uses it once its plugins are reloaded.`;
    if (result.unsetOptions === 0) {
      return { page: { kind: "plugin", id: result.id }, note };
    }
    let options: PluginOptions;
    try {
      options = await readOptions(cli, result.id);
    } catch (error) {
      return {
        page: { kind: "plugin", id: result.id },
        note: `${note}\n⚠️ ${(error as Error).message}`,
      };
    }
    const keys = options.options
      .filter((option) => !options.configured.has(option.key))
      .map((option) => option.key);
    if (keys.length === 0) {
      return { page: { kind: "plugin", id: result.id }, note };
    }
    this.#asking = { options, keys, at: 0, walk: true, since: this.#now() };
    return {
      page: { kind: "option" },
      note: `${note}\nIt has ${keys.length} option${keys.length === 1 ? "" : "s"} to set.`,
    };
  }

  #current(asking: Asking): PluginOption | undefined {
    const key = asking.keys[asking.at];
    return asking.options.options.find((option) => option.key === key);
  }

  /** After an option: the next one of a walk, else the options' page. */
  #next(asking: Asking, note: string): { page: Page; note?: string } {
    if (asking.walk && asking.at + 1 < asking.keys.length) {
      this.#asking = { ...asking, at: asking.at + 1, since: this.#now() };
      return { page: { kind: "option" }, note };
    }
    this.#asking = undefined;
    return asking.walk
      ? {
          page: { kind: "plugin", id: asking.options.id },
          note: `${note}\nThe options apply once the session's plugins are reloaded.`,
        }
      : { page: { kind: "options", id: asking.options.id }, note };
  }

  /**
   * An answer to the option asked: checked, then saved through the CLI, and
   * the menu moves on (or asks again, saying why). A secret is never shown,
   * logged or kept: only the CLI gets it, on its stdin.
   */
  async #answer(
    asking: Asking,
    option: PluginOption,
    value: string,
    typed: boolean,
  ): Promise<void> {
    if (this.#asking !== asking) {
      return;
    }
    const problem = optionProblem(option, value);
    let step: { page: Page; note?: string };
    if (problem !== undefined) {
      this.#asking = { ...asking, since: this.#now() };
      step = { page: { kind: "option" }, note: `⚠️ Not saved: ${problem}` };
    } else {
      const saved = await saveOption(
        this.#deps.cli,
        asking.options.id,
        option.key,
        option.type === "number" || option.type === "boolean" ? value.trim() : value,
        option.sensitive,
      );
      if (!saved.saved) {
        this.#asking = { ...asking, since: this.#now() };
        step = { page: { kind: "option" }, note: `⚠️ Not saved: ${saved.refused ?? "refused"}` };
      } else {
        asking.options.configured.add(option.key);
        if (!option.sensitive) {
          asking.options.values.set(option.key, value);
        }
        step = this.#next(asking, `✓ ${option.title} saved.`);
      }
    }
    const view = await this.#view(step.page, step.note);
    // A typed answer sits below the menu's message: the menu goes on below it.
    await this.#show(view, typed);
  }

  /** Shows a view: an edit of the menu's message, or (`below`) a new one after it. */
  async #show(view: View, below = false): Promise<void> {
    const messageId = this.#messageId;
    if (messageId === undefined) {
      return;
    }
    if (!below) {
      await this.#deps.edit(messageId, view.text, view.buttons);
      return;
    }
    await this.#deps.edit(messageId, "Plugins: continued below.", undefined);
    this.#messageId = await this.#deps.send(view.text, view.buttons ?? []);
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
        case "accept":
          return this.#acceptView(head);
        case "options":
          return await this.#optionsView(page.id, head);
        case "option":
          return this.#optionView(head);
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
    if (plugin.hasOptions === true && !managedElsewhere(plugin)) {
      actions.push(this.#button("Options", "options", index));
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

  /** The command a marketplace declares to install a plugin, exactly as the CLI showed it. */
  #acceptView(head: string): View {
    const pending = this.#pending;
    if (pending === undefined) {
      return {
        text: `${head}Nothing waits to be installed.`,
        buttons: [[this.#button("Back", "top")]],
      };
    }
    const what =
      pending.shown.kind === "command_source"
        ? "is installed by running this command"
        : `is fetched with this command (${pending.shown.kind})`;
    const lines = [
      `${head}${pending.id} ${what}, declared by its marketplace, on this machine:`,
      "",
      pending.shown.command,
      ...(pending.shown.mode === undefined ? [] : ["", `(mode: ${pending.shown.mode})`]),
      "",
      `Accept it and install ${pending.id} (${pending.scope})? Only this exact command is accepted (sha256 ${pending.shown.sha256.slice(0, 12)}…); if the marketplace changes it, it is shown again.`,
    ];
    return {
      text: lines.join("\n"),
      buttons: [[this.#button("Accept and install", "acc"), this.#button("Cancel", "acc-no")]],
    };
  }

  /** A plugin's options: what each is set to (never a secret's value), to change one. */
  async #optionsView(id: string, head: string): Promise<View> {
    const options = await readOptions(this.#deps.cli, id);
    this.#options = options;
    this.#plugins = await listPlugins(this.#deps.cli);
    const index = this.#plugins.findIndex((plugin) => plugin.id === id);
    const back = index < 0 ? this.#button("Back", "top") : this.#button("Back", "open", index);
    if (options.options.length === 0) {
      return { text: `${head}${id} has no options.`, buttons: [[back]] };
    }
    const lines = options.options.map((option) => {
      const value = option.sensitive
        ? options.configured.has(option.key)
          ? "🔒 set"
          : "🔒 not set"
        : options.configured.has(option.key)
          ? (options.values.get(option.key) ?? "set")
          : `not set${option.default === undefined ? "" : ` (default ${option.default})`}`;
      return `• ${option.title}${option.required ? " (required)" : ""}: ${value}`;
    });
    return {
      text: `${head}${id}: options\n${lines.join("\n")}\n\nPick one to set it.`,
      buttons: [
        ...options.options.map((option, at) => [
          this.#button(`${option.sensitive ? "🔒 " : ""}${option.title}`, "opt", at),
        ]),
        [back],
      ],
    };
  }

  /** The option asked for: its prompt, with its choices, default and Skip as buttons. */
  #optionView(head: string): View {
    const asking = this.#asking;
    const option = asking === undefined ? undefined : this.#current(asking);
    if (asking === undefined || option === undefined) {
      return { text: `${head}No option is asked for.`, buttons: [[this.#button("Back", "top")]] };
    }
    const step = asking.walk ? { at: asking.at + 1, of: asking.keys.length } : undefined;
    const current =
      !option.sensitive && asking.options.configured.has(option.key)
        ? asking.options.values.get(option.key)
        : undefined;
    const choices = (option.choices ?? []).map((choice, at) =>
      this.#button(choice, "opt-pick", at),
    );
    const rows: AskButton[][] = [];
    for (let at = 0; at < choices.length; at += 4) {
      rows.push(choices.slice(at, at + 4));
    }
    const actions = [
      ...(option.default !== undefined && option.choices === undefined
        ? [this.#button(`Default: ${firstLine(option.default).slice(0, 30)}`, "opt-default")]
        : []),
      ...(!option.required || asking.options.configured.has(option.key)
        ? [this.#button(asking.walk ? "Skip" : "Keep as it is", "opt-skip")]
        : []),
    ];
    return {
      text: `${head}${asking.options.id}\n${optionPrompt(option, step)}${current === undefined ? "" : `\nNow: ${current}`}`,
      buttons: [
        ...rows,
        ...(actions.length === 0 ? [] : [actions]),
        [this.#button(asking.walk ? "Stop asking" : "Back", "opt-done")],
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
