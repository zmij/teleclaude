/**
 * The runner's extensions (docs/design/runner-extensions.md): the runner
 * parts bundled into it, activated for the sections of its config's
 * `extensions:`, and the folder providers they offer. A part that fails to
 * start is off on its own; the runner carries on without it.
 */

import type {
  BusyEntry,
  ExtensionLog,
  FolderProvider,
  LogAttributes,
  RunnerExtensionDefinition,
  RunnerFacts,
} from "../runner-sdk/index.js";
import { ChannelError } from "../shared/extension-channel.js";
import { MAX_FOLDER_SPEC, type RunnerExtensionInfo, SPAWN_EXTENSION } from "../shared/spawn.js";
import type { PartChannelSdk, RunnerPartChannel } from "./part-channel.js";

/** An extension's section of the runner config. */
export interface RunnerExtensionSection {
  value: unknown;
  /** e.g. `.teleclaude.yaml: extensions.github` */
  where: string;
  /** The folder relative paths in it resolve against: the config file's. */
  baseDir: string;
}

export interface RunnerExtensionsDeps {
  /** The runner parts bundled in (parts.ts). */
  // biome-ignore lint/suspicious/noExplicitAny: each part reads a config of its own type.
  parts: readonly RunnerExtensionDefinition<any>[];
  sections: ReadonlyMap<string, RunnerExtensionSection>;
  runner: RunnerFacts;
  busy: () => BusyEntry[];
  /** The channel to the parts' switchboard parts (none: every head call fails with no-head). */
  channel?: RunnerPartChannel;
  log: (line: string) => void;
  debug: (line: string) => void;
}

interface Active {
  // biome-ignore lint/suspicious/noExplicitAny: as above.
  definition: RunnerExtensionDefinition<any>;
  provider?: FolderProvider;
}

/** A line logger as an extension's log: the extension's name first, attributes after. */
function extensionLog(
  name: string,
  log: (line: string) => void,
  debug: (line: string) => void,
): ExtensionLog {
  const line = (message: string, attributes?: LogAttributes): string => {
    const extra = Object.entries(attributes ?? {})
      .map(([key, value]) => `${key}=${String(value)}`)
      .join(" ");
    return `${name}: ${message}${extra === "" ? "" : ` (${extra})`}`;
  };
  return {
    debug: (_event, message, attributes) => debug(line(message, attributes)),
    info: (_event, message, attributes) => log(line(message, attributes)),
    warn: (_event, message, attributes) => log(line(message, attributes)),
  };
}

/** The size of a value as JSON, or undefined when it is not JSON. */
export function jsonSize(value: unknown): number | undefined {
  try {
    const text = JSON.stringify(value);
    return text === undefined ? undefined : text.length;
  } catch {
    return undefined;
  }
}

export class RunnerExtensions {
  readonly #active = new Map<string, Active>();
  readonly #failed = new Map<string, string>();
  readonly #deps: RunnerExtensionsDeps;

  private constructor(deps: RunnerExtensionsDeps) {
    this.#deps = deps;
  }

  /** Activates the parts the config has sections for, one by one. */
  static async start(deps: RunnerExtensionsDeps): Promise<RunnerExtensions> {
    const extensions = new RunnerExtensions(deps);
    for (const [name, section] of deps.sections) {
      await extensions.#start(name, section);
    }
    return extensions;
  }

  async #start(name: string, section: RunnerExtensionSection): Promise<void> {
    const { log, debug } = this.#deps;
    try {
      if (!SPAWN_EXTENSION.test(name)) {
        throw new Error(`${name} is not an extension's name`);
      }
      const definition = this.#deps.parts.find((part) => part.name === name);
      if (definition === undefined) {
        throw new Error(`no extension named ${name} has a part for the runner`);
      }
      const config =
        definition.parseConfig === undefined
          ? section.value
          : definition.parseConfig(section.value, {
              where: section.where,
              baseDir: section.baseDir,
            });
      const active: Active = { definition };
      const channel = this.#deps.channel?.sdkFor(name) ?? offChannel(name);
      await definition.activate({
        ...channel,
        name,
        config,
        log: extensionLog(name, log, debug),
        runner: this.#deps.runner,
        busy: () => this.#deps.busy(),
        folders: {
          provide: (provider) => {
            if (active.provider !== undefined) {
              throw new Error(`${name} offers one folder provider only`);
            }
            active.provider = provider;
          },
        },
      });
      this.#active.set(name, active);
      log(`extension ${name} is on (runner part ${definition.version})`);
    } catch (error) {
      const message = (error as Error).message;
      this.#deps.channel?.forget(name);
      this.#failed.set(name, message);
      log(`extension ${name} is off: ${message}`);
    }
  }

  /** The parts that run, with their versions: what `runner` reports. */
  list(): RunnerExtensionInfo[] {
    return [...this.#active].map(([name, active]) => ({
      name,
      version: active.definition.version,
    }));
  }

  /** The parts that could not start, with why. */
  get failed(): ReadonlyMap<string, string> {
    return this.#failed;
  }

  /** The folder providers of the parts that run, by extension. */
  providers(): [string, FolderProvider][] {
    return [...this.#active].flatMap(([name, active]) =>
      active.provider === undefined ? [] : [[name, active.provider] as [string, FolderProvider]],
    );
  }

  /** An extension's folder provider, when it runs and offers one. */
  provider(extension: string): FolderProvider | undefined {
    return this.#active.get(extension)?.provider;
  }

  /**
   * The provider that claims a root folder the runner made (a work tree of
   * its own, for Git), with what its `state` gets; undefined when none does.
   */
  async claim(folder: string): Promise<{ provider: FolderProvider; kept: unknown } | undefined> {
    for (const [name, active] of this.#active) {
      const claims = active.provider?.claims;
      if (active.provider === undefined || claims === undefined) {
        continue;
      }
      try {
        const kept = await claims(folder);
        if (kept !== undefined) {
          const size = jsonSize(kept);
          if (size === undefined || size > MAX_FOLDER_SPEC) {
            throw new Error("its claim is not JSON up to 4 KB");
          }
          return { provider: active.provider, kept };
        }
      } catch (error) {
        this.#deps.log(`extension ${name}: claiming ${folder} failed: ${(error as Error).message}`);
      }
    }
    return undefined;
  }

  /** Stops every part. */
  async stop(): Promise<void> {
    for (const [name, active] of this.#active) {
      try {
        await active.definition.deactivate?.();
      } catch (error) {
        this.#deps.log(`extension ${name}: stopping failed: ${(error as Error).message}`);
      }
    }
    this.#active.clear();
  }
}

/** A part's channel when the runner has none: calls fail, events go nowhere. */
function offChannel(name: string): PartChannelSdk {
  return {
    head: {
      call: () =>
        Promise.reject(new ChannelError("no-head", `${name}: no channel to the switchboard`)),
      emit: () => {},
    },
    methods: { register: () => {} },
    on: () => {},
  };
}
