/**
 * The folders the wrapper's sessions run in, and those of the other wrappers
 * of its OS user on its host, as the sidecar passes them on
 * (docs/design/wrapper-extensions.md#busy-folders-across-wrappers). Folders
 * are kept resolved through symbolic links, so one folder is one string.
 */
import type { BusyReport, OtherBusyFolder } from "../shared/spawn.js";
import type { BusyEntry } from "../wrapper-sdk/index.js";

export class BusyFolders {
  readonly #instance: string;
  readonly #wrapper: string;
  readonly #own = new Map<string, string>();
  #others: OtherBusyFolder[] = [];
  #seq = 0;

  /** `instance` tells this wrapper's links from another's; `wrapper` is its own session's name. */
  constructor(instance: string, wrapper: string) {
    this.#instance = instance;
    this.#wrapper = wrapper;
  }

  /** A session of this wrapper runs in a folder (resolved). */
  set(name: string, folder: string): void {
    this.#own.set(name, folder);
    this.#seq += 1;
  }

  /** A session of this wrapper stopped. */
  delete(name: string): boolean {
    const had = this.#own.delete(name);
    if (had) {
      this.#seq += 1;
    }
    return had;
  }

  /** The other wrappers' folders, as the sidecar last told them. */
  setOthers(folders: readonly OtherBusyFolder[]): void {
    this.#others = [...folders];
  }

  /** What this wrapper reports. */
  report(): BusyReport {
    return {
      instance: this.#instance,
      wrapper: this.#wrapper,
      seq: this.#seq,
      folders: [...this.#own].map(([name, folder]) => ({ name, folder })),
    };
  }

  /** Every busy folder: this wrapper's sessions', then the other wrappers'. */
  entries(): BusyEntry[] {
    return [
      ...[...this.#own].map(([name, folder]) => ({ name, folder })),
      ...this.#others.map(({ name, folder, wrapper }) => ({ name, folder, wrapper })),
    ];
  }

  /** Who runs a session in a folder in another wrapper: "name (wrapper)"; undefined when no one. */
  elsewhere(folder: string): string | undefined {
    const other = this.#others.find((entry) => entry.folder === folder);
    return other === undefined ? undefined : `${other.name} (${other.wrapper})`;
  }
}
