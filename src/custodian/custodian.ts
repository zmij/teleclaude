/**
 * The custodian (docs/design/credential-custody.md): one process per OS user, outside the
 * switchboard and the runners, that holds the user's plans and gives a plan's credentials to the
 * runner that launches a harness on it. It listens on a socket in the user's runtime folder
 * (mode 600, in a folder only the user can enter), so only that user reaches it.
 *
 * It reads `custody.yaml` and the plan's secret at each request: a hand edit counts at once,
 * and no secret stays in its memory between requests. A secret goes only into the reply to
 * `credentials`; never into a log line, an error or another reply.
 *
 * The files sit behind {@link CustodyFiles}, so the logic is tested with fakes.
 */
import { createServer, type Server, type Socket } from "node:net";
import path from "node:path";
import { Document, parseDocument } from "yaml";
import type { CustodyAdapter } from "../runner/harness/events.js";
import {
  type CustodianReply,
  type CustodianRequest,
  type Custody,
  CustodyError,
  type CustodyPaths,
  type CustodyPlan,
  custodyLine,
  type PlanInfo,
  type PlanLimits,
  type PlanProvider,
  type PlanReading,
  parseCustodianRequest,
  parseCustody,
  planDir,
  SERVED_KINDS,
  secretFile,
  servedKind,
  unknownRequestOf,
} from "../shared/custody.js";
import type { Capability } from "../shared/grants.js";
import { NdjsonDecoder } from "../shared/ndjson.js";
import { parseTraceContext, type Span, type Tracer } from "../shared/telemetry/traces.js";
import { LimitReads } from "./limit-reads.js";
import { type LoginHost, Logins } from "./login.js";

/** What the custodian needs to know of a path, without following a symbolic link. */
export interface PathFacts {
  kind: "file" | "dir" | "link" | "other";
  /** The permission bits. */
  mode: number;
  uid: number;
}

export interface CustodyFiles {
  /** A file's text; undefined when there is no such file. */
  read(file: string): Promise<string | undefined>;
  /** A path's facts; undefined when nothing is there. */
  facts(file: string): Promise<PathFacts | undefined>;
  /** Replaces a file's text through a private temporary file and a rename (mode 600). */
  write(file: string, text: string): Promise<void>;
  /** Removes a folder and everything in it; nothing when it isn't there. */
  remove(dir: string): Promise<void>;
  /** Makes a folder and its parents, mode 700 (one already there is left as it is). */
  mkdir(dir: string): Promise<void>;
}

export interface CustodianDeps {
  paths: CustodyPaths;
  files: CustodyFiles;
  /** The user it runs as: every custody file must be theirs. */
  uid: number;
  /** The plugin version it runs from, told to a runner that asks. */
  version: string;
  log(line: string): void;
  /** Where logins to new plans run (`/plans`); none: logins are refused. */
  login?: LoginHost;
  /** Today's date (`YYYY-MM-DD`), for a new plan's `created:`. */
  today?: () => string;
  /**
   * The harnesses' custody adapters, for reading plans' limits (`read-limits`): a plan's is read
   * by the one of its provider that reads limits; none reads them: no plan's are read.
   */
  limitReaders?: readonly Pick<CustodyAdapter, "provider" | "readLimits">[];
  /** Now, ms since the epoch: when a reading was made. */
  now?: () => number;
  /**
   * The custodian's tracer (docs/observability.md#traces): a `read-limits` in a server span, the
   * child of the runner's span of it when the request carries its trace context. None: no spans.
   */
  tracer?: Tracer;
}

/** A token is one word: no spaces or line breaks inside. */
const TOKEN = /^\S+$/;

/** Why a plan's kind isn't served: the kinds of its provider that are. */
function unservedText(plan: CustodyPlan): string {
  const kinds = SERVED_KINDS.filter((each) => each.provider === plan.provider).map(
    (each) => each.kind,
  );
  return `a ${plan.provider} plan of kind ${plan.kind} isn't served (only ${kinds.join(", ")})`;
}

export class Custodian {
  readonly #deps: CustodianDeps;
  readonly #logins: Logins | undefined;

