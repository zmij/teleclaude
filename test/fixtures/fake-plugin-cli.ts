/** A fake `claude plugin` CLI for the wrapper's plugin commands: never the real claude. */
import type { InstalledPlugin, PluginCli } from "../../src/wrapper/harness-commands.js";

export class FakeCli implements PluginCli {
  /** Every call, as its arguments. */
  readonly calls: string[][] = [];
  plugins: InstalledPlugin[];
  /** Failures by the call's words after `plugin` ("update notes@acme"), or its first one ("update"). */
  readonly fail = new Map<string, { code: number; stderr: string }>();

  constructor(plugins: InstalledPlugin[]) {
    this.plugins = plugins.map((plugin) => ({ ...plugin }));
  }

  async run(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
    this.calls.push(args);
    const failure = this.fail.get(args.slice(1, 3).join(" ")) ?? this.fail.get(args[1] ?? "");
    if (failure !== undefined) {
      return { code: failure.code, stdout: "", stderr: failure.stderr };
    }
    const [, op, id] = args;
    const plugin = this.plugins.find((entry) => entry.id === id);
    switch (op) {
      case "list":
        return { code: 0, stdout: JSON.stringify(this.plugins), stderr: "" };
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
