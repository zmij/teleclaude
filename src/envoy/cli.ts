/**
 * `teleclaude envoy <action>` (docs/envoy.md): the envoy's commands on the host, run from its own
 * bundle (the runner's `teleclaude envoy` hands them over). `status` and `stop` never start an
 * envoy; `login`, `logout` and `ensure` start one when none runs, and restart one of another
 * plugin version first. A login's code and 2FA password are read from the terminal without echo
 * and go to the envoy over its socket, never anywhere else.
 */
import { randomBytes } from "node:crypto";
import { connect, type Socket } from "node:net";
import { fileURLToPath } from "node:url";
import {
  type EnvoyReply,
  type EnvoyRequest,
  envoyLine,
  envoyRuntimePaths,
  type LoginAsk,
  type LoginMethod,
  type LoginStep,
  parseEnvoyReply,
} from "../shared/envoy.js";
import { connectOrStart } from "../shared/launcher.js";
import { NdjsonDecoder } from "../shared/ndjson.js";
import { ensureRuntimeDir } from "../shared/paths.js";
import { canUseScope } from "../shared/scope.js";
import { switchboardEnv } from "../shared/switchboard-env.js";
import { type Tracer, traceContextOf } from "../shared/telemetry/traces.js";

/** The envoy's systemd scope: a runner's service restarting doesn't take it along. */
export const ENVOY_SCOPE = "teleclaude-envoy.scope";

