/**
 * The runner's side of credential custody (docs/design/credential-custody.md): which plans a
 * session may use, asking the custodian for a plan's credentials at each harness launch, and
 * `teleclaude custodian`. The custodian is started on demand, as the switchboard is, so custody
 * needs no setup beyond its files; a runner config without `custody:` never reaches it.
 *
 * A plan's token is a {@link Secret} from the custodian's reply until the runner hands it to
 * claude's environment; it goes into no log line, error or state file.
 */
import { connect, type Socket } from "node:net";
import { Secret } from "../shared/config.js";
import {
  type CustodianReply,
  type CustodianRequest,
  custodianPaths,
  custodyLine,
  type PlanInfo,
  type PlanReading,
  parseCustodianReply,
  readingOut,
  SETUP_TOKEN,
} from "../shared/custody.js";
import { connectOrStart } from "../shared/launcher.js";
import { NdjsonDecoder } from "../shared/ndjson.js";
import { ensureRuntimeDir } from "../shared/paths.js";
import { canUseScope } from "../shared/scope.js";
import { switchboardEnv } from "../shared/switchboard-env.js";
import type { CustodyAdapter } from "./harness/events.js";

/** The custodian's systemd scope: a runner's service restarting doesn't take it along. */
export const CUSTODIAN_SCOPE = "teleclaude-custodian.scope";

/** How long one request to the custodian may take. */
const REQUEST_TIMEOUT_MS = 10_000;

/** The environment variable claude takes a `setup-token` from. */
export const OAUTH_TOKEN_ENV = "CLAUDE_CODE_OAUTH_TOKEN";

/**
 * The plans a runner's sessions may use (the runner config's `custody:`): undefined when the
 * config has no custody at all, so its sessions start as they always did.
 */
export interface CustodyChoice {
  /** `custody.plans`: the runner's sessions', in order. */
  plans: string[];
  /** `custody.sessions`: a session's own list, by its name; an empty one runs without custody. */
  sessions: Map<string, string[]>;
  /**
   * `custody.on-limit`: what a session does when its plan runs out. `offer` (the default): it
   * pauses, offering the owner a switch; `switch`: it goes on on the next plan of its list that
   * isn't used up, by itself.
   */
  onLimit?: OnLimit;
}

/** What a session does when its plan runs out (`custody.on-limit`). */
export const ON_LIMIT = ["offer", "switch"] as const;
export type OnLimit = (typeof ON_LIMIT)[number];

/**
 * A session's plans: its own in the config, else the ones it inherits (from the session it was
 * spawned from, or a spawn's record), else the runner's. Undefined without custody.
 */
export function plansFor(
  choice: CustodyChoice | undefined,
  name: string,
  inherited?: readonly string[],
): string[] | undefined {
  if (choice === undefined) {
    // No custody in the config (any more): as before custody, whatever a spawn's record says.
    return undefined;
  }
  return [...(choice.sessions.get(name) ?? inherited ?? choice.plans)];
}

/**
 * The plan a session runs on: the one the owner chose for it (`chosen`, kept in its state), while
 * that is still in its list; else the first of its list.
 */
export function currentPlan(
  plans: readonly string[] | undefined,
  chosen?: unknown,
): string | undefined {
  if (typeof chosen === "string" && plans?.includes(chosen) === true) {
    return chosen;
  }
  return plans?.[0];
}

/**
 * The plan a usage-limit pause offers to switch to: the next in the session's list after the one
 * that ran out, going round to the start, passing over those `out` says are used up; none when
 * the list has no other.
 */
export function nextPlan(
  plans: readonly string[],
  current: string,
  out: (plan: string) => boolean = () => false,
): string | undefined {
  return nextPlans(plans, current, out)[0];
}

/** The plans after `current` in the session's list, going round, without the used-up ones. */
export function nextPlans(
  plans: readonly string[],
  current: string,
  out: (plan: string) => boolean = () => false,
): string[] {
  const at = plans.indexOf(current);
  const next: string[] = [];
  for (let step = 1; step < plans.length; step++) {
    const plan = plans[(at + step) % plans.length];
    if (plan !== undefined && plan !== current && !next.includes(plan) && !out(plan)) {
      next.push(plan);
    }
  }
  return next;
}

/**
 * The runner's readings of its plans' limits: its sessions' own (each turn's), passed on to the
 * custodian, which keeps them for every runner of the user, and the custodian's, taken from its
 * list of plans. The newest reading of a plan wins.
 */
export class PlanReadings {
  readonly #readings = new Map<string, PlanReading>();
  readonly #send: ((plan: string, reading: PlanReading) => void) | undefined;

  constructor(send?: (plan: string, reading: PlanReading) => void) {
    this.#send = send;
  }

