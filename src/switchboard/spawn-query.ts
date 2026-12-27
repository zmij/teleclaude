/**
 * The choices exchange on the switchboard's side
 * (docs/design/runner-extensions.md#the-choices-exchange): asks a runner what
 * the spawn form offers (`options`), a page of an option's list (`list`) and
 * what a pick makes (`resolve`), and checks each answer against the bounds.
 * It also merges an option's lists across runners
 * (docs/design/runner-extensions.md#worktrees-across-runners): the targeted
 * runner first, then the others in the order they linked, each paged by an
 * offset of its own.
 *
 * Every string in an answer is the runner's (and issue titles people's): the
 * form shows them escaped, and hands none to a session.
 */
import { randomUUID } from "node:crypto";
import type { ChoiceItem, ChoicePage, Resolved } from "../runner-sdk/index.js";
import type { PlanProvider } from "../shared/custody.js";
import type { Capability } from "../shared/grants.js";
import {
  type ProviderModels,
  SPAWN_CLEAN_PROTOCOL,
  SPAWN_CONTROL_PROTOCOL,
  SPAWN_CUSTODY_PROTOCOL,
  SPAWN_LOGIN_PROTOCOL,
  SPAWN_QUERY_PROTOCOL,
  SPAWN_RESTART_PROTOCOL,
  SPAWN_RESUME_PROTOCOL,
  type SpawnLifetime,
} from "../shared/spawn.js";
import {
  type CustodyLoginPrompt,
  type CustodyPlansAnswer,
  type CustodyQuery,
  type LeftoverEntry,
  parseChoicePage,
  parseCustodyAllow,
  parseCustodyLoginDone,
  parseCustodyLoginPrompt,
  parseCustodyPlans,
  parseLeftovers,
  parseResolved,
  parseSpawnControlAnswer,
  parseSpawnEntries,
  parseSpawnOptions,
  SPAWN_PAGE,
  SPAWN_QUERY_MS,
  SPAWN_RESOLVE_MS,
  type SpawnControl,
  type SpawnControlAnswer,
  type SpawnControlEvent,
  type SpawnEntry,
  type SpawnOptions,
  type SpawnQuery,
  type SpawnQueryEvent,
} from "../shared/spawn-query.js";

/** A runner's link a query can go to. */
export interface QueryLink {
  connection: number;
  hosted: string;
  identity?: string;
  name: string;
  host: string;
  user: string;
  /** The spawn protocol it takes: the exchange needs SPAWN_QUERY_PROTOCOL. */
  spawnProtocol?: number;
}

/** A runner as the spawn form sees it: its link, and what it told the switchboard. */
export interface FormRunnerLink extends QueryLink {
  /** The owner's account, or a trusted user's (`share.trusted`). */
  owner: boolean;
  /** `spawn.default`, as it said when it linked. */
  spawnDefault?: SpawnLifetime;
  /** The models it offers, as it last reported them. */
  models?: readonly ProviderModels[];
  /** The names of the sessions it runs now (its busy report). */
  sessions: string[];
  /** The extensions' runner parts it runs. */
  extensions: readonly string[];
}

export interface SpawnQueriesDeps {
  write(connection: number, event: SpawnQueryEvent | SpawnControlEvent): void;
  now?: () => number;
  /** How long `options` and `list`, and `resolve`, wait (tests shorten them). */
  queryMs?: number;
  resolveMs?: number;
}

interface Pending {
  connection: number;
  settle(answer: { answer?: unknown; error?: string }): void;
}

/** A runner's key in a merged list: its identity, else its link's session. */
export function linkKey(link: QueryLink): string {
  return link.identity ?? link.hosted;
}

/** An item of a list merged across runners: whose it is. */
export interface MergedItem extends ChoiceItem {
  /** The runner that listed it (linkKey) and its name: picking it targets that runner. */
  runner: string;
  runnerName: string;
}

/** How one runner stands in a merged list. */
export interface MergedSource {
  runner: string;
  name: string;
  /** Its list's length, once it answered page one. */
  total?: number;
  /** listing: still out; failed: did not answer (or refused) until ↻. */
  state: "ok" | "listing" | "failed";
  note?: string;
  asOf?: string;
}

