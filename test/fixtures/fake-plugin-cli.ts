/** A fake `claude plugin` CLI for the wrapper's plugin commands: never the real claude. */
import type { InstalledPlugin, PluginCli } from "../../src/wrapper/harness-commands.js";

/** A plugin on offer as `claude plugin list --json --available` reports it. */
export interface FakeOffer {
  pluginId: string;
  name: string;
  marketplaceName: string;
  description?: string;
  version?: string;
  installCount?: number;
}

/** A marketplace as `claude plugin marketplace list --json` reports it. */
export interface FakeMarketplace {
  name: string;
  source: string;
  repo?: string;
  url?: string;
  path?: string;
}

export class FakeCli implements PluginCli {
  /** Every call, as its arguments. */
  readonly calls: string[][] = [];
  plugins: InstalledPlugin[];
  offers: FakeOffer[];
  marketplaces: FakeMarketplace[];
  /** Failures by the call's words after `plugin` ("update notes@acme"), or its first one ("update"). */
  readonly fail = new Map<string, { code: number; stderr: string }>();

  constructor(
    plugins: InstalledPlugin[],
    offers: FakeOffer[] = OFFERS,
    marketplaces: FakeMarketplace[] = MARKETPLACES,
  ) {
    this.plugins = plugins.map((plugin) => ({ ...plugin }));
    this.offers = offers.map((offer) => ({ ...offer }));
    this.marketplaces = marketplaces.map((market) => ({ ...market }));
  }

  async run(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
    this.calls.push(args);
    const failure =
      this.fail.get(args.slice(1, 4).join(" ")) ??
      this.fail.get(args.slice(1, 3).join(" ")) ??
      this.fail.get(args[1] ?? "");
    if (failure !== undefined) {
      return { code: failure.code, stdout: "", stderr: failure.stderr };
    }
    const [, op, id] = args;
    const plugin = this.plugins.find((entry) => entry.id === id);
    switch (op) {
      case "list":
        return {
          code: 0,
          stdout: JSON.stringify(
            args.includes("--available")
              ? { installed: this.plugins, available: this.offers }
              : this.plugins,
          ),
          stderr: "",
        };
      case "update":
        if (plugin !== undefined) {
          plugin.version = `${plugin.version}.1`;
        }
        return { code: 0, stdout: `Updated ${id}`, stderr: "" };
      case "enable":
      case "disable":
        if (plugin !== undefined) {
          plugin.enabled = op === "enable";
        }
        return { code: 0, stdout: "", stderr: "" };
      case "uninstall":
        this.plugins = this.plugins.filter((entry) => entry.id !== id);
        return { code: 0, stdout: "", stderr: "" };
      case "install": {
        const offer = this.offers.find((entry) => entry.pluginId === id);
        if (offer === undefined) {
          return { code: 1, stdout: "", stderr: `✘ Plugin "${id}" not found` };
        }
        const scope = args[args.indexOf("--scope") + 1] ?? "user";
        this.offers = this.offers.filter((entry) => entry !== offer);
        this.plugins.push({
          id: offer.pluginId,
          version: offer.version ?? "unknown",
          enabled: true,
          scope,
        });
        return { code: 0, stdout: `✔ Installed ${id}`, stderr: "" };
      }
      case "marketplace":
        return this.#marketplace(args.slice(2));
      default:
        return { code: 0, stdout: "", stderr: "" };
    }
  }

  #marketplace(args: string[]): { code: number; stdout: string; stderr: string } {
    const [op, value] = args;
    switch (op) {
      case "list":
        return { code: 0, stdout: JSON.stringify(this.marketplaces), stderr: "" };
      case "add":
        this.marketplaces.push({
          name: (value ?? "").split("/").at(-1) ?? "",
          source: "github",
          repo: value ?? "",
        });
        return { code: 0, stdout: `✔ Successfully added marketplace: ${value}`, stderr: "" };
      case "remove":
        this.marketplaces = this.marketplaces.filter((market) => market.name !== value);
        this.plugins = this.plugins.filter((plugin) => !plugin.id.endsWith(`@${value}`));
        this.offers = this.offers.filter((offer) => offer.marketplaceName !== value);
        return { code: 0, stdout: "", stderr: "" };
      default:
        return { code: 0, stdout: "", stderr: "" };
    }
  }
}

export const PLUGINS: InstalledPlugin[] = [
  { id: "teleclaude@teleclaude", version: "0.1.216", enabled: true, scope: "user" },
  { id: "notes@acme", version: "1.2.0", enabled: false, scope: "project" },
  { id: "cc-plugin-privacy@builtin", version: "unknown", enabled: true, scope: "user" },
];

export const MARKETPLACES: FakeMarketplace[] = [
  { name: "acme", source: "github", repo: "acme/plugins" },
  { name: "teleclaude", source: "github", repo: "zmij/teleclaude" },
];

/** Ten plugins from acme (more than a page), one from a marketplace the settings don't list. */
export const OFFERS: FakeOffer[] = [
  ...Array.from({ length: 10 }, (_, at) => ({
    pluginId: `tool${at}@acme`,
    name: `tool${at}`,
    marketplaceName: "acme",
    description: `Tool number ${at}${at === 3 ? ", for linting" : ""}`,
    version: "1.0.0",
    installCount: 100 - at,
  })),
  {
    pluginId: "lint@hosted",
    name: "lint",
    marketplaceName: "hosted",
    description: "A linter",
  },
];