  #keep(plan: string, reading: PlanReading): boolean {
    const kept = this.#readings.get(plan);
    if (kept !== undefined && kept.at > reading.at) {
      return false;
    }
    this.#readings.set(plan, reading);
    return true;
  }

  /** A session's turn read its plan's limits. */
  report(plan: string, reading: PlanReading): void {
    if (this.#keep(plan, reading)) {
      this.#send?.(plan, reading);
    }
  }

  /** The custodian's readings, from its list of plans. */
  merge(plans: readonly PlanInfo[]): void {
    for (const info of plans) {
      if (info.reading !== undefined) {
        this.#keep(info.name, info.reading);
      }
    }
  }

  /** The reading that says a plan is used up at `now`; undefined when none does. */
  out(plan: string, now: number): PlanReading | undefined {
    const reading = this.#readings.get(plan);
    return readingOut(reading, now) ? reading : undefined;
  }
}

/** Passes a session's reading of its plan's limits to the custodian, for the user's other runners. */
export async function sendReading(
  plan: string,
  reading: PlanReading,
  ask: CustodianAsk,
): Promise<void> {
  const reply = await ask({ id: nextId++, type: "reading", plan, reading });
  if (!reply.ok) {
    throw new Error(reply.error);
  }
}

/** Why a used-up plan can't be used: until when. */
export function usedUpText(reading: PlanReading): string {
  return reading.resetsAt === undefined
    ? "its usage limit was reached"
    : `its usage limit was reached until ${new Date(reading.resetsAt).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/** What `/plans` shows: the plan the session is on, the one it switches to, and its list. */
export function planText(plans: readonly string[], current: string, switching?: string): string {
  const head =
    switching === undefined || switching === current
      ? `Plan: ${current}.`
      : `Plan: ${current}, switching to ${switching} at the end of the turn.`;
  const others = plans.filter((plan) => plan !== current);
  return others.length === 0
    ? `${head} This session has no other plan.`
    : `${head} This session's plans: ${plans.join(", ")}.`;
}

/** The buttons under `/plans`: one per other plan of the session's. */
export function planButtons(
  plans: readonly string[],
  current: string,
): { text: string; label: string }[][] {
  return plans
    .filter((plan) => plan !== current)
    .map((plan) => [{ text: `🔀 ${plan}`, label: `plan:${plan}` }]);
}

/**
 * Why a plan can't be switched to now, as the custodian sees it (no file, a loose mode, ...);
 * undefined when it can. Never a secret: the `plans` answer holds none.
 */
export async function planProblem(
  plan: string,
  ask: CustodianAsk,
  adapter: CustodyAdapter = CLAUDE_CUSTODY,
  readings?: { plans: PlanReadings; now: number },
): Promise<string | undefined> {
  const reply = await ask({ id: nextId++, type: "plans" });
  if (!reply.ok) {
    return reply.error;
  }
  if (reply.type !== "plans") {
    return "the custodian answered with something else";
  }
  readings?.plans.merge(reply.plans);
  const info = reply.plans.find((entry) => entry.name === plan);
  if (info === undefined) {
    return "custody.yaml has no such plan";
  }
  if (info.provider !== adapter.provider || adapter.tokenEnv[info.kind] === undefined) {
    return `it is a ${info.provider} ${info.kind} plan, not one of ${adapter.provider}'s (${Object.keys(adapter.tokenEnv).join(", ")})`;
  }
  if (info.problem !== undefined) {
    return info.problem;
  }
  const out = readings?.plans.out(plan, readings.now);
  return out === undefined ? undefined : usedUpText(out);
}

/**
 * Variables claude takes over `CLAUDE_CODE_OAUTH_TOKEN` (its authentication precedence): set
 * in the runner's environment, they would run a session on a plan on something else.
 */
export const OVERRIDING_KEYS = ["ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_API_KEY"] as const;

/** What to do about keys that override a plan's token: what to keep in state, and what to say. */
export interface KeyWarning {
  /** The condition warned about (the plan and the keys), kept so it is told once; undefined: none. */
  condition?: string;
  /** The warning for the owner, when the condition is new. */
  text?: string;
}

/**
 * The setup warning for a session on a plan whose launch would carry a key that overrides the
 * plan's token: told once per condition (`warned` is the one told before, from the session's
 * state), again only when the plan or the keys change. Never names a key's value.
 */
export function keyWarning(
  plan: string | undefined,
  env: Readonly<Record<string, string | undefined>>,
  warned: unknown,
  overriding: readonly string[] = OVERRIDING_KEYS,
  harness = "claude",
): KeyWarning {
  const keys = plan === undefined ? [] : overriding.filter((name) => (env[name] ?? "") !== "");
  if (plan === undefined || keys.length === 0) {
    return {};
  }
  const condition = `${plan}:${keys.join(",")}`;
  if (condition === warned) {
    return { condition };
  }
  const names = keys.join(" and ");
  return {
    condition,
    text:
      `⚠ Setup: this session runs on the custody plan ${plan}, but ${names} ` +
      `${keys.length === 1 ? "is" : "are"} set in the runner's environment (its service or the ` +
      `shell that started it), and ${harness} takes ${keys.length === 1 ? "it" : "them"} over the ` +
      `plan's token: the session doesn't run on ${plan}. Remove ${keys.length === 1 ? "it" : "them"} ` +
      "from the runner's environment to use the plan.",
  };
}

