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
import {
  type CustodianReply,
  type CustodianRequest,
  type Custody,
  CustodyError,
  type CustodyPaths,
  type CustodyPlan,
  custodyLine,
  type PlanInfo,
  type PlanReading,
  parseCustodianRequest,
  parseCustody,
  planDir,
  SERVED_KINDS,
  secretFile,
  servedKind,
} from "../shared/custody.js";
import { NdjsonDecoder } from "../shared/ndjson.js";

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
}

export interface CustodianDeps {
  paths: CustodyPaths;
  files: CustodyFiles;
  /** The user it runs as: every custody file must be theirs. */
  uid: number;
  /** The plugin version it runs from, told to a runner that asks. */
  version: string;
  log(line: string): void;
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

  constructor(deps: CustodianDeps) {
    this.#deps = deps;
  }

  /** Answers one request. Never throws: a failure is an `ok: false` reply. */
  async handle(request: CustodianRequest): Promise<CustodianReply> {
    try {
      switch (request.type) {
        case "credentials":
          return await this.#credentials(request.id, request.plan);
        case "plans":
          return await this.#plans(request.id);
        case "version":
          return { id: request.id, ok: true, type: "version", version: this.#deps.version };
        case "reading":
          this.#keepReading(request.plan, request.reading);
          return { id: request.id, ok: true, type: "reading" };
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

  async #plans(id: number): Promise<CustodianReply> {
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
        ...(reading !== undefined && { reading }),
      });
    }
    return { id, ok: true, type: "plans", plans, warnings: custody.warnings };
  }

  /** Reads `custody.yaml`, after checking that only its user can change it. */
  async #custody(): Promise<Custody> {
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
    return parseCustody(text, file);
  }

  /** Why a served plan's token can't be given (its folders and file checked), or undefined. */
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
 * requests after it are refused. A connection that sends what is not a request is closed.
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
            await settled();
            if (!socket.destroyed) {
              socket.write(custodyLine({ id: request.id, ok: true, type: "stop" }));
            }
            socket.end(() => options.onStop());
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
