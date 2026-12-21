/**
 * Logins to new plans from the `/plans` dialogue (docs/design/credential-custody.md#adding-plans):
 * the custodian runs the provider's own login and makes the plan when it completes.
 *
 * - **Codex:** `codex login --device-auth` with `CODEX_HOME` set to the new plan's folder; the
 *   owner gets its URL and one-time code, signs in there, and the CLI writes `auth.json` into the
 *   folder: the plan is a `codex-home` one.
 * - **Claude:** `claude setup-token` under a pseudo-terminal, in a throwaway config folder; the
 *   owner gets its URL, signs in, and sends the code Anthropic's page shows; the code is typed
 *   into the prompt, then Enter on its own (typed together they arrive as a paste and nothing is
 *   submitted) once the prompt shows the code back, as it draws it (masked: a `*` per character
 *   before `#`, the rest plain), with no timed pause. A code Claude refuses ("OAuth error …
 *   Press Enter to retry") ends the login as failed: the owner starts a new one. The token is
 *   parsed from the output and stored in the plan's folder; the throwaway folder goes.
 *
 * Only the URL and a Codex device code leave the custodian; the process's output is never logged
 * or passed on, and is dropped once the login ends. No deadline is set here: a login waits as long
 * as the provider's flow does (a device code's expiry is the provider's), or until it is
 * cancelled, which kills the process and removes the half-made plan's folder.
 */
import {
  CODEX_HOME_KIND,
  type CustodyPaths,
  codexAuthFile,
  type PlanProvider,
  planDir,
  SETUP_TOKEN,
  setupTokenFile,
} from "../shared/custody.js";
import type { Tracer } from "../shared/telemetry/traces.js";

/** A login's process, as the custodian drives it. */
export interface LoginChild {
  /** Its output as it comes (both streams; a pseudo-terminal's for Claude). */
  onOutput(listener: (text: string) => void): void;
  /** Types into it (Claude's prompt). */
  write(text: string): void;
  kill(): void;
  /** Its exit code once it ended (null: ended by a signal, or failed to start). */
  readonly exited: Promise<number | null>;
}

/** What a login's process is started with. */
export interface LoginLaunch {
  provider: PlanProvider;
  /** Codex: its `CODEX_HOME`, the plan's folder; Claude: its `CLAUDE_CONFIG_DIR`, a throwaway one. */
  dir: string;
}

/** How a login's process ends up on this host (a fake in the tests). */
export interface LoginHost {
  spawn(launch: LoginLaunch): LoginChild;
  /** A new private throwaway folder (mode 700). */
  throwaway(): Promise<string>;
}

export interface LoginDeps {
  paths: CustodyPaths;
  host: LoginHost;
  /** Whether something is at a path already (never following a link). */
  exists(file: string): Promise<boolean>;
  /** Whether a path is a plain file of the user's (not a link). */
  isOwnFile(file: string): Promise<boolean>;
  /** Makes a folder (and its parents), mode 700. */
  mkdir(dir: string): Promise<void>;
  /** Writes a file through a private temporary file (mode 600). */
  write(file: string, text: string): Promise<void>;
  /** Removes a folder and what is in it; nothing when it isn't there. */
  remove(dir: string): Promise<void>;
  /** The plan names in `custody.yaml` (none when there is no file). */
  planNames(): Promise<Set<string>>;
  /** Adds the plan's entry to `custody.yaml`, keeping the file's comments. */
  addPlan(plan: string, provider: PlanProvider, kind: string): Promise<void>;
  /**
   * The custodian's tracer (docs/observability.md#traces): each login's process in a client span
   * (`login <provider>`), from its start to the login's end, the child of the `login-start`
   * request's span.
   */
  tracer?: Tracer;
  log(line: string): void;
}

type Outcome = { ok: true; plan: string; provider: PlanProvider } | { ok: false; error: string };