  constructor(deps: CustodianDeps) {
    this.#deps = deps;
    const host = deps.login;
    this.#logins =
      host === undefined
        ? undefined
        : new Logins({
            paths: deps.paths,
            host,
            exists: async (file) => (await deps.files.facts(file)) !== undefined,
            isOwnFile: async (file) => {
              const facts = await deps.files.facts(file);
              return facts?.kind === "file" && facts.uid === deps.uid;
            },
            mkdir: (dir) => deps.files.mkdir(dir),
            write: (file, text) => deps.files.write(file, text),
            remove: (dir) => deps.files.remove(dir),
            planNames: async () => {
              if ((await deps.files.facts(deps.paths.file)) === undefined) {
                return new Set();
              }
              return new Set((await this.#custody()).plans.keys());
            },
            addPlan: (plan, provider, kind) => this.#addPlan(plan, provider, kind),
            ...(deps.tracer !== undefined && { tracer: deps.tracer }),
            log: deps.log,
          });
  }

  /** A connection waiting for a login closed: nobody waits for it, so it ends. */
  async abandon(login: string): Promise<void> {
    await this.#logins?.cancel(login, "nobody waits for the login any more");
  }

  /** The custodian stops: logins under way end. */
  async stopLogins(): Promise<void> {
    await this.#logins?.cancelAll("the custodian stopped");
  }

  /**
   * Answers one request. Never throws: a failure is an `ok: false` reply. Each in a server span
   * named by its type (docs/observability.md#traces), the child of the caller's span when the
   * request carries its trace context: the plan it names, how it ended (a refusal as an error of
   * kind `refused`, never its words).
   */
  async handle(request: CustodianRequest): Promise<CustodianReply> {
    const tracer = this.#deps.tracer;
    if (tracer === undefined || !tracer.enabled) {
      return this.#handle(request, undefined);
    }
    return tracer.withSpan(
      request.type,
      {
        kind: "server",
        parent: parseTraceContext(request.traceparent, request.tracestate) ?? null,
        attributes: {
          "teleclaude.custodian.request": request.type,
          "teleclaude.plan": "plan" in request ? request.plan : undefined,
          "teleclaude.provider": request.type === "login-start" ? request.provider : undefined,
        },
      },
      async (span) => {
        const reply = await this.#handle(request, span);
        if (!reply.ok) {
          span.setAttributes({ "teleclaude.outcome": "refused", "error.type": "refused" });
          span.fail("refused");
        } else if (request.type !== "read-limits") {
          span.setAttribute("teleclaude.outcome", "ok");
        }
        return reply;
      },
    );
  }

  async #handle(request: CustodianRequest, span: Span | undefined): Promise<CustodianReply> {
    try {
      switch (request.type) {
        case "credentials":
          return await this.#credentials(request.id, request.plan);
        case "plans":
          return await this.#plans(request.id);
        case "version":
          return { id: request.id, ok: true, type: "version", version: this.#deps.version };
        case "delete":
          return await this.#delete(request.id, request.plan);
        case "allow":
          return await this.#allow(request.id, request.plan, request.capability, request.on);
        case "login-start":
        case "login-code":
        case "login-wait":
        case "login-cancel":
          return await this.#login(request);
        case "reading":
          this.#keepReading(request.plan, request.reading);
          return { id: request.id, ok: true, type: "reading" };
        case "read-limits": {
          const limits = await this.#limitReads.read(request.plan, () =>
            this.#readLimits(request.plan),
          );
          span?.setAttribute("teleclaude.outcome", limits === undefined ? "none" : "read");
          if (limits !== undefined) {
            span?.setAttribute("teleclaude.limited", limits.limited);
          }
          return {
            id: request.id,
            ok: true,
            type: "limits",
            plan: request.plan,
            ...(limits !== undefined && { limits }),
          };
        }
        case "stop":
          return { id: request.id, ok: true, type: "stop" };
      }
    } catch (error) {
      // Errors here are about files and plans, never a secret's text.
      return { id: request.id, ok: false, error: (error as Error).message };
    }
  }

  async #credentials(id: number, name: string): Promise<CustodianReply> {
    const custody = await this.#custody();
    const plan = custody.plans.get(name);
    if (plan === undefined) {
      const known = [...custody.plans.keys()];
      return {
        id,
        ok: false,
        error: `there is no plan ${name} in ${this.#deps.paths.file}${known.length === 0 ? "" : ` (its plans: ${known.join(", ")})`}`,
      };
    }
    const served = servedKind(plan);
    if (served === undefined) {
      return { id, ok: false, error: `plan ${name}: ${unservedText(plan)}` };
    }
    const problem = await this.#problem(plan);
    if (problem !== undefined) {
      return { id, ok: false, error: `plan ${name}: ${problem}` };
    }
    if (served.gives === "folder") {
      // Where its sign-in is, never the sign-in: the CLI started there reads and refreshes it.
      this.#deps.log(`gave plan ${name}'s sign-in folder`);
      return {
        id,
        ok: true,
        type: "credentials",
        plan: name,
        provider: "codex",
        codexHome: planDir(this.#deps.paths, name),
      };
    }
    const file = secretFile(this.#deps.paths, name, served.file);
    const token = (await this.#deps.files.read(file))?.trim();
    if (token === undefined || token === "" || !TOKEN.test(token)) {
      return { id, ok: false, error: `plan ${name}: ${file} holds no token (one line, no spaces)` };
    }
    this.#deps.log(`gave plan ${name}'s credentials`);
    return {
      id,
      ok: true,
      type: "credentials",
      plan: name,
      provider: plan.provider,
      kind: plan.kind,
      token,
    };
  }

  /** A plan's readings of limits, from the runners' sessions: the newest of each. */
  readonly #readings = new Map<string, PlanReading>();

  #keepReading(plan: string, reading: PlanReading): void {
    const kept = this.#readings.get(plan);
    if (kept === undefined || reading.at >= kept.at) {
      this.#readings.set(plan, reading);
    }
  }

  /** The reads of plans' limits, debounced per plan. */
  readonly #limitReads = new LimitReads<PlanLimits | undefined>();

  /**
   * Reads a plan's limits now, by its provider's custody adapter, and keeps them as its newest
   * reading; none for a plan it can't read (no such plan, a kind not served or with a problem, a
   * provider whose adapter reads none) or a read that failed. Errors are about plans and files.
   */
  async #readLimits(name: string): Promise<PlanLimits | undefined> {
    const plan = (await this.#custody()).plans.get(name);
    if (plan === undefined) {
      throw new CustodyError(`there is no plan ${name} in ${this.#deps.paths.file}`);
    }
    const reader = this.#deps.limitReaders?.find(
      (each) => each.provider === plan.provider && each.readLimits !== undefined,
    );
    if (reader?.readLimits === undefined || servedKind(plan) === undefined) {
      return undefined;
    }
    if ((await this.#problem(plan)) !== undefined) {
      return undefined;
    }
    const reading = await reader.readLimits(
      { name, kind: plan.kind, folder: planDir(this.#deps.paths, name) },
      this.#deps.log,
      ...(this.#deps.tracer?.enabled === true ? [this.#deps.tracer] : []),
    );
    if (reading === undefined) {
      return undefined;
    }
    const limits: PlanLimits = {
      windows: reading.windows,
      limited: reading.limited,
      ...(reading.resetsAt !== undefined && { resetsAt: reading.resetsAt }),
      at: (this.#deps.now ?? Date.now)(),
    };
    this.#keepReading(name, {
      limited: limits.limited,
      ...(limits.resetsAt !== undefined && { resetsAt: limits.resetsAt }),
      at: limits.at,
    });
    return limits;
  }

  async #plans(id: number): Promise<CustodianReply> {
    // No custody.yaml: this user keeps no plans here, an answer and not a fault, so a runner
    // whose bot lists plans runs its sessions on the host's own credentials.
    if ((await this.#deps.files.facts(this.#deps.paths.file)) === undefined) {
      return { id, ok: true, type: "plans", plans: [], warnings: [] };
    }
    const custody = await this.#custody();
    const plans: PlanInfo[] = [];
    for (const plan of custody.plans.values()) {
      const problem =
        servedKind(plan) === undefined ? unservedText(plan) : await this.#problem(plan);
      const reading = this.#readings.get(plan.name);
      plans.push({
        name: plan.name,
        provider: plan.provider,
        kind: plan.kind,
        ...(plan.created !== undefined && { created: plan.created }),
        ...(problem !== undefined && { problem }),
        ...(plan.allow.length > 0 && { allow: plan.allow }),
        ...(reading !== undefined && { reading }),
      });
    }
    return { id, ok: true, type: "plans", plans, warnings: custody.warnings };
  }

  /**
   * Removes a plan: its entry in `custody.yaml` first (no runner gets it after that), then its
   * folder with the secret in it. The file is edited as a YAML document: comments stay.
   */
  async #delete(id: number, name: string): Promise<CustodianReply> {
    const { text, custody } = await this.#custodyText();
    if (!custody.plans.has(name)) {
      return { id, ok: false, error: `there is no plan ${name} in ${this.#deps.paths.file}` };
    }
    const doc = this.#document(text);
    doc.deleteIn(["plans", name]);
    await this.#write(doc);
    const dir = planDir(this.#deps.paths, name);
    try {
      await this.#deps.files.remove(dir);
    } catch (error) {
      return {
        id,
        ok: false,
        error: `plan ${name} is out of ${this.#deps.paths.file}, but removing ${dir} failed: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}`,
      };
    }
    this.#deps.log(`removed plan ${name}`);
    return { id, ok: true, type: "deleted", plan: name };
  }

  /** Turns one model tool on or off in a plan's `allow:`, keeping the file's comments. */
  async #allow(
    id: number,
    name: string,
    capability: Capability,
    on: boolean,
  ): Promise<CustodianReply> {
    const { text, custody } = await this.#custodyText();
    const plan = custody.plans.get(name);
    if (plan === undefined) {
      return { id, ok: false, error: `there is no plan ${name} in ${this.#deps.paths.file}` };
    }
    const allow = on
      ? plan.allow.includes(capability)
        ? plan.allow
        : [...plan.allow, capability]
      : plan.allow.filter((entry) => entry !== capability);
    if (allow.length !== plan.allow.length) {
      const doc = this.#document(text);
      if (allow.length === 0) {
        doc.deleteIn(["plans", name, "allow"]);
      } else {
        const node = doc.createNode(allow);
        node.flow = true;
        doc.setIn(["plans", name, "allow"], node);
      }
      await this.#write(doc);
      this.#deps.log(
        `plan ${name} allows ${allow.length === 0 ? "no model tool" : allow.join(", ")}`,
      );
    }
    return { id, ok: true, type: "allowed", plan: name, allow };
  }

  async #login(
    request: Extract<
      CustodianRequest,
      { type: "login-start" | "login-code" | "login-wait" | "login-cancel" }
    >,
  ): Promise<CustodianReply> {
    const logins = this.#logins;
    const { id, login } = request;
    if (logins === undefined) {
      return { id, ok: false, error: "this custodian runs no logins" };
    }
    switch (request.type) {
      case "login-start": {
        const prompt = await logins.start(login, request.provider, request.plan);
        return { id, ok: true, type: "login", login, ...prompt };
      }
      case "login-code":
        await logins.code(login, request.code);
        return { id, ok: true, type: "login-code", login };
      case "login-wait": {
        const made = await logins.wait(login);
        return { id, ok: true, type: "login-done", login, ...made };
      }
      case "login-cancel":
        await logins.cancel(login);
        return { id, ok: true, type: "login-cancelled", login };
    }
  }

  /** Adds a new plan's entry to `custody.yaml` (made when there is none), keeping comments. */
  async #addPlan(name: string, provider: PlanProvider, kind: string): Promise<void> {
    const { file } = this.#deps.paths;
    let doc: Document;
    if ((await this.#deps.files.facts(file)) === undefined) {
      await this.#deps.files.mkdir(path.dirname(file));
      doc = new Document({ plans: {} });
    } else {
      const { text, custody } = await this.#custodyText();
      if (custody.plans.has(name)) {
        throw new CustodyError(`there is a plan ${name} in ${file} already`);
      }
      doc = this.#document(text);
    }
    const plans = doc.get("plans");
    if (plans === null || plans === undefined) {
      doc.set("plans", doc.createNode({}));
    }
    const created = (this.#deps.today ?? (() => new Date().toISOString().slice(0, 10)))();
    const entry = doc.createNode({ provider, kind, created });
    doc.setIn(["plans", name], entry);
    await this.#write(doc);
    this.#deps.log(`added plan ${name} (${provider}, ${kind})`);
  }

  #document(text: string): Document.Parsed {
    const doc = parseDocument(text);
    if (doc.errors.length > 0) {
      throw new CustodyError(`${this.#deps.paths.file} has YAML errors; fix them first`);
    }
    return doc;
  }

  /** Writes `custody.yaml` back, checked first: what doesn't parse is never written. */
  async #write(doc: Document): Promise<void> {
    const { file } = this.#deps.paths;
    const next = doc.toString({ lineWidth: 0, flowCollectionPadding: false });
    parseCustody(next, file);
    await this.#deps.files.write(file, next);
  }