/** Sends one request over a connected socket and reads its reply; then the socket closes. */
export function askOver(socket: Socket, request: EnvoyRequest): Promise<EnvoyReply> {
  return new Promise((resolve, reject) => {
    const decoder = new NdjsonDecoder(64 * 1024);
    let settled = false;
    const done = (error: Error | undefined, reply?: EnvoyReply): void => {
      if (settled) {
        return;
      }
      settled = true;
      socket.removeAllListeners("data");
      socket.end();
      if (error !== undefined) {
        reject(error);
      } else {
        resolve(reply as EnvoyReply);
      }
    };
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      let values: unknown[];
      try {
        values = decoder.push(chunk);
      } catch {
        done(new Error("the envoy's answer is not valid"));
        return;
      }
      for (const value of values) {
        const reply = parseEnvoyReply(value);
        done(
          reply === undefined || reply.id !== request.id
            ? new Error("the envoy's answer is not valid")
            : undefined,
          reply,
        );
        return;
      }
    });
    socket.once("error", (error) => done(new Error(`the envoy: ${error.message}`)));
    socket.once("close", () => done(new Error("the envoy closed the connection")));
    socket.write(envoyLine(request));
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

/** Sends a request to the envoy; `start`: starting one when none runs. */
export type EnvoySend = (request: EnvoyRequest, start: boolean) => Promise<EnvoyReply>;

/**
 * Asks the envoy over its socket, starting it (`script run`: the envoy's bundle) when none runs
 * and `start`.
 */
export function envoyAsker(script: string): EnvoySend {
  return async (request, start) => {
    const paths = envoyRuntimePaths(await ensureRuntimeDir());
    const socket = start
      ? await connectOrStart({
          connect: () => connectSocket(paths.socket),
          command: [process.execPath, "--no-deprecation", script, "run"],
          logPath: paths.log,
          env: switchboardEnv(),
          what: "the envoy",
          ...(canUseScope() && { scopeUnit: ENVOY_SCOPE }),
        })
      : await connectSocket(paths.socket);
    return askOver(socket, request);
  };
}

/** Asks the envoy over its socket, starting it (this bundle's `run`) when none runs and `start`. */
export const askEnvoy: EnvoySend = (request, start) =>
  envoyAsker(fileURLToPath(import.meta.url))(request, start);

/** Whether an envoy answers on its socket now (never starting one). */
export async function envoyRunning(): Promise<boolean> {
  const paths = envoyRuntimePaths(await ensureRuntimeDir());
  try {
    (await connectSocket(paths.socket)).destroy();
    return true;
  } catch {
    return false;
  }
}

/**
 * Each request in a client span named by its type (docs/observability.md#traces), passing its
 * trace context on so the envoy's server span of it is its child; a refusal fails it (`refused`,
 * never the envoy's words), no answer with `no-answer`.
 */
export function tracedEnvoySend(tracer: () => Tracer, send: EnvoySend): EnvoySend {
  return async (request, start) => {
    const traces = tracer();
    if (!traces.enabled || request.traceparent !== undefined) {
      return send(request, start);
    }
    const span = traces.start(request.type, {
      kind: "client",
      attributes: {
        "teleclaude.envoy.request": request.type,
        "teleclaude.envoy.account": "account" in request ? request.account : undefined,
      },
    });
    try {
      const reply = await traces.run(span, () =>
        send({ ...request, ...traceContextOf(span) }, start),
      );
      if (reply.ok) {
        span.setAttribute("teleclaude.outcome", "ok");
      } else {
        span.setAttributes({ "teleclaude.outcome": "refused", "error.type": "refused" });
        span.fail("refused");
      }
      return reply;
    } catch (error) {
      span.setAttributes({ "teleclaude.outcome": "no-answer", "error.type": "no-answer" });
      span.fail("no-answer");
      throw error;
    } finally {
      span.end();
    }
  };
}

let nextId = 1;

export interface CliDeps {
  send: EnvoySend;
  running(): Promise<boolean>;
  /** The plugin version this command runs from. */
  version: string;
  out(line: string): void;
  err(line: string): void;
  /** Reads an answer from the terminal without echo. */
  readSecret(prompt: string): Promise<string>;
  /** Shows a `tg://login` link as a QR code. */
  showQr(url: string): Promise<void>;
  sleep(ms: number): Promise<void>;
  /** Called with a function that cancels the login under way (on Ctrl-C). */
  onInterrupt?(cancel: () => Promise<void>): void;
}

/** How long a stopped envoy may take to let go of its socket. */
const GONE_TIMEOUT_MS = 5_000;

/**
 * Makes sure an envoy of this plugin version runs: one of another version is stopped (it ends its
 * logins and links) and this one started in its place. Rejects when none can be started.
 */
export async function ensureEnvoy(
  deps: Pick<CliDeps, "send" | "running" | "version" | "err" | "sleep">,
): Promise<void> {
  let theirs: string;
  try {
    const reply = await deps.send({ id: nextId++, type: "version" }, true);
    theirs = reply.ok && reply.type === "version" ? reply.version : "an older version";
  } catch (error) {
    if (!(await deps.running())) {
      throw error;
    }
    theirs = "an older version";
  }
  if (theirs === deps.version) {
    return;
  }
  deps.err(`the envoy runs ${theirs}, this command ${deps.version}: restarting it`);
  try {
    await deps.send({ id: nextId++, type: "stop" }, false);
  } catch {
    // Gone already.
  }
  for (let waited = 0; await deps.running(); waited += 50) {
    if (waited >= GONE_TIMEOUT_MS) {
      deps.err("the old envoy is still there; going on with it");
      return;
    }
    await deps.sleep(50);
  }
  await deps.send({ id: nextId++, type: "version" }, true);
}

function stateText(state: string, until?: number): string {
  return until === undefined
    ? state
    : `${state} until ${new Date(until).toISOString().slice(0, 19).replace("T", " ")} UTC`;
}

/** `teleclaude envoy status`. */
export async function status(deps: CliDeps): Promise<number> {
  let reply: EnvoyReply;
  try {
    reply = await deps.send({ id: nextId++, type: "status" }, false);
  } catch (error) {
    deps.out(`the envoy isn't running (${(error as Error).message})`);
    deps.out("teleclaude envoy login starts it, and so does a runner whose bots use an account");
    return 1;
  }
  if (!reply.ok) {
    deps.err(`teleclaude: the envoy: ${reply.error}`);
    return 1;
  }
  if (reply.type !== "status") {
    deps.err("teleclaude: the envoy answered with something else than its status");
    return 1;
  }
  deps.out(`the envoy ${reply.version} runs`);
  if (reply.library !== undefined) {
    deps.out(`its library: ${reply.library}`);
  }
  for (const warning of reply.warnings) {
    deps.out(`warning: ${warning}`);
  }
  if (reply.accounts.length === 0) {
    deps.out("no accounts (envoy.yaml names none)");
  }
  for (const account of reply.accounts) {
    deps.out(
      `account ${account.name} (api_id ${account.apiId}): ${stateText(account.state, account.until)}${
        account.userId === undefined ? "" : `, Telegram user ${account.userId}`
      }${account.problem === undefined ? "" : ` (${account.problem})`}`,
    );
    for (const bot of account.bots) {
      const link = account.links.find((each) => each.bot === bot);
      deps.out(
        `  bot ${bot}: ${link === undefined ? "not linked (the account isn't logged in)" : link.state}${
          link?.reason === undefined ? "" : ` (${link.reason})`
        }`,
      );
    }
  }
  return 0;
}

/** `teleclaude envoy stop`. */
export async function stop(deps: CliDeps): Promise<number> {
  try {
    const reply = await deps.send({ id: nextId++, type: "stop" }, false);
    if (!reply.ok) {
      deps.err(`teleclaude: the envoy: ${reply.error}`);
      return 1;
    }
  } catch {
    deps.out("the envoy isn't running");
    return 0;
  }
  deps.out("the envoy stopped; the next login, or a runner whose bots use an account, starts it");
  return 0;
}

/** What the terminal asks for each of a login's questions. */
export function askPrompt(ask: LoginAsk, hint?: string, retry?: boolean): string {
  const again = retry === true ? "That was not right. " : "";
  switch (ask) {
    case "api-hash":
      return `${again}The api_hash of your app (my.telegram.org, API development tools): `;
    case "phone":
      return `${again}The account's phone number, in international format (+...): `;
    case "code":
      return `${again}The login code Telegram sent${hint === undefined ? "" : ` (by ${hint})`}: `;
    case "password":
      return `${again}The account's 2FA password${hint === undefined ? "" : ` (hint: ${hint})`}: `;
  }
}

/** `teleclaude envoy login <account> [--phone]`. */
export async function login(account: string, method: LoginMethod, deps: CliDeps): Promise<number> {
  try {
    await ensureEnvoy(deps);
  } catch (error) {
    deps.err(`teleclaude: the envoy can't be started: ${(error as Error).message}`);
    return 1;
  }
  const id = randomBytes(9).toString("base64url");
  let cancelled = false;
  deps.onInterrupt?.(async () => {
    cancelled = true;
    await deps
      .send({ id: nextId++, type: "login-cancel", login: id }, false)
      .catch(() => undefined);
  });
  let reply = await deps.send(
    { id: nextId++, type: "login-start", login: id, account, method },
    false,
  );
  for (;;) {
    if (!reply.ok) {
      deps.err(`teleclaude: the envoy: ${reply.error}`);
      return 1;
    }
    if (reply.type !== "login-step") {
      deps.err("teleclaude: the envoy answered with something else than the login's next step");
      return 1;
    }
    const step: LoginStep = reply.step;
    switch (step.kind) {
      case "qr":
        await deps.showQr(step.url);
        deps.out(
          "Scan it with Telegram on a device logged in to the account (Settings, Devices, Link Desktop Device); a new one follows when it expires.",
        );
        break;
      case "ask": {
        const answer = await deps.readSecret(askPrompt(step.ask, step.hint, step.retry));
        if (cancelled) {
          return 130;
        }
        const answered = await deps.send(
          { id: nextId++, type: "login-answer", login: id, answer },
          false,
        );
        if (!answered.ok) {
          deps.err(`teleclaude: the envoy: ${answered.error}`);
          return 1;
        }
        break;
      }
      case "done":
        deps.out(
          `Logged in to account ${account} as Telegram user ${step.userId}. Telegram announces the new session in your other apps; it is yours to confirm there.`,
        );
        if (step.merged === true && step.account !== undefined) {
          deps.out(
            `Account ${step.account} holds this Telegram user already: ${account} is merged into it (one account per Telegram user), and the new session is logged out.`,
          );
        } else if (step.account !== undefined && step.account !== account) {
          deps.out(`The account is named ${step.account} now, after the Telegram username.`);
        } else if (step.kept === "taken") {
          deps.out(
            `The account keeps the name ${account}: the Telegram username's is taken by another account.`,
          );
        }
        return 0;
      case "failed":
        deps.err(`teleclaude: the login ended: ${step.error}`);
        return cancelled ? 130 : 1;
    }
    reply = await deps.send({ id: nextId++, type: "login-next", login: id }, false);
  }
}

/** `teleclaude envoy logout <account>`. */
export async function logout(account: string, deps: CliDeps): Promise<number> {
  try {
    await ensureEnvoy(deps);
  } catch (error) {
    deps.err(`teleclaude: the envoy can't be started: ${(error as Error).message}`);
    return 1;
  }
  const reply = await deps.send({ id: nextId++, type: "logout", account }, false);
  if (!reply.ok) {
    deps.err(`teleclaude: the envoy: ${reply.error}`);
    return 1;
  }
  deps.out(`account ${account} is logged out; its session and cache are deleted`);
  return 0;
}
