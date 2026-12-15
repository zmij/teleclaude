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
  /** A command its marketplace declares to install it: the fake installs it only once accepted. */
  command?: string;
  /** Its options (`userConfig`), as `claude plugin configure --json` shows their schema. */
  options?: Record<string, FakeOptionSpec>;
}

/** An option's schema, as the manifest declares it. */
export interface FakeOptionSpec {
  type: string;
  title?: string;
  description?: string;
  required?: boolean;
  sensitive?: boolean;
  multiple?: boolean;
  default?: string | number | boolean;
  options?: string[];
  min?: number;
  max?: number;
}

/** The sha256 the fake reports for a declared command (any stable 64 hex digits). */
export function fakeSha(command: string): string {
  let hash = 0;
  for (const char of command) {
    hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  }
  return hash.toString(16).padStart(8, "0").repeat(8);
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
  /** What each call got on stdin, by its place in {@link calls} (option values go only there). */
  readonly inputs = new Map<number, string>();
  /** Installed plugins' options: their schema and the values set (secrets among them). */
  readonly options = new Map<
    string,
    { schema: Record<string, FakeOptionSpec>; values: Map<string, string> }
  >();
  /** Says "inside a Claude Code session" to an accepted command, as the real CLI does there. */
  insideSession = false;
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

  async run(
    args: string[],
    input?: string,
  ): Promise<{ code: number; stdout: string; stderr: string }> {
    this.calls.push(args);
    if (input !== undefined) {
      this.inputs.set(this.calls.length - 1, input);
    }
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
              ? {
                  installed: this.plugins,
                  available: this.offers.map(({ command: _, options: __, ...offer }) => offer),
                }
              : this.plugins.map(({ hasOptions, ...plugin }) => ({
                  ...plugin,
                  ...(hasOptions === true && { hasUserConfig: true }),
                })),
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
        const json = args.includes("--json");
        if (offer.command !== undefined) {
          const at = args.indexOf("--accept-command");
          const accepted = at < 0 ? undefined : args[at + 1];
          const sha = fakeSha(offer.command);
          if (accepted !== sha || this.insideSession) {
            const shown = {
              kind: "command_source",
              pluginId: offer.pluginId,
              command: offer.command,
              mode: "copy",
              ...(accepted !== undefined && { acceptCommandMatched: accepted === sha }),
              sha256: sha,
            };
            return {
              code: 1,
              stdout: `"${offer.name}" is installed by running a command:\n  ${offer.command}\n${JSON.stringify(
                {
                  command: "install",
                  outcome: "failed",
                  plugin: offer.pluginId,
                  message:
                    accepted === sha
                      ? "--accept-command is ignored inside a Claude Code session"
                      : `${offer.pluginId} is installed by running a command on this machine (\`${offer.command}\`) that has not been reviewed yet, so it was not run.`,
                  failureCode: "command_source_refused",
                  shownCommand: shown,
                },
              )}`,
              stderr: "",
            };
          }
        }
        this.offers = this.offers.filter((entry) => entry !== offer);
        const schema = offer.options ?? {};
        const declared = Object.keys(schema).length > 0;
        this.plugins.push({
          id: offer.pluginId,
          version: offer.version ?? "unknown",
          enabled: true,
          scope,
          ...(declared && { hasOptions: true }),
        });
        if (declared) {
          this.options.set(offer.pluginId, { schema, values: new Map() });
        }
        return {
          code: 0,
          stdout: json
            ? JSON.stringify({
                command: "install",
                outcome: "ok",
                plugin: offer.pluginId,
                ...(declared && { unsetOptionCount: Object.keys(schema).length }),
              })
            : `✔ Installed ${id}`,
          stderr: "",
        };
      }
      case "configure":
        return this.#configure(id ?? "", args.includes("--values-stdin"), input);
      case "marketplace":
        return this.#marketplace(args.slice(2));
      default:
        return { code: 0, stdout: "", stderr: "" };
    }
  }

  #configure(
    id: string,
    save: boolean,
    input: string | undefined,
  ): { code: number; stdout: string; stderr: string } {
    const entry = this.options.get(id);
    if (entry === undefined) {
      return { code: 1, stdout: "", stderr: `No installed plugin has the id "${id}"` };
    }
    if (!save) {
      const inputs: Record<string, string> = {};
      const choices: Record<string, string[]> = {};
      for (const [key, spec] of Object.entries(entry.schema)) {
        // As the real CLI: a secret's value is never shown.
        inputs[key] = spec.sensitive === true ? "" : (entry.values.get(key) ?? "");
        if (spec.options !== undefined) {
          choices[key] = spec.options;
        } else if (spec.type === "boolean") {
          choices[key] = ["true", "false"];
        }
      }
      const keys = Object.keys(entry.schema);
      return {
        code: 0,
        stdout: JSON.stringify({
          pluginId: id,
          schema: entry.schema,
          inputs,
          choices,
          configured: keys.filter((key) => entry.values.has(key)),
          unconfigured: keys.filter((key) => !entry.values.has(key)),
        }),
        stderr: "",
      };
    }
    const values = JSON.parse(input ?? "{}") as Record<string, string>;
    for (const [key, value] of Object.entries(values)) {
      const spec = entry.schema[key];
      const refuse = (message: string) => ({
        code: 1,
        stdout: JSON.stringify({ pluginId: id, refused: { option: key, message } }),
        stderr: `Failed to save configuration: ${message}`,
      });
      if (spec === undefined) {
        return refuse(`This plugin has no option "${key}".`);
      }
      if (spec.type === "number" && spec.max !== undefined && Number(value) > spec.max) {
        return refuse(`${spec.title ?? key}: It takes a number up to ${spec.max}.`);
      }
      entry.values.set(key, value);
    }
    return {
      code: 0,
      stdout: JSON.stringify({ pluginId: id, saved: Object.keys(values) }),
      stderr: "",
    };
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