  /** Reads `custody.yaml`, after checking that only its user can change it. */
  async #custody(): Promise<Custody> {
    return (await this.#custodyText()).custody;
  }

  /** `custody.yaml`'s text and what it says, after checking that only its user can change it. */
  async #custodyText(): Promise<{ text: string; custody: Custody }> {
    const { file } = this.#deps.paths;
    const facts = await this.#deps.files.facts(file);
    if (facts === undefined) {
      throw new CustodyError(`there is no ${file}: custody has no plans here`);
    }
    const loose = this.#loose(facts, "file", 0o022);
    if (loose !== undefined) {
      throw new CustodyError(`${file} ${loose} (chmod 600 ${file})`);
    }
    const text = await this.#deps.files.read(file);
    if (text === undefined) {
      throw new CustodyError(`there is no ${file}: custody has no plans here`);
    }
    return { text, custody: parseCustody(text, file) };
  }

  /**
   * Why a plan's credentials can't be given (its folders and file checked: a Claude plan's
   * token, a Codex plan's sign-in), or undefined.
   */
  async #problem(plan: CustodyPlan): Promise<string | undefined> {
    const { paths, files } = this.#deps;
    const base = await files.facts(paths.dir);
    if (base === undefined) {
      return `there is no ${paths.dir}`;
    }
    const baseLoose = this.#loose(base, "dir", 0o022);
    if (baseLoose !== undefined) {
      return `${paths.dir} ${baseLoose} (chmod 700 ${paths.dir})`;
    }
    const dir = planDir(paths, plan.name);
    const dirFacts = await files.facts(dir);
    if (dirFacts === undefined) {
      return `there is no ${dir}`;
    }
    const dirLoose = this.#loose(dirFacts, "dir", 0o077);
    if (dirLoose !== undefined) {
      return `${dir} ${dirLoose} (chmod 700 ${dir})`;
    }
    const served = servedKind(plan);
    if (served === undefined) {
      return unservedText(plan);
    }
    const file = secretFile(paths, plan.name, served.file);
    const fileFacts = await files.facts(file);
    if (fileFacts === undefined) {
      return `there is no ${file}`;
    }
    const fileLoose = this.#loose(fileFacts, "file", 0o077);
    if (fileLoose !== undefined) {
      return `${file} ${fileLoose} (chmod 600 ${file})`;
    }
    return undefined;
  }

  /** What is wrong with a path's kind, owner or mode (`forbidden`: the bits others may not have). */
  #loose(facts: PathFacts, kind: "file" | "dir", forbidden: number): string | undefined {
    if (facts.kind !== kind) {
      return kind === "file" ? "is not a plain file" : "is not a folder";
    }
    if (facts.uid !== this.#deps.uid) {
      return "belongs to another user";
    }
    if ((facts.mode & forbidden) !== 0) {
      return forbidden === 0o077 ? "is open to other users" : "can be changed by other users";
    }
    return undefined;
  }
}

