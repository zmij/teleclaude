/**
 * The custodian's reads of plans' limits, debounced per plan
 * (docs/design/credential-custody.md#reading-a-plans-limits): a request while none of the plan's
 * reads runs starts one; requests while one runs share a single read after it (the trailing one),
 * whose result answers them all, so a burst of model calls on a plan makes at most two reads.
 * A read that started before a request can't answer it: the request's call may have spent the
 * plan after that read began. No timer: reads follow each other, never a clock.
 */

/** One plan's reads: whether one runs, and the trailing read the requests since are waiting for. */
interface Slot<T> {
  next?: PromiseWithResolvers<T>;
}

export class LimitReads<T> {
  readonly #slots = new Map<string, Slot<T>>();

  /** The plans with a read running now. */
  get running(): number {
    return this.#slots.size;
  }

  /**
   * The plan's limits by `read`: a read of its own when none runs, else the one after the read
   * that runs (shared with every request made meanwhile).
   */
  read(plan: string, read: () => Promise<T>): Promise<T> {
    const slot = this.#slots.get(plan);
    if (slot !== undefined) {
      slot.next ??= Promise.withResolvers<T>();
      return slot.next.promise;
    }
    const fresh: Slot<T> = {};
    this.#slots.set(plan, fresh);
    const first = start(read);
    void this.#follow(plan, fresh, first, read);
    return first;
  }

  /** Once the running read ends, the trailing one runs, until no request waits for another. */
  async #follow(plan: string, slot: Slot<T>, running: Promise<T>, read: () => Promise<T>) {
    let current = running;
    for (;;) {
      await current.then(
        () => undefined,
        () => undefined,
      );
      const next = slot.next;
      if (next === undefined) {
        this.#slots.delete(plan);
        return;
      }
      delete slot.next;
      current = start(read);
      current.then(next.resolve, next.reject);
    }
  }
}

/** Starts a read: one that throws at once rejects instead. */
function start<T>(read: () => Promise<T>): Promise<T> {
  try {
    return read();
  } catch (error) {
    return Promise.reject(error);
  }
}