/** A page of a merged list. */
export interface MergedPage {
  page: number;
  items: MergedItem[];
  /** The pages, when every runner's total is known. */
  pages?: number;
  more: boolean;
  /** The runners and their totals: what the form keeps for the next page. */
  sources: MergedSource[];
}

/**
 * The runners' slices a merged page covers: the lists one after another, in
 * the sources' order, each by its own offset. A source without a total adds
 * nothing.
 */
export function slicesOf(
  totals: readonly (number | undefined)[],
  offset: number,
  limit: number,
): { index: number; offset: number; limit: number }[] {
  const slices: { index: number; offset: number; limit: number }[] = [];
  let start = 0;
  let want = limit;
  let at = offset;
  totals.forEach((total, index) => {
    const length = total ?? 0;
    const end = start + length;
    if (want > 0 && at < end && at >= start) {
      const take = Math.min(want, end - at);
      slices.push({ index, offset: at - start, limit: take });
      want -= take;
      at += take;
    }
    start = end;
  });
  return slices;
}

/**
 * Collapses items naming the same folder on the same host and user: the
 * targeted runner's copy wins, else the first.
 */
export function collapse(
  items: readonly MergedItem[],
  hostOf: (runner: string) => string,
  target: string,
): MergedItem[] {
  const kept = new Map<string, number>();
  const out: (MergedItem | undefined)[] = [];
  for (const item of items) {
    if (item.path === undefined) {
      out.push(item);
      continue;
    }
    const key = `${hostOf(item.runner)}\u0000${item.path}`;
    const at = kept.get(key);
    if (at === undefined) {
      kept.set(key, out.length);
      out.push(item);
    } else if (item.runner === target && out[at]?.runner !== target) {
      out[at] = undefined;
      kept.set(key, out.length);
      out.push(item);
    }
  }
  return out.filter((item): item is MergedItem => item !== undefined);
}

export class SpawnQueries {
  readonly #deps: SpawnQueriesDeps;
  readonly #pending = new Map<string, Pending>();

  constructor(deps: SpawnQueriesDeps) {
    this.#deps = deps;
  }

  #now(): number {
    return (this.#deps.now ?? Date.now)();
  }