/**
 * Serves a custodian on a listening server: one reply per request line, in order. A `stop`
 * is answered, then `onStop` runs once no other request (of any connection) is in flight;
 * requests after it are refused. A request of a type it doesn't know (a newer client's) is
 * answered with an error; a connection that sends anything else that is not a request is closed.
 *
 * A login's start and wait last as long as the provider's flow: they don't hold a stop back
 * (it cancels the logins under way instead), and a login whose start or wait loses its
 * connection before the answer is cancelled, since nobody waits for it any more. A read of a
 * plan's limits lasts as long as the provider's read: it holds neither a stop nor the
 * connection's next request.
 */
export function serveCustodian(
  server: Server,
  custodian: Custodian,
  options: { log(line: string): void; onStop(): void },
): void {
  let inFlight = 0;
  let stopping = false;
  let idle: (() => void) | undefined;
  const settled = (): Promise<void> =>
    inFlight === 0
      ? Promise.resolve()
      : new Promise((resolve) => {
          idle = resolve;
        });
  server.on("connection", (socket: Socket) => {
    const decoder = new NdjsonDecoder(64 * 1024);
    let queue: Promise<void> = Promise.resolve();
    socket.setEncoding("utf8");
    socket.on("error", () => socket.destroy());
    socket.on("data", (chunk: string) => {
      let values: unknown[];
      try {
        values = decoder.push(chunk);
      } catch {
        options.log("a client sent what is not a request; closing its connection");
        socket.destroy();
        return;
      }
      for (const value of values) {
        const request = parseCustodianRequest(value);
        const unknown = request === undefined ? unknownRequestOf(value) : undefined;
        if (unknown !== undefined) {
          // A newer client's request: it learns this custodian doesn't serve it.
          queue = queue.then(() => {
            if (!socket.destroyed) {
              socket.write(
                custodyLine({
                  id: unknown.id,
                  ok: false,
                  error: `this custodian doesn't know the request ${unknown.type}`,
                }),
              );
            }
          });
          continue;
        }
        if (request === undefined) {
          options.log("a client sent what is not a request; closing its connection");
          socket.destroy();
          return;
        }
        queue = queue.then(async () => {
          if (stopping) {
            if (!socket.destroyed) {
              socket.write(
                custodyLine({ id: request.id, ok: false, error: "the custodian is stopping" }),
              );
            }
            return;
          }
          if (request.type === "stop") {
            stopping = true;
            options.log("asked to stop; stopping once no request is in flight");
            await custodian.stopLogins();
            await settled();
            if (!socket.destroyed) {
              socket.write(custodyLine({ id: request.id, ok: true, type: "stop" }));
            }
            socket.end(() => options.onStop());
            return;
          }
          if (request.type === "login-start" || request.type === "login-wait") {
            const login = request.login;
            let answered = false;
            const gone = (): void => {
              if (!answered) {
                void custodian.abandon(login);
              }
            };
            socket.once("close", gone);
            // Not awaited: the connection's next request (none, as clients ask) isn't held.
            void custodian.handle(request).then((reply) => {
              answered = true;
              socket.off("close", gone);
              if (!socket.destroyed) {
                socket.write(custodyLine(reply));
              }
            });
            return;
          }
          if (request.type === "read-limits") {
            // As long as the provider's read takes: neither the connection's next request nor a
            // stop waits for it.
            void custodian.handle(request).then((reply) => {
              if (!socket.destroyed) {
                socket.write(custodyLine(reply));
              }
            });
            return;
          }
          inFlight += 1;
          try {
            const reply = await custodian.handle(request);
            if (!socket.destroyed) {
              socket.write(custodyLine(reply));
            }
          } finally {
            inFlight -= 1;
            if (inFlight === 0) {
              idle?.();
              idle = undefined;
            }
          }
        });
      }
    });
  });
}

/** A fresh server, not listening yet. */
export function custodianServer(): Server {
  return createServer();
}