/** A connection that sends one request and gets its reply. */
export type CustodianAsk = (request: CustodianRequest) => Promise<CustodianReply>;

/** Asks over a connected socket: one request, one reply, then it closes. */
export function askOver(socket: Socket, request: CustodianRequest): Promise<CustodianReply> {
  return new Promise((resolve, reject) => {
    const decoder = new NdjsonDecoder(64 * 1024);
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error("the custodian did not answer in time"));
    }, REQUEST_TIMEOUT_MS);
    let settled = false;
    const done = (error: Error | undefined, reply?: CustodianReply): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      socket.removeAllListeners("data");
      socket.end();
      if (error !== undefined) {
        reject(error);
      } else {
        resolve(reply as CustodianReply);
      }
    };
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      let values: unknown[];
      try {
        values = decoder.push(chunk);
      } catch {
        done(new Error("the custodian's answer is not valid"));
        return;
      }
      for (const value of values) {
        const reply = parseCustodianReply(value);
        if (reply === undefined || reply.id !== request.id) {
          done(new Error("the custodian's answer is not valid"));
        } else {
          done(undefined, reply);
        }
        return;
      }
    });
    socket.once("error", (error) => done(new Error(`the custodian: ${error.message}`)));
    socket.once("close", () => done(new Error("the custodian closed the connection")));
    socket.write(custodyLine(request));
  });
}

function connectSocket(file: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = connect(file);
    socket.once("connect", () => {
      socket.off("error", reject);
      resolve(socket);
    });
    socket.once("error", reject);
  });
}

/**
 * Asks the custodian, starting it when none runs (`start`), or only when one runs. `script`
 * is the runner's own bundle, which runs it as `teleclaude custodian run`.
 */
export async function askCustodian(
  request: CustodianRequest,
  options: { script: string; start: boolean },
): Promise<CustodianReply> {
  const runtime = await ensureRuntimeDir();
  const paths = custodianPaths(runtime);
  const socket = options.start
    ? await connectOrStart({
        connect: () => connectSocket(paths.socket),
        command: [process.execPath, "--no-deprecation", options.script, "custodian", "run"],
        logPath: paths.log,
        env: switchboardEnv(),
        what: "the custodian",
        ...(canUseScope() && { scopeUnit: CUSTODIAN_SCOPE }),
      })
    : await connectSocket(paths.socket);
  return askOver(socket, request);
}

/** Whether a custodian answers on its socket now (never starting one). */
export async function custodianRunning(): Promise<boolean> {
  const paths = custodianPaths(await ensureRuntimeDir());
  try {
    (await connectSocket(paths.socket)).destroy();
    return true;
  } catch {
    return false;
  }
}

let nextId = 1;

/** How long a stopped custodian may take to let go of its socket. */
const GONE_TIMEOUT_MS = 5_000;

export interface CustodianClientDeps {
  /** Asks the custodian; with `start`, starting one when none runs. */
  ask(request: CustodianRequest, start: boolean): Promise<CustodianReply>;
  /** Whether a custodian answers on the socket now. */
  running(): Promise<boolean>;
  /** The plugin version this runner runs from. */
  version: string;
  sleep(ms: number): Promise<void>;
  log(line: string): void;
}

/**
 * The runner's way to the custodian: one request at a time. Before its first, it asks the
 * custodian's version; a custodian of another plugin version is stopped (it answers the stop
 * once no request of any runner is in flight) and this runner's version is started in its
 * place. That happens once per runner: two runners of different versions don't take turns
 * restarting it.
 */
export class CustodianClient {
  readonly #deps: CustodianClientDeps;
  #queue: Promise<unknown> = Promise.resolve();
  #checked = false;

  constructor(deps: CustodianClientDeps) {
    this.#deps = deps;
  }