  /**
   * Asks a runner; resolves its raw answer, rejects with why there is none. Without `waitMs`
   * it waits as long as the runner takes (a login), or until its link closes.
   */
  async #ask(
    link: QueryLink,
    query: SpawnQuery | { control: SpawnControl },
    waitMs: number | undefined,
  ): Promise<unknown> {
    if ((link.spawnProtocol ?? 1) < SPAWN_QUERY_PROTOCOL) {
      throw new Error(`${link.name}'s runner is older and answers no spawn queries`);
    }
    const request = `q${randomUUID().replaceAll("-", "").slice(0, 20)}`;
    const got = await new Promise<{ answer?: unknown; error?: string }>((resolve) => {
      const timer =
        waitMs === undefined
          ? undefined
          : setTimeout(() => {
              if (this.#pending.delete(request)) {
                resolve({ error: `${link.name}'s runner did not answer` });
              }
            }, waitMs);
      timer?.unref?.();
      this.#pending.set(request, {
        connection: link.connection,
        settle: (answer) => {
          clearTimeout(timer);
          this.#pending.delete(request);
          resolve(answer);
        },
      });
      const deadline = waitMs === undefined ? undefined : this.#now() + waitMs;
      this.#deps.write(
        link.connection,
        "control" in query
          ? { type: "spawn-control", request, control: query.control, deadline: deadline ?? 0 }
          : { type: "spawn-query", request, query, ...(deadline !== undefined && { deadline }) },
      );
    });
    if (got.error !== undefined) {
      throw new Error(got.error);
    }
    return got.answer;
  }

  /** What the form needs from a runner to fill its defaults. */
  async options(link: QueryLink): Promise<SpawnOptions> {
    return parseSpawnOptions(await this.#ask(link, { what: "options" }, this.#queryMs));
  }

  /** One page of an option's list from one runner. */
  async list(
    link: QueryLink,
    query: { extension: string; kind: string; option: string; offset: number; limit: number },
  ): Promise<ChoicePage> {
    const answer = await this.#ask(link, { what: "list", ...query }, this.#queryMs);
    return parseChoicePage(answer, query.limit);
  }

  /** A pick or a typed value made into a spec, or why not. */
  async resolve(
    link: QueryLink,
    query: {
      extension: string;
      kind: string;
      option: string;
      id?: string;
      text?: string;
      edit?: string;
    },
  ): Promise<Resolved | { error: string }> {
    return parseResolved(
      await this.#ask(
        link,
        { what: "resolve", ...query },
        this.#deps.resolveMs ?? SPAWN_RESOLVE_MS,
      ),
    );
  }

  /** A page of a folder's earlier conversations (protocol 4). */
  async sessions(
    link: QueryLink,
    folder: string,
    page: { offset: number; limit: number },
  ): Promise<ChoicePage> {
    if ((link.spawnProtocol ?? 1) < SPAWN_RESUME_PROTOCOL) {
      throw new Error(`${link.name}'s runner is older and lists no conversations`);
    }
    const answer = await this.#ask(link, { what: "sessions", folder, ...page }, this.#queryMs);
    return parseChoicePage(answer, page.limit);
  }

  /** The runner's sessions, its own first (protocol 5: the `/sessions` dialogue). */
  async spawns(link: QueryLink): Promise<SpawnEntry[]> {
    if ((link.spawnProtocol ?? 1) < SPAWN_CONTROL_PROTOCOL) {
      throw new Error(`${link.name}'s runner is too old to list its sessions: update it`);
    }
    return parseSpawnEntries(await this.#ask(link, { what: "spawns" }, this.#queryMs));
  }

  /** The owner's control of one of a runner's sessions (protocol 5), and what it did. */
  async control(link: QueryLink, control: SpawnControl): Promise<SpawnControlAnswer> {
    const needs =
      control.action === "clean"
        ? SPAWN_CLEAN_PROTOCOL
        : control.action === "restart-runner"
          ? SPAWN_RESTART_PROTOCOL
          : SPAWN_CONTROL_PROTOCOL;
    if ((link.spawnProtocol ?? 1) < needs) {
      throw new Error(
        control.action === "restart-runner"
          ? `${link.name}'s runner runs an older teleclaude, which takes no restart from a tool: send /restart_runner in its topic, or restart its service`
          : `${link.name}'s runner is too old for this: update it`,
      );
    }
    // Removing a worktree runs Git: as long as a resolve may take.
    const waitMs =
      control.action === "clean" ? (this.#deps.resolveMs ?? SPAWN_RESOLVE_MS) : this.#queryMs;
    return parseSpawnControlAnswer(await this.#ask(link, { control }, waitMs));
  }

  /** The folders a runner's ended spawns left, with how each stands (protocol 6: `/spawn clean`). */
  async leftovers(link: QueryLink): Promise<LeftoverEntry[]> {
    if ((link.spawnProtocol ?? 1) < SPAWN_CLEAN_PROTOCOL) {
      throw new Error(`${link.name}'s runner is too old to clean up folders: update it`);
    }
    // Telling each folder's state runs Git: as long as a resolve may take.
    return parseLeftovers(
      await this.#ask(link, { what: "leftovers" }, this.#deps.resolveMs ?? SPAWN_RESOLVE_MS),
    );
  }

  /** Asks a runner for its user's custodian (protocol 7: the `/plans` dialogue). */
  async custody(link: QueryLink, query: CustodyQuery): Promise<unknown> {
    if ((link.spawnProtocol ?? 1) < SPAWN_CUSTODY_PROTOCOL) {
      throw new Error(`${link.name}'s runner is too old to manage plans: update it`);
    }
    if (
      query.what.startsWith("custody-login") &&
      (link.spawnProtocol ?? 1) < SPAWN_LOGIN_PROTOCOL
    ) {
      throw new Error(`${link.name}'s runner is too old to log in to plans: update it`);
    }
    // A login's start and its end take as long as the provider's flow and the owner do.
    const long = query.what === "custody-login-start" || query.what === "custody-login-wait";
    return this.#ask(link, query, long ? undefined : this.#queryMs);
  }

  /** Starts a login to a new plan in a runner's user's custodian: where the owner signs in. */
  async custodyLoginStart(
    link: QueryLink,
    login: { login: string; provider: PlanProvider; plan: string },
  ): Promise<CustodyLoginPrompt> {
    return parseCustodyLoginPrompt(
      await this.custody(link, { what: "custody-login-start", ...login }),
    );
  }

  /** The code the owner got from Claude's page, for the login waiting for it. */
  async custodyLoginCode(link: QueryLink, login: string, code: string): Promise<void> {
    await this.custody(link, { what: "custody-login-code", login, code });
  }

  /** How a login ends: the plan it made. */
  async custodyLoginWait(
    link: QueryLink,
    login: string,
  ): Promise<{ plan: string; provider: PlanProvider }> {
    return parseCustodyLoginDone(await this.custody(link, { what: "custody-login-wait", login }));
  }

  /** Cancels a login. */
  async custodyLoginCancel(link: QueryLink, login: string): Promise<void> {
    await this.custody(link, { what: "custody-login-cancel", login });
  }

  /** The plans of a runner's user's custodian, without a secret. */
  async custodyPlans(link: QueryLink): Promise<CustodyPlansAnswer> {
    return parseCustodyPlans(await this.custody(link, { what: "custody-plans" }));
  }

  /** Deletes a plan in a runner's user's custodian: its entry and its folder. */
  async custodyDelete(link: QueryLink, plan: string): Promise<void> {
    await this.custody(link, { what: "custody-delete", plan });
  }

  /** Turns a model tool on or off in a plan's `allow:`; the plan's list as it is now. */
  async custodyAllow(
    link: QueryLink,
    plan: string,
    capability: Capability,
    on: boolean,
  ): Promise<Capability[]> {
    return parseCustodyAllow(
      await this.custody(link, { what: "custody-allow", plan, capability, on }),
    );
  }

  get #queryMs(): number {
    return this.#deps.queryMs ?? SPAWN_QUERY_MS;
  }

  /**
   * The runners a list spans (docs/design/runner-extensions.md#worktrees-across-runners):
   * the targeted one first, then every other one whose `options` offer the
   * same extension, kind and scope (compared as opaque strings), in the
   * order given. A runner that does not answer its options is left out.
   */
  async alike(
    target: QueryLink,
    others: readonly QueryLink[],
    extension: string,
    kind: string,
    targetOptions?: SpawnOptions,
  ): Promise<QueryLink[]> {
    const scopeOf = (options: SpawnOptions): string | undefined | null => {
      const found = options.kinds.find(
        (entry) => entry.extension === extension && entry.kind === kind,
      );
      return found === undefined ? null : (found.scope ?? undefined);
    };
    const own = scopeOf(targetOptions ?? (await this.options(target)));
    if (own === null || own === undefined) {
      return [target];
    }
    const candidates = others.filter(
      (link) =>
        linkKey(link) !== linkKey(target) && (link.spawnProtocol ?? 1) >= SPAWN_QUERY_PROTOCOL,
    );
    const scopes = await Promise.all(
      candidates.map(async (link) => {
        try {
          return scopeOf(await this.options(link));
        } catch {
          return null;
        }
      }),
    );
    return [target, ...candidates.filter((_link, index) => scopes[index] === own)];
  }

  /** A runner answered; false when nothing waits for that request on that connection. */
  answer(
    connection: number,
    request: string,
    answer: { answer?: unknown; error?: string },
  ): boolean {
    const pending = this.#pending.get(request);
    if (pending === undefined || pending.connection !== connection) {
      return false;
    }
    pending.settle(answer);
    return true;
  }

  /** A connection closed: its queries fail now. */
  closed(connection: number): void {
    for (const pending of [...this.#pending.values()]) {
      if (pending.connection === connection) {
        pending.settle({ error: "the runner disconnected before it answered" });
      }
    }
  }

  /**
   * A page of an option's list merged across runners: `links` with the
   * targeted runner first. Without `sources` it is the first round: every
   * runner is asked for its page one at once, and the page shows after
   * `firstWaitMs` or when all answered; a runner that answers later (within
   * its deadline) calls `onLate` with the page made again. With `sources`
   * (from an earlier page) only the runners the page covers are asked, each
   * by its own offset.
   */
  async listAcross(params: {
    links: readonly QueryLink[];
    extension: string;
    kind: string;
    option: string;
    page: number;
    sources?: readonly MergedSource[];
    firstWaitMs?: number;
    onLate?: (page: MergedPage) => void;
  }): Promise<MergedPage> {
    const { links, extension, kind, option } = params;
    const target = links[0] === undefined ? "" : linkKey(links[0]);
    const hostOf = (runner: string): string => {
      const link = links.find((candidate) => linkKey(candidate) === runner);
      return link === undefined ? runner : `${link.user}@${link.host}`;
    };
    const tag = (link: QueryLink, items: readonly ChoiceItem[]): MergedItem[] =>
      items.map((item) => ({ ...item, runner: linkKey(link), runnerName: link.name }));
    const query = { extension, kind, option };
    if (params.sources === undefined) {
      // The first round: everyone's page one, in parallel.
      const sources: MergedSource[] = links.map((link) => ({
        runner: linkKey(link),
        name: link.name,
        state: "listing",
      }));
      const firsts: (MergedItem[] | undefined)[] = links.map(() => undefined);
      const make = (): MergedPage => {
        const items = firsts.flatMap((items) => items ?? []);
        return this.#paged(0, collapse(items, hostOf, target), sources);
      };
      let shown = false;
      const asked = links.map(async (link, index) => {
        const source = sources[index] as MergedSource;
        try {
          const page = await this.list(link, { ...query, offset: 0, limit: SPAWN_PAGE });
          firsts[index] = tag(link, page.items);
          source.state = "ok";
          source.total = page.total ?? page.items.length + (page.more ? 1 : 0);
          if (page.note !== undefined) {
            source.note = page.note;
          }
          if (page.asOf !== undefined) {
            source.asOf = page.asOf;
          }
        } catch (error) {
          source.state = "failed";
          source.note = (error as Error).message.slice(0, 200);
        }
        if (shown) {
          params.onLate?.(make());
        }
      });
      const all = Promise.all(asked);
      await Promise.race([
        all,
        new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, params.firstWaitMs ?? 3000);
          timer.unref?.();
          void all.then(() => clearTimeout(timer));
        }),
      ]);
      shown = true;
      return make();
    }
    const sources = params.sources.map((source) => ({ ...source }));
    const offset = params.page * SPAWN_PAGE;
    const slices = slicesOf(
      sources.map((source) => (source.state === "ok" ? source.total : undefined)),
      offset,
      SPAWN_PAGE,
    );
    const parts = await Promise.all(
      slices.map(async (slice) => {
        const source = sources[slice.index] as MergedSource;
        const link = links.find((candidate) => linkKey(candidate) === source.runner);
        if (link === undefined) {
          source.state = "failed";
          source.note = `${source.name} is not attached`;
          return [];
        }
        try {
          const page = await this.list(link, {
            ...query,
            offset: slice.offset,
            limit: slice.limit,
          });
          return tag(link, page.items);
        } catch (error) {
          source.state = "failed";
          source.note = (error as Error).message.slice(0, 200);
          return [];
        }
      }),
    );
    const items = collapse(parts.flat(), hostOf, target);
    const known = sources.every((source) => source.state !== "listing");
    const total = sources.reduce(
      (sum, source) => sum + (source.state === "ok" ? (source.total ?? 0) : 0),
      0,
    );
    return {
      page: params.page,
      items,
      ...(known && { pages: Math.max(1, Math.ceil(total / SPAWN_PAGE)) }),
      more: offset + SPAWN_PAGE < total,
      sources,
    };
  }

  /** Page one of a first round, out of the runners' first pages. */
  #paged(page: number, items: MergedItem[], sources: readonly MergedSource[]): MergedPage {
    const total = sources.reduce(
      (sum, source) => sum + (source.state === "ok" ? (source.total ?? 0) : 0),
      0,
    );
    const known = sources.every((source) => source.state !== "listing");
    return {
      page,
      items: items.slice(0, SPAWN_PAGE),
      ...(known && { pages: Math.max(1, Math.ceil(total / SPAWN_PAGE)) }),
      more: total > SPAWN_PAGE,
      sources: sources.map((source) => ({ ...source })),
    };
  }
}
