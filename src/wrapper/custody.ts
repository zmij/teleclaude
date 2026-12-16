/**
 * The wrapper's side of credential custody (docs/design/credential-custody.md): which plans a
 * session may use, asking the custodian for a plan's credentials at each harness launch, and
 * `teleclaude custodian`. The custodian is started on demand, as the sidecar is, so custody
 * needs no setup beyond its files; a wrapper config without `custody:` never reaches it.
 *
 * A plan's token is a {@link Secret} from the custodian's reply until the wrapper hands it to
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
  parseCustodianReply,
} from "../shared/custody.js";
import { connectOrStart } from "../shared/launcher.js";
import { NdjsonDecoder } from "../shared/ndjson.js";
import { ensureRuntimeDir } from "../shared/paths.js";
import { canUseScope } from "../shared/scope.js";
import { sidecarEnv } from "../shared/sidecar-env.js";

/** The custodian's systemd scope: a wrapper's service restarting doesn't take it along. */
export const CUSTODIAN_SCOPE = "teleclaude-custodian.scope";

/** How long one request to the custodian may take. */
const REQUEST_TIMEOUT_MS = 10_000;

/** The environment variable claude takes a `setup-token` from. */
export const OAUTH_TOKEN_ENV = "CLAUDE_CODE_OAUTH_TOKEN";

/**
 * The plans a wrapper's sessions may use (the wrapper config's `custody:`): undefined when the
 * config has no custody at all, so its sessions start as they always did.
 */
export interface CustodyChoice {
  /** `custody.plans`: the wrapper's sessions', in order. */
  plans: string[];
  /** `custody.sessions`: a session's own list, by its name; an empty one runs without custody. */
  sessions: Map<string, string[]>;
}

/**
 * A session's plans: its own in the config, else the ones it inherits (from the session it was
 * spawned from, or a spawn's record), else the wrapper's. Undefined without custody.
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

/** The plan a session runs on now: the first of its list (switching among them comes later). */
export function currentPlan(plans: readonly string[] | undefined): string | undefined {
  return plans?.[0];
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
 * is the wrapper's own bundle, which runs it as `teleclaude custodian run`.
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
        env: sidecarEnv(),
        what: "the custodian",
        ...(canUseScope() && { scopeUnit: CUSTODIAN_SCOPE }),
      })
    : await connectSocket(paths.socket);
  return askOver(socket, request);
}

let nextId = 1;

/**
 * A Claude plan's credentials for claude's environment, as secrets: the custodian's reply
 * names no other plan or provider. Rejects with the custodian's reason.
 */
export async function claudeCredentials(
  plan: string,
  ask: CustodianAsk,
): Promise<Record<string, Secret>> {
  const reply = await ask({ id: nextId++, type: "credentials", plan });
  if (!reply.ok) {
    throw new Error(reply.error);
  }
  if (reply.type !== "credentials" || reply.plan !== plan) {
    throw new Error(`the custodian answered with something else than plan ${plan}'s credentials`);
  }
  return { [OAUTH_TOKEN_ENV]: new Secret(reply.token) };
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
    deps.out("a wrapper whose config has custody: starts it");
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
