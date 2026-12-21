/**
 * `/plans`, the owner's plan management dialogue (docs/design/credential-custody.md#the-plans-dialogue),
 * on the switchboard's form engine (`form-engine.ts`), as `/sessions` is: the bot's plans (its
 * config's `custody.plans`) with each one's usage from the plan facts, and a panel per plan with
 * its model tools (each on or off, written to its `allow:` by its custodian), Detach (out of this
 * bot's list) and Delete (out of its custodian, and out of every bot's list).
 *
 * The custodians are reached through the runners linked here (the `custody-*` queries, spawn
 * protocol 7), one per `user@host`; no credential passes: a plan's name, provider, kind and
 * state, nothing more. Every string a runner sends is escaped when shown.
 */
import type { PlanInfo } from "../shared/custody.js";
import { CAPABILITIES, type Capability } from "../shared/grants.js";
import type { LimitWindow } from "../shared/protocol.js";
import { SPAWN_CUSTODY_PROTOCOL } from "../shared/spawn.js";
import {
  escapeHtml as esc,
  type FormContext,
  type FormDefinition,
  type FormField,
  type FormView,
  type ViewRef,
} from "./form-engine.js";
import type { PlanFact } from "./plan-facts.js";
import { type FormRunnerLink, linkKey, type SpawnQueries } from "./spawn-query.js";

/** What the dialogue needs from the switchboard, beside the engine's port. */
export interface PlansFormDeps {
  /** The runners attached now, in the order they linked. */
  runners(): FormRunnerLink[];
  queries: Pick<SpawnQueries, "custodyPlans" | "custodyDelete" | "custodyAllow">;
  /** The bot's own list (its config's `custody.plans`); undefined: it has none. */
  botPlans(): Promise<string[] | undefined>;
  /** Writes the bot's list into its config (its settings file, when it has one). */
  setBotPlans(plans: string[]): Promise<void>;
  /** The bots whose config lists a plan by this name, this one among them. */
  botsListing(plan: string): Promise<string[]>;
  /** Takes a plan's name out of every bot's list: the bots it left, and the failures (why). */
  detachEverywhere(plan: string): Promise<{ detached: string[]; failed: string[] }>;
  /** A plan's newest reading, by its custodian (`user@host`). */
  facts(custodian: string, plan: string): PlanFact | undefined;
  /** A deleted plan's reading goes. */
  forgetFacts(custodian: string, plan: string): void;
  now(): number;
}

/** One custodian, reached through a runner of its user and host. */
export interface CustodianPlans {
  /** `user@host`. */
  key: string;
  /** The runner it was reached through (linkKey). */
  runner: string;
  plans: PlanInfo[];
  warnings: string[];
  /** Why it lists none (the runner too old, the custodian's refusal). */
  error?: string;
}

export interface PlansState {
  custodians: CustodianPlans[];
  /** The bot's list; undefined: its config has none. */
  list: string[] | undefined;
  /** What the last action did, shown until the next press. */
  done?: string;
}

/** `/plans` takes nothing. */
export type PlansInput = Record<string, never>;

/** A plan of the bot's, as a row: where it is (none: no custodian reached has it). */
interface PlanRef {
  name: string;
  custodian?: string;
}

const head = (title: string): string => `🎫 <b>${title}</b>`;
const code = (value: string): string => `<code>${esc(value)}</code>`;