interface Login {
  id: string;
  provider: PlanProvider;
  plan: string;
  /** The plan's folder (Codex: from the start; Claude: made when the token came). */
  dir: string;
  /** Claude's throwaway config folder. */
  throwaway?: string;
  child: LoginChild;
  /** The output so far (escape sequences taken out); dropped when it ends. */
  output: string;
  url?: string;
  code?: string;
  /** Claude's code was typed in and Enter after it. */
  coded: boolean;
  /**
   * Claude's code typed in, Enter waiting for the prompt to show it back: the masked form it
   * draws, looked for in the output from this offset.
   */
  echo?: { shown: string; from: number };
  /** Where the output stood when Enter went after the code: a refusal is looked for after it. */
  enteredAt?: number;
  ended: boolean;
  cancelled: boolean;
  outcome: Promise<Outcome>;
  settle(outcome: Outcome): void;
  /** Answers the start once the URL (and a Codex code) came, or why not. */
  started(result: { url: string; code?: string } | { error: string }): void;
}

/** A Claude `setup-token` in the output, followed by the end of its line. */
const CLAUDE_TOKEN = /(sk-ant-oat01-[A-Za-z0-9_-]+)\s/;
/** The first web address in the output. */
const URL = /https:\/\/[^\s"'<>]+/;
/** A device code: groups of capitals and digits joined by hyphens, alone on its line. */
const DEVICE_CODE = /^[ \t]*([A-Z0-9]{4,}(?:-[A-Z0-9]{4,})+)[ \t]*$/m;

/**
 * Claude's refusal of a code, in the output with its whitespace taken out (a wrapped line loses
 * its spaces): "✘ OAuth error: That code wasn't accepted. …", then "Press Enter to retry".
 */
const CODE_REFUSED = /OAutherror|PressEntertoretry/;

/**
 * A code as Claude's prompt draws it back: a `*` per character before its `#`, the rest as typed;
 * a code without `#` all masked.
 */
export function maskedCode(code: string): string {
  const at = code.indexOf("#");
  return at < 0 ? "*".repeat(code.length) : `${"*".repeat(at)}${code.slice(at)}`;
}

/** Terminal output without its escape sequences and carriage returns. */
export function plainOutput(text: string): string {
  return (
    text
      // biome-ignore lint/suspicious/noControlCharactersInRegex: terminal escape sequences
      .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "")
      // biome-ignore lint/suspicious/noControlCharactersInRegex: operating system commands
      .replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g, "")
      // biome-ignore lint/suspicious/noControlCharactersInRegex: other escapes
      .replace(/\u001b[@-_]/g, "")
      .replaceAll("\r", "")
  );
}

/** Where the owner signs in, and a Codex device code, once the output has them. */
export function loginPrompt(
  provider: PlanProvider,
  output: string,
): { url: string; code?: string } | undefined {
  const url = URL.exec(output);
  if (url === null) {
    return undefined;
  }
  if (provider === "claude") {
    // The address ends where its line does: wait for the line break after it.
    return output.length > url.index + url[0].length ? { url: url[0] } : undefined;
  }
  const code = DEVICE_CODE.exec(output.slice(url.index + url[0].length));
  return code?.[1] === undefined ? undefined : { url: url[0], code: code[1] };
}

export class Logins {
  readonly #deps: LoginDeps;
  readonly #logins = new Map<string, Login>();

  constructor(deps: LoginDeps) {
    this.#deps = deps;
  }

