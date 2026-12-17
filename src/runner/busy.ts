/**
 * The folders the runner's sessions run in, and those of the other runners
 * of its OS user on its host, as the switchboard passes them on
 * (docs/design/runner-extensions.md#busy-folders-across-runners). Folders
 * are kept resolved through symbolic links, so one folder is one string.
 */

import type { BusyEntry } from "../runner-sdk/index.js";
import type { BusyReport, OtherBusyFolder } from "../shared/spawn.js";

export class BusyFolders {
  readonly #instance: string;
  readonly #runner: string;
  readonly #own = new Map<string, string>();
  #others: OtherBusyFolder[] = [];
  #seq = 0;

  /** `instance` tells this runner's links from another's; `runner` is its own session's name. */
  constructor(instance: string, runner: string) {
    this.#instance = instance;
    this.#runner = runner;
  }

  /** A session of this runner runs in a folder (resolved). */
  set(name: string, folder: string): void {
    this.#own.set(name, folder);
    this.#seq += 1;
  }

  /** A session of this runner stopped. */
  delete(name: string): boolean {
    const had = this.#own.delete(name);
    if (had) {
      this.#seq += 1;
    }
    return had;
  }

  /** The other runners' folders, as the switchboard last told them. */
  setOthers(folders: readonly OtherBusyFolder[]): void {
    this.#others = [...folders];
  }

  /** What this runner reports. */
  report(): BusyReport {
    return {
      instance: this.#instance,
      runner: this.#runner,
      seq: this.#seq,
      folders: [...this.#own].map(([name, folder]) => ({ name, folder })),
    };
  }

  /** Every busy folder: this runner's sessions', then the other runners'. */
  entries(): BusyEntry[] {
    return [
      ...[...this.#own].map(([name, folder]) => ({ name, folder })),
      ...this.#others.map(({ name, folder, runner }) => ({ name, folder, runner })),
    ];
  }

  /** Who runs a session in a folder in another runner: "name (runner)"; undefined when no one. */
  elsewhere(folder: string): string | undefined {
    const other = this.#others.find((entry) => entry.folder === folder);
    return other === undefined ? undefined : `${other.name} (${other.runner})`;
  }
}