/** A duration as people read it in a row: 45m, 2h 10m, 4d 3h. */
export function shortDuration(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  if (minutes < 60) {
    return `${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const rest = minutes % 60;
    return rest === 0 ? `${hours}h` : `${hours}h ${rest}m`;
  }
  const days = Math.floor(hours / 24);
  const rest = hours % 24;
  return rest === 0 ? `${days}d` : `${days}d ${rest}h`;
}

/** A window's name: the 5-hour and weekly ones by their length, others as reported. */
export function windowName(kind: string): string {
  switch (kind) {
    case "five_hour":
      return "5h";
    case "seven_day":
      return "week";
    case "seven_day_opus":
      return "week (Opus)";
    case "seven_day_sonnet":
      return "week (Sonnet)";
    default:
      return kind;
  }
}

/** One window of a reading: its use and when it resets; a reset since the reading says so. */
export function windowText(window: LimitWindow, now: number): string {
  const name = windowName(window.kind);
  if (window.resetsAt !== undefined && window.resetsAt <= now) {
    return `${name} reset since`;
  }
  const used = `${Math.round(window.percentUsed)}%`;
  return window.resetsAt === undefined
    ? `${name} ${used}`
    : `${name} ${used} (resets in ${shortDuration(window.resetsAt - now)})`;
}

/**
 * A plan's usage in one line: the 5-hour and weekly windows (all of them with `all`), out of
 * usage until when, and how old the reading is. None yet: says so, never a guess.
 */
export function usageText(fact: PlanFact | undefined, now: number, all = false): string {
  if (fact === undefined) {
    return "<i>no reading yet</i>";
  }
  const shown = all
    ? fact.windows
    : fact.windows.filter((window) => window.kind === "five_hour" || window.kind === "seven_day");
  const parts = shown.map((window) => esc(windowText(window, now)));
  if (fact.limited) {
    parts.unshift(
      fact.resetsAt !== undefined && fact.resetsAt > now
        ? `⛔ out of usage for ${shortDuration(fact.resetsAt - now)}`
        : "⛔ out of usage at the reading",
    );
  }
  if (parts.length === 0) {
    parts.push("no windows in the reading");
  }
  return `${parts.join(" · ")} · <i>read ${shortDuration(now - fact.readAt)} ago</i>`;
}

/** A plan's state mark: ⚠️ when its custodian can't give it now, else by its usage. */
function mark(info: PlanInfo | undefined, fact: PlanFact | undefined, now: number): string {
  if (info === undefined) {
    return "❔";
  }
  if (info.problem !== undefined) {
    return "⚠️";
  }
  if (fact?.limited === true && (fact.resetsAt === undefined || fact.resetsAt > now)) {
    return "⛔";
  }
  return "🟢";
}

function kindText(info: PlanInfo): string {
  return `${esc(info.provider)} ${esc(info.kind)}`;
}

function toolsText(info: PlanInfo): string {
  return info.allow === undefined || info.allow.length === 0
    ? ""
    : ` · 🧰 ${info.allow.map(esc).join(", ")}`;
}

export function plansForm(deps: PlansFormDeps): FormDefinition<PlansState, PlansInput> {
  /** One runner per custodian (`user@host`), the owner's or a trusted user's, new enough. */
  const custodianLinks = (): { key: string; link: FormRunnerLink }[] => {
    const old = (link: FormRunnerLink): boolean =>
      (link.spawnProtocol ?? 1) < SPAWN_CUSTODY_PROTOCOL;
    const seen = new Map<string, FormRunnerLink>();
    for (const link of deps.runners()) {
      if (!link.owner) {
        continue;
      }
      const key = `${link.user}@${link.host}`;
      const known = seen.get(key);
      // The first of each user and host; a newer runner takes an older one's place.
      if (known === undefined || (old(known) && !old(link))) {
        seen.set(key, link);
      }
    }
    return [...seen].map(([key, link]) => ({ key, link }));
  };

  const loadOne = async (key: string, link: FormRunnerLink): Promise<CustodianPlans> => {
    const base = { key, runner: linkKey(link) };
    try {
      const answer = await deps.queries.custodyPlans(link);
      return { ...base, plans: answer.plans, warnings: answer.warnings };
    } catch (error) {
      return { ...base, plans: [], warnings: [], error: (error as Error).message };
    }
  };

  const load = async (): Promise<Pick<PlansState, "custodians" | "list">> => {
    const [custodians, list] = await Promise.all([
      Promise.all(custodianLinks().map(({ key, link }) => loadOne(key, link))),
      deps.botPlans(),
    ]);
    return { custodians, list };
  };

  const reload = async (state: PlansState): Promise<void> => {
    const fresh = await load();
    state.custodians = fresh.custodians;
    state.list = fresh.list;
  };

  const linkOf = (custodian: string): FormRunnerLink | undefined =>
    custodianLinks().find((entry) => entry.key === custodian)?.link;

  const infoOf = (state: PlansState, ref: PlanRef): PlanInfo | undefined =>
    ref.custodian === undefined
      ? undefined
      : state.custodians
          .find((entry) => entry.key === ref.custodian)
          ?.plans.find((plan) => plan.name === ref.name);

  /** The bot's plans as rows: each where a custodian reached has it, or alone. */
  const rows = (state: PlansState): PlanRef[] => {
    const out: PlanRef[] = [];
    for (const name of state.list ?? []) {
      const holders = state.custodians.filter((entry) =>
        entry.plans.some((plan) => plan.name === name),
      );
      if (holders.length === 0) {
        out.push({ name });
      }
      for (const holder of holders) {
        out.push({ name, custodian: holder.key });
      }
    }
    return out;
  };

  /** Custodians are named only when there are several. */
  const several = (state: PlansState): boolean => state.custodians.length > 1;

  const pressed =
    (run: (ctx: FormContext<PlansState>) => void | Promise<void>) =>
    (ctx: FormContext<PlansState>): void | Promise<void> => {
      delete ctx.state.done;
      return run(ctx);
    };

  const doneLine = (state: PlansState): string =>
    state.done === undefined ? "" : `\n\n${state.done}`;

  /** Turns a model tool on or off for a plan, through its custodian. */
  const toggle = async (
    ctx: FormContext<PlansState>,
    ref: PlanRef,
    capability: Capability,
    on: boolean,
  ): Promise<void> => {
    const link = ref.custodian === undefined ? undefined : linkOf(ref.custodian);
    if (link === undefined || ref.custodian === undefined) {
      ctx.note("Its custodian isn't reached now: no runner of its user is attached.");
      return;
    }
    try {
      await deps.queries.custodyAllow(link, ref.name, capability, on);
      ctx.state.done = on
        ? `🧰 ${code(ref.name)} may be spent on ${code(capability)} now. Runners take it when they check again (at their start and each spawn; the one that carried it, now).`
        : `🧰 ${code(ref.name)} isn't spent on ${code(capability)} any more. Runners take it when they check again (at their start and each spawn; the one that carried it, now).`;
    } catch (error) {
      ctx.note(`Not done: ${esc((error as Error).message)}`);
    }
    await reload(ctx.state);
  };

  const views: Record<string, (ctx: FormContext<PlansState>) => FormView<PlansState>> = {
    plan: (ctx) => {
      const ref = ctx.view.data as PlanRef;
      const info = infoOf(ctx.state, ref);
      const fact = ref.custodian === undefined ? undefined : deps.facts(ref.custodian, ref.name);
      const now = deps.now();
      const where = ref.custodian === undefined ? "" : ` · ${esc(ref.custodian)}`;
      const lines = [`${head(esc(ref.name))}${where}`, ""];
      if (info === undefined) {
        lines.push(
          ref.custodian === undefined
            ? "❔ No custodian reached has this plan: it may be on a user or host with no runner attached now, or gone."
            : "❔ Its custodian doesn't list it any more.",
        );
      } else {
        lines.push(
          `${mark(info, fact, now)} <b>Plan</b>: ${kindText(info)}${info.created === undefined ? "" : `, made ${esc(info.created)}`}`,
          `<b>State</b>: ${info.problem === undefined ? "ready" : esc(info.problem)}`,
          `<b>Usage</b>: ${usageText(fact, now, true)}`,
          "",
          "<b>Model tools</b> its account may be spent on (its <code>allow:</code>):",
        );
      }
      const rows: FormView<PlansState>["rows"] = [];
      if (info !== undefined) {
        for (const capability of CAPABILITIES) {
          const on = info.allow?.includes(capability) === true;
          rows.push([
            {
              text: `${on ? "✅" : "⬜"} ${capability}`,
              run: pressed((c) => toggle(c, ref, capability, !on)),
            },
          ]);
        }
      }
      const actions: FormView<PlansState>["rows"][number] = [];
      if (ctx.state.list?.includes(ref.name) === true) {
        actions.push({
          text: "🔌 Detach",
          run: pressed((c) => c.open({ id: "detach", data: ref })),
        });
      }
      if (info !== undefined) {
        actions.push({
          text: "🗑 Delete",
          run: pressed(async (c) => {
            const bots = await deps.botsListing(ref.name);
            c.open({ id: "delete", data: { ...ref, bots } });
          }),
        });
      }
      if (actions.length > 0) {
        rows.push(actions);
      }
      return { html: `${lines.join("\n")}${doneLine(ctx.state)}`, rows, back: "⬅️ Plans" };
    },
    detach: (ctx) => {
      const ref = ctx.view.data as PlanRef;
      return {
        html: `${head(`Detach ${esc(ref.name)}?`)}\n\nIt leaves this bot's list: the bot's runners don't start sessions on it any more (a session running on it now keeps it until its runner restarts). The plan stays in its custodian, and in other bots' lists.`,
        rows: [
          [
            {
              text: "🔌 Yes, detach it",
              run: pressed(async (c) => {
                const list = (await deps.botPlans()) ?? [];
                try {
                  await deps.setBotPlans(list.filter((name) => name !== ref.name));
                  c.state.done = `🔌 ${code(ref.name)} is detached from this bot.`;
                } catch (error) {
                  c.note(`Not done: ${esc((error as Error).message)}`);
                }
                await reload(c.state);
                c.home();
              }),
            },
          ],
        ],
        back: "⬅️ Back",
      };
    },
    delete: (ctx) => {
      const ref = ctx.view.data as PlanRef & { bots: string[] };
      const bots =
        ref.bots.length === 0
          ? "No bot's config lists it."
          : `Bots whose config lists it, and that lose it: ${ref.bots.map(code).join(", ")}.`;
      return {
        html: `${head(`Delete ${esc(ref.name)}?`)}${ref.custodian === undefined ? "" : ` · ${esc(ref.custodian)}`}\n\nIts custodian removes it from <code>custody.yaml</code> and deletes its folder, with its credentials: sessions anywhere that run on it can't start on it again. Revoking the token itself is yours, in the provider's settings.\n\n${bots}`,
        rows: [
          [
            {
              text: "🗑 Yes, delete it",
              run: pressed(async (c) => {
                const link = ref.custodian === undefined ? undefined : linkOf(ref.custodian);
                if (link === undefined || ref.custodian === undefined) {
                  c.note("Its custodian isn't reached now: no runner of its user is attached.");
                  c.back();
                  return;
                }
                try {
                  await deps.queries.custodyDelete(link, ref.name);
                } catch (error) {
                  c.note(`Not done: ${esc((error as Error).message)}`);
                  await reload(c.state);
                  c.back();
                  return;
                }
                deps.forgetFacts(ref.custodian, ref.name);
                await reload(c.state);
                // Another custodian still holding a plan by that name keeps the bots' lists.
                const elsewhere = c.state.custodians.some((entry) =>
                  entry.plans.some((plan) => plan.name === ref.name),
                );
                let detached = "";
                if (!elsewhere) {
                  const out = await deps.detachEverywhere(ref.name);
                  detached =
                    (out.detached.length === 0
                      ? ""
                      : ` Detached from ${out.detached.map(code).join(", ")}.`) +
                    (out.failed.length === 0
                      ? ""
                      : ` Not detached: ${out.failed.map(esc).join("; ")}.`);
                  await reload(c.state);
                } else {
                  detached = " Another custodian has a plan by that name: the bots' lists keep it.";
                }
                c.state.done = `🗑 ${code(ref.name)} is deleted from ${esc(ref.custodian)}.${detached}`;
                c.home();
              }),
            },
          ],
        ],
        back: "⬅️ Back",
      };
    },
  };

  const fields = (state: PlansState): FormField<PlansState>[] => {
    const fields: FormField<PlansState>[] = [];
    const now = deps.now();
    if (state.list === undefined) {
      fields.push({
        button: "",
        line: "<i>This bot has no plan list (</i><code>custody.plans</code><i> in its config): its runners use their own runner config's </i><code>custody.plans</code><i>.</i>",
        noButton: true,
      });
    } else if (state.list.length === 0) {
      fields.push({
        button: "",
        line: "<i>No plans: the bot's runners start their sessions on their own login.</i>",
        noButton: true,
      });
    }
    for (const ref of rows(state)) {
      const info = infoOf(state, ref);
      const fact = ref.custodian === undefined ? undefined : deps.facts(ref.custodian, ref.name);
      const where = several(state) && ref.custodian !== undefined ? ` · ${esc(ref.custodian)}` : "";
      const about =
        info === undefined
          ? "<i>no custodian reached has it</i>"
          : `${kindText(info)}${toolsText(info)}`;
      const usage =
        info === undefined
          ? ""
          : info.problem !== undefined
            ? `\n      ⚠️ ${esc(info.problem)}`
            : info.provider === "claude"
              ? `\n      ${usageText(fact, now)}`
              : "";
      fields.push({
        button: `${mark(info, fact, now)} ${ref.name}${several(state) && ref.custodian !== undefined ? ` · ${ref.custodian}` : ""}`,
        line: `${mark(info, fact, now)} <b>${esc(ref.name)}</b>${where} · ${about}${usage}`,
        open: (ctx) => {
          delete ctx.state.done;
          ctx.open({ id: "plan", data: ref });
        },
      });
    }
    for (const custodian of state.custodians) {
      if (custodian.error !== undefined) {
        fields.push({
          button: "",
          line: `\n<i>⚠️ ${esc(custodian.key)}: ${esc(custodian.error)}</i>`,
          noButton: true,
        });
      }
      for (const warning of custodian.warnings) {
        fields.push({
          button: "",
          line: `<i>⚠️ ${esc(custodian.key)}: ${esc(warning)}</i>`,
          noButton: true,
        });
      }
    }
    if (state.custodians.length === 0) {
      fields.push({
        button: "",
        line: "\n<i>No runner is attached, so no custodian is reached: plans show as the bot's list names them.</i>",
        noButton: true,
      });
    }
    return fields;
  };

  return {
    name: "plans",
    loading: `${head("Plans")}\n\n<i>Asking the custodians…</i>`,
    cancelled: "🎫 Plans closed: they stay as they are.",
    title: (state) =>
      `${head("Plans")}\nThe plans this bot's runner sessions run on, with their usage.${doneLine(state)}`,
    fields,
    view: (ref: ViewRef, ctx) => {
      const draw = views[ref.id];
      return draw === undefined ? { html: "?", rows: [] } : draw(ctx);
    },
    action: {
      button: "↻ Refresh",
      run: async (state) => {
        delete state.done;
        await reload(state);
        return { view: { id: "form" } };
      },
    },
    init: async () => ({ state: await load() }),
  };
}