  /** Starts a login; resolves with the URL (and a Codex code) once the provider gave them. */
  async start(
    id: string,
    provider: PlanProvider,
    plan: string,
  ): Promise<{ url: string; code?: string }> {
    const deps = this.#deps;
    if (this.#logins.has(id)) {
      throw new Error(`login ${id} is under way already`);
    }
    for (const login of this.#logins.values()) {
      if (login.plan === plan && !login.ended) {
        throw new Error(`a login to plan ${plan} is under way already`);
      }
    }
    if ((await deps.planNames()).has(plan)) {
      throw new Error(`there is a plan ${plan} already: choose another name`);
    }
    const dir = planDir(deps.paths, plan);
    if (await deps.exists(dir)) {
      throw new Error(`${dir} is there already: remove it, or choose another name`);
    }
    await deps.mkdir(deps.paths.dir);
    let throwaway: string | undefined;
    if (provider === "codex") {
      await deps.mkdir(dir);
    } else {
      throwaway = await deps.host.throwaway();
    }
    let child: LoginChild;
    try {
      child = deps.host.spawn({ provider, dir: throwaway ?? dir });
    } catch (error) {
      await this.#clean(provider === "codex" ? dir : undefined, throwaway);
      throw error;
    }
    let settle: (outcome: Outcome) => void = () => {};
    const outcome = new Promise<Outcome>((resolve) => {
      settle = resolve;
    });
    let started: Login["started"] = () => {};
    const prompt = new Promise<{ url: string; code?: string } | { error: string }>((resolve) => {
      started = resolve;
    });
    const login: Login = {
      id,
      provider,
      plan,
      dir,
      ...(throwaway !== undefined && { throwaway }),
      child,
      output: "",
      coded: false,
      ended: false,
      cancelled: false,
      outcome,
      settle,
      started,
    };
    this.#logins.set(id, login);
    deps.log(`login ${id}: ${provider} plan ${plan} started`);
    this.#trace(login, child);
    child.onOutput((text) => this.#output(login, text));
    void child.exited.then((code) => this.#exited(login, code));
    const got = await prompt;
    if ("error" in got) {
      throw new Error(got.error);
    }
    return got;
  }

  /**
   * A login's process in a client span, ended with the login: how it ended (`done`, `failed`, or
   * `cancelled`) and the process's exit code; never the provider's output or the plan's secret.
   */
  #trace(login: Login, child: LoginChild): void {
    const tracer = this.#deps.tracer;
    if (tracer === undefined || !tracer.enabled) {
      return;
    }
    const span = tracer.start(`login ${login.provider}`, {
      kind: "client",
      attributes: { "teleclaude.provider": login.provider, "teleclaude.plan": login.plan },
    });
    void child.exited.then((code) => {
      if (typeof code === "number") {
        span.setAttribute("process.exit.code", code);
      }
    });
    void login.outcome.then((outcome) => {
      const how = outcome.ok ? "done" : login.cancelled ? "cancelled" : "failed";
      span.setAttribute("teleclaude.outcome", how);
      if (how === "failed") {
        span.setAttribute("error.type", "failed");
        span.fail("failed");
      }
      span.end();
    });
  }

  /**
   * Types the owner's code into a Claude login's prompt; Enter follows once the prompt shows the
   * code back (#output), so the two don't arrive as one paste.
   */
  async code(id: string, code: string): Promise<void> {
    const login = this.#logins.get(id);
    if (login === undefined || login.ended) {
      throw new Error("that login is over");
    }
    if (login.provider !== "claude" || login.url === undefined) {
      throw new Error("that login takes no code");
    }
    login.echo = { shown: maskedCode(code), from: login.output.length };
    login.child.write(code);
  }

  /** How a login ends: its plan, or why not. */
  async wait(id: string): Promise<{ plan: string; provider: PlanProvider }> {
    const login = this.#logins.get(id);
    if (login === undefined) {
      throw new Error("there is no such login (it was cancelled, or the custodian restarted)");
    }
    const outcome = await login.outcome;
    this.#logins.delete(id);
    if (!outcome.ok) {
      throw new Error(outcome.error);
    }
    return { plan: outcome.plan, provider: outcome.provider };
  }

  /** Cancels a login under way: its process killed, its half-made folder removed. */
  async cancel(id: string, why = "the login was cancelled"): Promise<void> {
    const login = this.#logins.get(id);
    if (login === undefined || login.ended) {
      return;
    }
    login.cancelled = true;
    login.ended = true;
    login.output = "";
    login.child.kill();
    await login.child.exited;
    await this.#clean(login.dir, login.throwaway);
    this.#deps.log(`login ${id}: cancelled`);
    login.started({ error: why });
    login.settle({ ok: false, error: why });
    this.#logins.delete(id);
  }

  /** Cancels every login under way (the custodian stops). */
  async cancelAll(why: string): Promise<void> {
    await Promise.all([...this.#logins.keys()].map((id) => this.cancel(id, why)));
  }

  #output(login: Login, text: string): void {
    if (login.ended) {
      return;
    }
    login.output += plainOutput(text);
    if (login.url === undefined) {
      const prompt = loginPrompt(login.provider, login.output);
      if (prompt !== undefined) {
        login.url = prompt.url;
        if (prompt.code !== undefined) {
          login.code = prompt.code;
        }
        login.started(prompt);
      }
      return;
    }
    const echo = login.echo;
    if (echo !== undefined && login.output.slice(echo.from).includes(echo.shown)) {
      delete login.echo;
      login.enteredAt = login.output.length;
      login.child.write("\r");
      login.coded = true;
      return;
    }
    if (
      login.provider === "claude" &&
      login.enteredAt !== undefined &&
      CODE_REFUSED.test(login.output.slice(login.enteredAt).replace(/\s+/g, ""))
    ) {
      // Never Enter to retry: the code is spent, and a new login gets a new one.
      login.output = "";
      void this.#fail(
        login,
        "Claude didn't accept the code (incomplete, expired, already used, or from an earlier sign-in): start a new login",
      );
      login.child.kill();
      return;
    }
    if (login.provider === "claude" && login.coded) {
      const token = CLAUDE_TOKEN.exec(login.output)?.[1];
      if (token !== undefined) {
        // Made: the process may linger on its last screen; it is done with.
        login.output = "";
        void this.#finish(login, token);
        login.child.kill();
      }
    }
  }

  async #exited(login: Login, code: number | null): Promise<void> {
    if (login.ended) {
      return;
    }
    if (login.provider === "claude") {
      const token = login.coded ? CLAUDE_TOKEN.exec(`${login.output}\n`)?.[1] : undefined;
      login.output = "";
      if (token !== undefined) {
        await this.#finish(login, token);
        return;
      }
      await this.#fail(login, `the Claude login ended without a token (exit code ${code})`);
      return;
    }
    login.output = "";
    if (code === 0 && (await this.#deps.isOwnFile(codexAuthFile(this.#deps.paths, login.plan)))) {
      await this.#finish(login);
      return;
    }
    await this.#fail(login, `the Codex login ended without signing in (exit code ${code})`);
  }

  /** The plan is made: its secret in its folder (Claude's token), its entry in custody.yaml. */
  async #finish(login: Login, token?: string): Promise<void> {
    if (login.ended) {
      return;
    }
    login.ended = true;
    const deps = this.#deps;
    try {
      if (token !== undefined) {
        await deps.mkdir(login.dir);
        await deps.write(setupTokenFile(deps.paths, login.plan), `${token}\n`);
      }
      await deps.addPlan(
        login.plan,
        login.provider,
        login.provider === "codex" ? CODEX_HOME_KIND : SETUP_TOKEN,
      );
    } catch (error) {
      await this.#clean(login.dir, login.throwaway);
      const why = `the plan couldn't be stored: ${(error as Error).message}`;
      deps.log(`login ${login.id}: ${why}`);
      login.started({ error: why });
      login.settle({ ok: false, error: why });
      return;
    }
    await this.#clean(undefined, login.throwaway);
    deps.log(`login ${login.id}: plan ${login.plan} made`);
    login.started({ error: "the login ended before it gave an address" });
    login.settle({ ok: true, plan: login.plan, provider: login.provider });
  }

  async #fail(login: Login, why: string): Promise<void> {
    login.ended = true;
    await this.#clean(login.dir, login.throwaway);
    this.#deps.log(`login ${login.id}: ${why}`);
    login.started({ error: login.url === undefined ? `${why}, before it gave an address` : why });
    login.settle({ ok: false, error: why });
  }

  /** Removes a half-made plan's folder and a throwaway one, logging what fails. */
  async #clean(dir: string | undefined, throwaway: string | undefined): Promise<void> {
    for (const folder of [dir, throwaway]) {
      if (folder === undefined) {
        continue;
      }
      await this.#deps.remove(folder).catch((error: unknown) => {
        this.#deps.log(`removing ${folder} failed: ${(error as Error).message}`);
      });
    }
  }
}
