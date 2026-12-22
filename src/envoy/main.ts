/**
 * The envoy's bundle (`dist/envoy.mjs`, docs/envoy.md): the envoy process (`run`) and its
 * commands. A bundle of its own, apart from the runner's, since it alone loads mtcute and its
 * native SQLite (src/envoy/library.ts); the runner's `teleclaude envoy` runs it.
 */
import { setTimeout as delay } from "node:timers/promises";
import QRCode from "qrcode";
import { ACCOUNT_NAME } from "../shared/envoy.js";
import { configuredTracing } from "../shared/telemetry/configured.js";
import { processTracesFilePath } from "../shared/telemetry/files.js";
import {
  commandSpan,
  processTracer,
  traceContextFromEnv,
  traceProcessRequests,
} from "../shared/telemetry/process.js";
import { Tracer } from "../shared/telemetry/traces.js";
import { readBuild } from "../shared/version.js";
import {
  askEnvoy,
  type CliDeps,
  ensureEnvoy,
  envoyRunning,
  login,
  logout,
  status,
  stop,
  tracedEnvoySend,
} from "./cli.js";
import { installLibrary } from "./library.js";
import { readSecret } from "./terminal.js";

export const ENVOY_USAGE = `Usage:
  teleclaude envoy login <account> [--phone]
      Log the envoy in to a Telegram account of envoy.yaml, here in the terminal: by a QR
      code scanned in Telegram on a device logged in to it, or (--phone) by its phone number,
      the code Telegram sends and the 2FA password. Asks for the api_hash first, once.
  teleclaude envoy logout <account>
      Log the account out of Telegram and delete its session and cache.
  teleclaude envoy status
      Whether this OS user's envoy runs, its accounts (from ~/.config/teleclaude/envoy.yaml),
      each one's state and its links to the bots' switchboards; never a secret.
  teleclaude envoy stop
      Stop it; the next login, or a runner whose bots use an account, starts it again.
  teleclaude envoy install
      Install its library (mtcute, with its native SQLite) for this Node, with npm. The envoy
      does it by itself when it can't load it (after an upgrade); this is the manual way.
  teleclaude envoy run
      Run it here, in the foreground.

The envoy holds a user login to your own Telegram account, for its later uses (the history
backfill of secretary mode first): docs/envoy.md.`;

type Parsed =
  | { kind: "help" }
  | { kind: "error"; message: string }
  | { kind: "run" | "status" | "stop" | "install" | "ensure" }
  | { kind: "login"; account: string; phone: boolean }
  | { kind: "logout"; account: string };

export function parseEnvoyArgs(args: readonly string[]): Parsed {
  const [action, ...rest] = args;
  if (
    action === undefined ||
    ["--help", "-h", "help"].includes(action) ||
    rest.includes("--help")
  ) {
    return { kind: "help" };
  }
  switch (action) {
    case "run":
    case "status":
    case "stop":
    case "install":
    case "ensure":
      return rest.length === 0
        ? { kind: action }
        : { kind: "error", message: `envoy ${action}: unexpected "${rest[0]}"` };
    case "login":
    case "logout": {
      const words = rest.filter((arg) => arg !== "--phone");
      const account = words[0];
      if (account === undefined || words.length > 1 || !ACCOUNT_NAME.test(account)) {
        return { kind: "error", message: `envoy ${action} takes an account's name` };
      }
      if (action === "logout") {
        return rest.includes("--phone")
          ? { kind: "error", message: "envoy logout takes no --phone" }
          : { kind: "logout", account };
      }
      return { kind: "login", account, phone: rest.includes("--phone") };
    }
    default:
      return {
        kind: "error",
        message: "envoy takes login, logout, status, stop, install or run",
      };
  }
}

const out = (line: string): void => {
  process.stdout.write(`${line}\n`);
};
const err = (line: string): void => {
  process.stderr.write(`${line}\n`);
};

function cliDeps(tracer: Tracer, version: string): CliDeps {
  return {
    send: tracedEnvoySend(() => tracer, askEnvoy),
    running: envoyRunning,
    version,
    out,
    err,
    readSecret: (prompt) => readSecret(prompt),
    showQr: async (url) => {
      process.stdout.write(await QRCode.toString(url, { type: "terminal", small: true }));
    },
    sleep: (ms) => delay(ms),
    onInterrupt: (cancel) => {
      process.once("SIGINT", () => {
        void cancel().finally(() => process.exit(130));
      });
    },
  };
}

async function command(parsed: Parsed, tracer: Tracer, version: string): Promise<number> {
  const deps = cliDeps(tracer, version);
  switch (parsed.kind) {
    case "help":
      out(ENVOY_USAGE);
      return 0;
    case "error":
      err(`teleclaude: ${parsed.message}`);
      err(ENVOY_USAGE);
      return 2;
    case "run": {
      const { runEnvoy } = await import("./run.js");
      return runEnvoy();
    }
    case "status":
      return status(deps);
    case "stop":
      return stop(deps);
    case "ensure":
      try {
        await ensureEnvoy(deps);
        return 0;
      } catch (error) {
        err(`teleclaude: the envoy can't be started: ${(error as Error).message}`);
        return 1;
      }
    case "install":
      try {
        await installLibrary({ out });
        return 0;
      } catch (error) {
        err(`teleclaude: ${(error as Error).message}`);
        return 1;
      }
    case "login":
      return login(parsed.account, parsed.phone ? "phone" : "qr", deps);
    case "logout":
      return logout(parsed.account, deps);
  }
}

async function main(): Promise<number> {
  const parsed = parseEnvoyArgs(process.argv.slice(2));
  const version = readBuild().version;
  if (parsed.kind === "run" || parsed.kind === "help" || parsed.kind === "error") {
    // The envoy writes its own spans (run.ts).
    return command(parsed, new Tracer({ enabled: false }), version);
  }
  const log = (line: string): void => err(`teleclaude: ${line}`);
  const tracer = processTracer({
    telemetry: await configuredTracing(undefined, log),
    file: (dir) => processTracesFilePath(dir, "cli"),
    service: "cli",
    version,
    shared: true,
    warn: log,
  });
  traceProcessRequests(() => tracer);
  return commandSpan(
    tracer,
    `teleclaude envoy ${parsed.kind}`,
    {
      parent: traceContextFromEnv(process.env),
      attributes: { "teleclaude.command": "envoy", "teleclaude.envoy.action": parsed.kind },
    },
    () => command(parsed, tracer, version),
  );
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    process.stderr.write(`teleclaude: ${(error as Error).message}\n`);
    process.exitCode = 1;
  },
);
