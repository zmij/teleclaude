/**
 * The wrapper's extensions (docs/design/wrapper-extensions.md): the wrapper
 * parts bundled into it, activated for the sections of its config's
 * `extensions:`, and the folder providers they offer. A part that fails to
 * start is off on its own; the wrapper carries on without it.
 */
import { MAX_FOLDER_SPEC, SPAWN_EXTENSION, type WrapperExtensionInfo } from "../shared/spawn.js";
import type {
  BusyEntry,
  ExtensionLog,
  FolderProvider,
  LogAttributes,
  WrapperExtensionDefinition,
  WrapperFacts,
} from "../wrapper-sdk/index.js";

/** An extension's section of the wrapper config. */
export interface WrapperExtensionSection {
  value: unknown;
  /** e.g. `.teleclaude.yaml: extensions.github` */
  where: string;
  /** The folder relative paths in it resolve against: the config file's. */
  baseDir: string;
}

export interface WrapperExtensionsDeps {
  /** The wrapper parts bundled in (parts.ts). */
  // biome-ignore lint/suspicious/noExplicitAny: each part reads a config of its own type.
  parts: readonly WrapperExtensionDefinition<any>[];
  sections: ReadonlyMap<string, WrapperExtensionSection>;
  wrapper: WrapperFacts;
  busy: () => BusyEntry[];
  log: (line: string) => void;
  debug: (line: string) => void;
}

interface Active {
  // biome-ignore lint/suspicious/noExplicitAny: as above.
  definition: WrapperExtensionDefinition<any>;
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

export class WrapperExtensions {
  readonly #active = new Map<string, Active>();
  readonly #failed = new Map<string, string>();
  readonly #deps: WrapperExtensionsDeps;

  private constructor(deps: WrapperExtensionsDeps) {
    this.#deps = deps;
  }

  /** Activates the parts the config has sections for, one by one. */
  static async start(deps: WrapperExtensionsDeps): Promise<WrapperExtensions> {
    const extensions = new WrapperExtensions(deps);
    for (const [name, section] of deps.sections) {
      await extensions.#start(name, section);
    }
    return extensions;
  }

  async #start(name: string, section: WrapperExtensionSection): Promise<void> {
    const { log, debug } = this.#deps;
    try {
      if (!SPAWN_EXTENSION.test(name)) {
        throw new Error(`${name} is not an extension's name`);
      }
      const definition = this.#deps.parts.find((part) => part.name === name);
      if (definition === undefined) {
        throw new Error(`no extension named ${name} has a part for the wrapper`);
      }
      const config =
        definition.parseConfig === undefined
          ? section.value
          : definition.parseConfig(section.value, {
              where: section.where,
              baseDir: section.baseDir,
            });
      const active: Active = { definition };
      await definition.activate({
        name,
        config,
        log: extensionLog(name, log, debug),
        wrapper: this.#deps.wrapper,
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
      log(`extension ${name} is on (wrapper part ${definition.version})`);
    } catch (error) {
      const message = (error as Error).message;
      this.#failed.set(name, message);
      log(`extension ${name} is off: ${message}`);
    }
  }

  /** The parts that run, with their versions: what `wrap` reports. */
  list(): WrapperExtensionInfo[] {
    return [...this.#active].map(([name, active]) => ({
      name,
      version: active.definition.version,
    }));
  }

  /** The parts that could not start, with why. */
  get failed(): ReadonlyMap<string, string> {
    return this.#failed;
  }

  /** An extension's folder provider, when it runs and offers one. */
  provider(extension: string): FolderProvider | undefined {
    return this.#active.get(extension)?.provider;
  }

  /**
   * The provider that claims a root folder the wrapper made (a work tree of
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
