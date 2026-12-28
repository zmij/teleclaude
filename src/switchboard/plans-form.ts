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
 *
 * ➕ Log in (protocol 8) has a custodian run the provider's login for a new plan: the owner gets
 * the address to sign in at (and a Codex device code), and for Claude sends back the code the
 * page shows, as a secret answer (deleted from the chat at once, never stored). The plan is
 * attached to the bot's list once it is made. No deadline is set: the login waits as long as the
 * provider's flow does, or until ✖ Cancel.
 *
 * 🔗 Attach puts a plan a reached custodian has already on the bot's list: it lists the plans
 * of the custodians reached that the list doesn't name (a list names plans, not custodians, so a
 * name two custodians have shows once for each, and is attached once), and attaches the one
 * picked after a confirmation. A plan with a problem may be attached too: its problem is shown.
 */
import { randomUUID } from "node:crypto";
import { LOGIN_CODE, PLAN_NAME, type PlanInfo, type PlanProvider } from "../shared/custody.js";
import { escapeMarkdown } from "../shared/format.js";
import { CAPABILITIES, type Capability } from "../shared/grants.js";
import type { LimitWindow } from "../shared/protocol.js";
import { SPAWN_CUSTODY_PROTOCOL, SPAWN_LOGIN_PROTOCOL } from "../shared/spawn.js";
import {
  escapeHtml as esc,
  type FormButton,
  type FormContext,
  type FormDefinition,
  type FormField,
  type FormView,
  type TypedField,
  type ViewRef,
} from "./form-engine.js";
import type { PlanFact } from "./plan-facts.js";
import { type FormRunnerLink, linkKey, type SpawnQueries } from "./spawn-query.js";

/** What the dialogue needs from the switchboard, beside the engine's port. */
export interface PlansFormDeps {
  /** The runners attached now, in the order they linked. */
  runners(): FormRunnerLink[];
  queries: Pick<
    SpawnQueries,
    | "custodyPlans"
    | "custodyDelete"
    | "custodyAllow"
    | "custodyLoginStart"
    | "custodyLoginCode"
    | "custodyLoginWait"
    | "custodyLoginCancel"
  >;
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
  /** A new login's id (tests fix it). */
  loginId?: () => string;
}

/** A login to a new plan under way in the dialogue. */
export interface LoginState {
  id: string;
  custodian: string;
  provider: PlanProvider;
  plan: string;
  /** starting: asked for the address; signing-in: the owner's turn; failed: it ended without a plan. */
  phase: "starting" | "signing-in" | "failed";
  url?: string;
  /** A Codex device code to enter at the address. */
  code?: string;
  /** Claude's code was passed on: the token is being made. */
  coded?: boolean;
  error?: string;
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
  /** A login under way (or just failed). */
  login?: LoginState;
}

/** `/plans` takes nothing. */
export type PlansInput = Record<string, never>;

/** A plan of the bot's, as a row: where it is (none: no custodian reached has it). */
interface PlanRef {
  name: string;
  custodian?: string;
}

const head = (title: string): string => `🎫 <b>${title}</b>`;