  /** Asks the custodian (starting it if need be), after the version check. */
  ask(request: CustodianRequest): Promise<CustodianReply> {
    const next = this.#queue.then(async () => {
      if (!this.#checked) {
        await this.#check();
      }
      return this.#deps.ask(request, true);
    });
    this.#queue = next.catch(() => undefined);
    return next;
  }

  async #check(): Promise<void> {
    const deps = this.#deps;
    let theirs: string;
    try {
      const reply = await deps.ask({ id: nextId++, type: "version" }, true);
      theirs = reply.ok && reply.type === "version" ? reply.version : "an older version";
    } catch (error) {
      // One that runs but closes on the question is too old to know it; else it can't start.
      if (!(await deps.running())) {
        throw error;
      }
      theirs = "an older version";
    }
    this.#checked = true;
    if (theirs === deps.version) {
      return;
    }
    deps.log(`the custodian runs ${theirs}, this runner ${deps.version}: restarting it`);
    try {
      const stopped = await deps.ask({ id: nextId++, type: "stop" }, false);
      if (!stopped.ok) {
        deps.log(`the custodian didn't stop: ${stopped.error}`);
        return;
      }
    } catch (error) {
      // Gone already: the next request starts this version.
      deps.log(`stopping the custodian: ${(error as Error).message}`);
    }
    for (let waited = 0; await deps.running(); waited += 50) {
      if (waited >= GONE_TIMEOUT_MS) {
        deps.log("the old custodian is still there; going on with it");
        return;
      }
      await deps.sleep(50);
    }
  }
}

/**
 * A plan's credentials for a harness's environment, as secrets, through its custody adapter:
 * the plan must be of the adapter's provider, and of a kind it takes. Rejects with the
 * custodian's reason, or why the harness can't run on the plan.
 */
export async function planCredentials(
  plan: string,
  ask: CustodianAsk,
  adapter: CustodyAdapter,
  harness: string,
): Promise<Record<string, Secret>> {
  const reply = await ask({ id: nextId++, type: "credentials", plan });
  if (!reply.ok) {
    throw new Error(reply.error);
  }
  if (reply.type !== "credentials" || reply.plan !== plan) {
    throw new Error(`the custodian answered with something else than plan ${plan}'s credentials`);
  }
  const env = reply.provider === adapter.provider ? adapter.tokenEnv[reply.kind] : undefined;
  if (env === undefined) {
    const kinds = Object.keys(adapter.tokenEnv).join(", ");
    throw new Error(
      `plan ${plan} is a ${reply.provider} ${reply.kind} plan; a session in ${harness} runs on ${adapter.provider} plans (${kinds})`,
    );
  }
  return { [env]: new Secret(reply.token) };
}

/** Claude's custody adapter: a `setup-token`, which claude takes over its stored login. */
export const CLAUDE_CUSTODY: CustodyAdapter = {
  provider: "claude",
  tokenEnv: { [SETUP_TOKEN]: OAUTH_TOKEN_ENV },
  overridingKeys: OVERRIDING_KEYS,
};

/** A Claude plan's credentials for claude's environment (see {@link planCredentials}). */
export function claudeCredentials(
  plan: string,
  ask: CustodianAsk,
): Promise<Record<string, Secret>> {
  return planCredentials(plan, ask, CLAUDE_CUSTODY, "claude");
}

export const CUSTODIAN_ACTIONS = ["status", "stop", "run"] as const;
export type CustodianAction = (typeof CUSTODIAN_ACTIONS)[number];

export interface CustodianDeps {
  ask(request: CustodianRequest): Promise<CustodianReply>;
  run(): Promise<number>;
  out(line: string): void;
  err(line: string): void;
}

/** `teleclaude custodian <action>`. */
export async function custodian(action: CustodianAction, deps: CustodianDeps): Promise<number> {
  if (action === "run") {
    return deps.run();
  }
  let reply: CustodianReply;
  try {
    reply = await deps.ask(
      action === "stop" ? { id: nextId++, type: "stop" } : { id: nextId++, type: "plans" },
    );
  } catch (error) {
    if (action === "stop") {
      deps.out("the custodian isn't running");
      return 0;
    }
    deps.out(`the custodian isn't running (${(error as Error).message})`);
    deps.out("a runner whose config has custody: starts it");
    return 1;
  }
  if (!reply.ok) {
    deps.err(`teleclaude: the custodian: ${reply.error}`);
    return 1;
  }
  if (reply.type === "stop") {
    deps.out("the custodian stopped");
    return 0;
  }
  if (reply.type !== "plans") {
    deps.err("teleclaude: the custodian answered with something else");
    return 1;
  }
  deps.out("the custodian is running");
  for (const line of reply.warnings) {
    deps.out(`warning: ${line}`);
  }
  if (reply.plans.length === 0) {
    deps.out("no plans");
  }
  for (const plan of reply.plans) {
    deps.out(planLine(plan));
  }
  return reply.plans.some((plan) => plan.problem !== undefined) ? 1 : 0;
}

/** One plan in `teleclaude custodian status`: never its secret. */
export function planLine(plan: PlanInfo): string {
  const created = plan.created === undefined ? "" : `, made ${plan.created}`;
  const state = plan.problem === undefined ? "ready" : plan.problem;
  return `  ${plan.name}: ${plan.provider} ${plan.kind}${created}: ${state}`;
}