const PROVIDER_NAMES: Record<PlanProvider, string> = {
  claude: "Claude",
  codex: "Codex (ChatGPT)",
};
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

  /** The custodians a login can run in: through a runner that runs logins (protocol 8). */
  const loginCustodians = (): string[] =>
    custodianLinks()
      .filter(({ link }) => (link.spawnProtocol ?? 1) >= SPAWN_LOGIN_PROTOCOL)
      .map(({ key }) => key);

  /** The login of an older form, if one is still under way: a new `/plans` cancels it. */
  let active: { id: string; link: FormRunnerLink } | undefined;

  const cancelActive = async (): Promise<void> => {
    const left = active;
    active = undefined;
    if (left !== undefined) {
      await deps.queries.custodyLoginCancel(left.link, left.id).catch(() => {});
    }
  };

  /** Puts a plan on the bot's list (making the list when it has none). */
  const addToList = async (plan: string): Promise<void> => {
    const list = (await deps.botPlans()) ?? [];
    if (!list.includes(plan)) {
      await deps.setBotPlans([...list, plan]);
    }
  };

  /** Puts a new plan on the bot's list: what happened, as the end of a done line. */
  const attach = async (plan: string): Promise<string> => {
    try {
      await addToList(plan);
      return ` It is on this bot's list now.`;
    } catch (error) {
      return ` It couldn't be put on this bot's list: ${esc((error as Error).message)}.`;
    }
  };

  /**
   * Runs a login past its start: asks for the address, then waits for its end, without a
   * deadline, outside the form's turn (so ✖ Cancel can be pressed meanwhile). Each step shows
   * through `later`; a form gone by then shows nothing, but a plan made is still attached.
   */
  const runLogin = (ctx: FormContext<PlansState>, login: LoginState, link: FormRunnerLink) => {
    const current = (c: FormContext<PlansState>): LoginState | undefined =>
      c.state.login?.id === login.id ? c.state.login : undefined;
    const failed = (why: string) => (c: FormContext<PlansState>) => {
      const now = current(c);
      if (now !== undefined) {
        now.phase = "failed";
        now.error = why;
      }
    };
    void (async () => {
      try {
        const prompt = await deps.queries.custodyLoginStart(link, {
          login: login.id,
          provider: login.provider,
          plan: login.plan,
        });
        ctx.later((c) => {
          const now = current(c);
          if (now !== undefined && now.phase === "starting") {
            now.phase = "signing-in";
            now.url = prompt.url;
            if (prompt.code !== undefined) {
              now.code = prompt.code;
            }
          }
        });
      } catch (error) {
        if (active?.id === login.id) {
          active = undefined;
        }
        ctx.later(failed((error as Error).message));
        return;
      }
      let made: { plan: string };
      try {
        made = await deps.queries.custodyLoginWait(link, login.id);
      } catch (error) {
        if (active?.id === login.id) {
          active = undefined;
        }
        ctx.later(failed((error as Error).message));
        return;
      }
      if (active?.id === login.id) {
        active = undefined;
      }
      const attached = await attach(made.plan);
      ctx.later(async (c) => {
        if (current(c) === undefined) {
          return;
        }
        delete c.state.login;
        await reload(c.state);
        c.state.done = `✅ ${code(made.plan)} is made in ${esc(login.custodian)}.${attached}`;
        c.home();
      });
    })();
  };

  /** The new plan's name, asked in the dialogue; the login starts once it is taken. */
  const nameField = (custodian: string, provider: PlanProvider): TypedField<PlansState> => ({
    ask: `The new ${PROVIDER_NAMES[provider]} plan's name in ${escapeMarkdown(custodian)}: letters, digits, _ and -.`,
    placeholder: "work",
    take: (text, ctx) => {
      if (!PLAN_NAME.test(text)) {
        return "A plan's name is letters, digits, _ and - (up to 64), starting with a letter or digit.";
      }
      const there = ctx.state.custodians.find((entry) => entry.key === custodian);
      if (there?.plans.some((plan) => plan.name === text) === true) {
        return `${custodian} has a plan ${text} already: choose another name.`;
      }
      const link = linkOf(custodian);
      if (link === undefined) {
        return `${custodian} isn't reached now: no runner of its user is attached.`;
      }
      const login: LoginState = {
        id: (deps.loginId ?? (() => randomUUID().replaceAll("-", "")))(),
        custodian,
        provider,
        plan: text,
        phase: "starting",
      };
      ctx.state.login = login;
      active = { id: login.id, link };
      // After the form comes back from the prompt: the login's view.
      ctx.later((c) => c.open({ id: "login" }));
      runLogin(ctx, login, link);
      return undefined;
    },
  });

  /** Claude's code, from the page the owner signed in at: a secret answer. */
  const codeField = (login: LoginState): TypedField<PlansState> => ({
    ask: "The code Anthropic's page shows after you sign in. Your message is deleted from the chat at once and goes only to the custodian.",
    placeholder: "code",
    secret: true,
    take: async (text, ctx) => {
      if (!LOGIN_CODE.test(text)) {
        return "The code is one word, without spaces: paste it as the page shows it.";
      }
      const link = linkOf(login.custodian);
      if (link === undefined) {
        return `${login.custodian} isn't reached now: no runner of its user is attached.`;
      }
      try {
        await deps.queries.custodyLoginCode(link, login.id, text);
      } catch (error) {
        return `Not passed on: ${(error as Error).message}`;
      }
      const now = ctx.state.login;
      if (now?.id === login.id) {
        now.coded = true;
      }
      ctx.later((c) => c.open({ id: "login" }));
      return undefined;
    },
  });

  /** Cancels the login under way: its process killed, its half-made plan removed. */
  const cancelLogin = async (ctx: FormContext<PlansState>): Promise<void> => {
    const login = ctx.state.login;
    delete ctx.state.login;
    if (login === undefined || login.phase === "failed") {
      ctx.home();
      return;
    }
    if (active?.id === login.id) {
      active = undefined;
    }
    const link = linkOf(login.custodian);
    try {
      if (link === undefined) {
        throw new Error(`${login.custodian} isn't reached now`);
      }
      await deps.queries.custodyLoginCancel(link, login.id);
      ctx.state.done = `✖ The login to ${code(login.plan)} is cancelled: nothing was made.`;
    } catch (error) {
      ctx.note(`The login couldn't be cancelled: ${esc((error as Error).message)}`);
    }
    ctx.home();
  };

  const loginButton = (): FormButton<PlansState> => ({
    text: "➕ Log in to a new plan",
    run: pressed((c) => {
      const custodians = loginCustodians();
      if (custodians.length === 0) {
        c.note(
          custodianLinks().length === 0
            ? "No runner is attached, so no custodian is reached to log in."
            : "The runners attached are too old to log in to plans: update them.",
        );
        return;
      }
      const only = custodians[0];
      if (custodians.length === 1 && only !== undefined) {
        c.open({ id: "login-provider", data: only });
      } else {
        c.open({ id: "login-where" });
      }
    }),
  });

  /** The plans of the custodians reached that the bot's list doesn't name: one per custodian. */
  const attachable = (state: PlansState): { ref: PlanRef; info: PlanInfo }[] =>
    state.custodians.flatMap((custodian) =>
      custodian.plans
        .filter((plan) => state.list?.includes(plan.name) !== true)
        .map((info) => ({ ref: { name: info.name, custodian: custodian.key }, info })),
    );

  const attachButton = (): FormButton<PlansState> => ({
    text: "🔗 Attach a plan",
    run: pressed((c) => {
      if (c.state.custodians.length === 0) {
        c.note("No runner is attached, so no custodian is reached.");
        return;
      }
      if (attachable(c.state).length === 0) {
        c.note("Every plan the custodians reached have is on this bot's list.");
        return;
      }
      c.open({ id: "attach-which" });
    }),
  });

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
    "attach-which": (ctx) => {
      const plans = attachable(ctx.state);
      const named = several(ctx.state);
      const lines = plans.map(({ ref, info }) => {
        const where = named && ref.custodian !== undefined ? ` · ${esc(ref.custodian)}` : "";
        const problem = info.problem === undefined ? "" : `\n      ⚠️ ${esc(info.problem)}`;
        return `${info.problem === undefined ? "▫️" : "⚠️"} <b>${esc(ref.name)}</b>${where} · ${kindText(info)}${problem}`;
      });
      return {
        html: `${head("Attach a plan")}\n\nThe plans the custodians reached have that aren't on this bot's list:${lines.length === 0 ? "\n\n<i>None now.</i>" : `\n\n${lines.join("\n")}`}`,
        rows: plans.map(({ ref, info }) => [
          {
            text: `${info.problem === undefined ? "" : "⚠️ "}${ref.name}${named && ref.custodian !== undefined ? ` · ${ref.custodian}` : ""}`,
            run: pressed((c) => c.open({ id: "attach", data: ref })),
          },
        ]),
        back: "⬅️ Plans",
      };
    },
    attach: (ctx) => {
      const ref = ctx.view.data as PlanRef;
      const info = infoOf(ctx.state, ref);
      const where =
        several(ctx.state) && ref.custodian !== undefined ? ` · ${esc(ref.custodian)}` : "";
      const about = info === undefined ? "" : `\n\n<b>Plan</b>: ${kindText(info)}`;
      const problem = info?.problem === undefined ? "" : `\n⚠️ <b>State</b>: ${esc(info.problem)}`;
      const noList =
        ctx.state.list === undefined
          ? "\n\nThis bot has no plan list yet: this plan starts one, and the bot's runners then use it instead of their runner config's <code>custody.plans</code>."
          : "";
      return {
        html: `${head(`Attach ${esc(ref.name)}?`)}${where}${about}${problem}\n\nIt goes on this bot's list: the bot's runners may start sessions on it, and its model tools serve the bot (sessions skip a plan their harness can't run on). The list names the plan, not its custodian; the plan stays in its custodian.${noList}`,
        rows: [
          [
            {
              text: "🔗 Yes, attach it",
              run: pressed(async (c) => {
                try {
                  await addToList(ref.name);
                  c.state.done = `✅ ${code(ref.name)} is on this bot's list now.`;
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
    "login-where": () => ({
      html: `${head("Log in to a new plan")}\n\nWhose custodian keeps it? (a user and host with a runner attached)`,
      rows: loginCustodians().map((custodian) => [
        {
          text: custodian,
          run: (c: FormContext<PlansState>) => c.open({ id: "login-provider", data: custodian }),
        },
      ]),
    }),
    "login-provider": (ctx) => {
      const custodian = ctx.view.data as string;
      const noList =
        ctx.state.list === undefined
          ? "\n\nThis bot has no plan list yet: the new plan starts one, and the bot's runners then use it instead of their runner config's <code>custody.plans</code>."
          : "";
      return {
        html: `${head("Log in to a new plan")} · ${esc(custodian)}\n\n<b>Claude</b>: a <code>setup-token</code> (a year), for sessions. You sign in on Anthropic's page and send me the code it shows.\n<b>Codex (ChatGPT)</b>: a sign-in of its own, for model tools. You sign in and enter the code I show.\n\nThe custodian runs the provider's own login; the credentials stay with it.${noList}`,
        rows: [
          (["claude", "codex"] as const).map((provider) => ({
            text: PROVIDER_NAMES[provider],
            run: (c: FormContext<PlansState>) => c.ask(nameField(custodian, provider)),
          })),
        ],
      };
    },
    login: (ctx) => {
      const login = ctx.state.login;
      if (login === undefined) {
        return {
          html: `${head("Log in")}\n\n<i>No login under way.</i>`,
          rows: [],
          back: "⬅️ Plans",
        };
      }
      const title = `${head(`Log in: ${esc(login.plan)}`)} · ${esc(PROVIDER_NAMES[login.provider])} · ${esc(login.custodian)}`;
      const cancel: FormButton<PlansState> = { text: "✖ Cancel", run: cancelLogin };
      if (login.phase === "failed") {
        return {
          html: `${title}\n\n❌ The login ended without a plan: ${esc(login.error ?? "no reason given")}`,
          rows: [[{ text: "⬅️ Plans", run: cancelLogin }]],
          back: false,
        };
      }
      if (login.phase === "starting" || login.url === undefined) {
        return {
          html: `${title}\n\n<i>Starting the provider's login…</i>`,
          rows: [[cancel]],
          back: false,
        };
      }
      const open: FormButton<PlansState> = { text: "🌐 Open the sign-in page", url: login.url };
      if (login.provider === "codex") {
        return {
          html: `${title}\n\n1. Open ${esc(login.url)} and sign in.\n2. Enter this code there: <code>${esc(login.code ?? "")}</code>\n\nThe custodian waits for the sign-in (the code's expiry is the provider's).`,
          rows: [
            [open],
            ...(login.code === undefined ? [] : [[{ text: "📋 Copy the code", copy: login.code }]]),
            [cancel],
          ],
          back: false,
        };
      }
      if (login.coded === true) {
        return {
          html: `${title}\n\n<i>Code passed on: the custodian is making the token…</i>`,
          rows: [[cancel]],
          back: false,
        };
      }
      return {
        html: `${title}\n\n1. Open the sign-in page and sign in.\n2. Send me the code the page shows (✍️ below): your message is deleted at once.`,
        rows: [
          [open],
          [{ text: "✍️ Send the code", run: (c) => c.ask(codeField(login)) }],
          [cancel],
        ],
        back: false,
      };
    },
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
            : // A Claude plan's readings come from its sessions' turns, a Codex plan's also from
              // the model calls made on it.
              `\n      ${usageText(fact, now)}`;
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
    dismiss: "✖️ Close",
    title: (state) =>
      `${head("Plans")}\nThe plans this bot's runner sessions run on, with their usage.${doneLine(state)}`,
    fields,
    extraRows: () => [[loginButton(), attachButton()]],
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
    init: async () => {
      // A login left under way in an older form is cancelled: nobody sees it any more.
      await cancelActive();
      return { state: await load() };
    },
  };
}
