/**
 * The Codex proxy (docs/codex.md): CLIProxyAPI, which takes claude's Anthropic Messages
 * requests on loopback and answers them with Codex models through the user's ChatGPT
 * sign-in. One per OS user, run as a service (`proxy`) by the same code as the sessions'
 * services; every session of that user with Codex models uses it.
 *
 * `teleclaude proxy install` finds CLIProxyAPI or installs it (Homebrew on macOS; on
 * Linux, a release pinned here by version and checksum, into the user's home), writes
 * its config (loopback only, a random local key, readable by the user only) and the
 * service. `login` signs it in with a device code. The runner reads `proxy.json` to give
 * claude the proxy's address and key, and runs the sign-in itself, through the owner's
 * chat, when the proxy has none.
 *
 * Everything that touches the system goes through `ProxyDeps`, so tests never install,
 * download or start anything.
 */

import path from "node:path";
import type { ModelTiers } from "./runner-config.js";
import {
  launchdLabel,
  launchdLogs,
  type Manager,
  managerOf,
  PROXY_SERVICE_NAME,
  type RunResult,
  type ServiceDeps,
  type ServiceSpec,
  service,
  servicePath,
  servicePathCandidates,
  shellLine,
  systemdUnitName,
  writeService,
} from "./service.js";

/** The loopback port the proxy listens on. */
export const PROXY_PORT = 8317;

/**
 * The CLIProxyAPI release installed on Linux, with its tarballs' SHA-256 (from the
 * release's checksums.txt, checked when it was pinned). A newer one is a teleclaude change.
 */
export const PINNED_RELEASE = {
  version: "8.1.27",
  sha256: {
    amd64: "ea650c0354225ad82502e95175d5c78eb03cb5ab50136b196b06cbaa3ee5a549",
    aarch64: "95752c449c7dc7d7c25ffd32ec1930e6e693b906db568c04920ab6134edc56d9",
  },
} as const;

/** The binary's name: Homebrew's, and the release tarball's. */
const BREW_BINARY = "cliproxyapi";
const RELEASE_BINARY = "cli-proxy-api";

/**
 * The Codex models a session uses unless the config names others: `main` for the
 * conversation (claude's default model), and the ones claude's opus, sonnet and haiku
 * stand for (subagents, the auto-mode classifier, background calls).
 */
export const CODEX_DEFAULTS = {
  main: "gpt-6.3-astra",
  opus: "gpt-6.3-astra",
  sonnet: "gpt-6.2-sol",
  haiku: "gpt-6-luna",
} as const;

export interface ProxyPaths {
  /** ~/.config/teleclaude/proxy: its config, its settings and its sign-in. */
  dir: string;
  /** CLIProxyAPI's config. */
  config: string;
  /** What teleclaude keeps: the binary, the port and the local key. */
  settings: string;
  /** CLIProxyAPI's sign-ins (auth-dir). */
  auth: string;
  /** Linux: where the pinned release goes. */
  install: string;
}

export function proxyPaths(home: string): ProxyPaths {
  const dir = path.join(home, ".config", "teleclaude", "proxy");
  return {
    dir,
    config: path.join(dir, "config.yaml"),
    settings: path.join(dir, "proxy.json"),
    auth: path.join(dir, "auth"),
    install: path.join(home, ".local", "share", "teleclaude", "proxy"),
  };
}

/** `proxy.json`. */
export interface ProxySettings {
  /** CLIProxyAPI's absolute path. */
  binary: string;
  port: number;
  /** The local key sessions present (not the ChatGPT sign-in). */
  key: string;
}

export function parseProxySettings(text: string): ProxySettings | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const { binary, port, key } = value as Record<string, unknown>;
  if (
    typeof binary !== "string" ||
    !path.isAbsolute(binary) ||
    typeof port !== "number" ||
    !Number.isInteger(port) ||
    port <= 0 ||
    port > 65_535 ||
    typeof key !== "string" ||
    !/^[A-Za-z0-9_-]{16,}$/.test(key)
  ) {
    return undefined;
  }
  return { binary, port, key };
}

/** A YAML double-quoted scalar. */
function yamlString(value: string): string {
  return JSON.stringify(value);
}

/**
 * CLIProxyAPI's config: loopback only, the local key, no management panel (it would be
 * fetched from GitHub), Codex's commentary shown as text, the client's own tool list, no
 * request logs (they would hold prompts and code), and no cooling: CLIProxyAPI would otherwise
 * remember a quota refusal and answer every request with it until the reset it read, without
 * asking OpenAI, so a plan upgraded meanwhile stayed refused. A refusal comes from upstream only.
 */
export function proxyConfigText(options: { port: number; key: string; auth: string }): string {
  return [
    "# written by teleclaude proxy install (docs/codex.md); installing again rewrites it",
    "config-version: 8",
    "disable-cooling: true",
    "server:",
    '  host: "127.0.0.1"',
    `  port: ${options.port}`,
    "management:",
    "  allow-remote: false",
    '  secret-key: ""',
    "  disable-control-panel: true",
    "access:",
    "  api-keys:",
    `    - ${yamlString(options.key)}`,
    "client:",
    "  claude:",
    "    show-codex-commentary: true",
    "multimedia:",
    '  disable-image-generation: "passthrough"',
    "oauth:",
    `  auth-dir: ${yamlString(options.auth)}`,
    "observability:",
    "  logs:",
    "    debug: false",
    "    logging-to-file: false",
    "    request-log: false",
    "",
  ].join("\n");
}

/** The pinned release's tarball for this machine, or undefined where none is pinned. */
export function releaseAsset(
  platform: NodeJS.Platform,
  arch: string,
): { name: string; url: string; sha256: string } | undefined {
  if (platform !== "linux") {
    return undefined;
  }
  const machine = arch === "x64" ? "amd64" : arch === "arm64" ? "aarch64" : undefined;
  if (machine === undefined) {
    return undefined;
  }
  const { version } = PINNED_RELEASE;
  const name = `CLIProxyAPI_${version}_linux_${machine}.tar.gz`;
  return {
    name,
    url: `https://github.com/router-for-me/CLIProxyAPI/releases/download/v${version}/${name}`,
    sha256: PINNED_RELEASE.sha256[machine],
  };
}

/** The models a Codex session uses: the config's, else the defaults. */
export function codexModels(
  model: string | undefined,
  tiers: ModelTiers | undefined,
): { main: string; opus: string; sonnet: string; haiku: string } {
  return {
    main: model ?? CODEX_DEFAULTS.main,
    opus: tiers?.opus ?? CODEX_DEFAULTS.opus,
    sonnet: tiers?.sonnet ?? CODEX_DEFAULTS.sonnet,
    haiku: tiers?.haiku ?? CODEX_DEFAULTS.haiku,
  };
}

/**
 * claude's environment for Codex: the proxy's address and key, and the models. An
 * Anthropic API key in the runner's environment is taken away, so it never reaches the
 * proxy (undefined removes a variable).
 */
export function codexEnv(
  settings: ProxySettings,
  models: ReturnType<typeof codexModels>,
): Record<string, string | undefined> {
  return {
    ANTHROPIC_BASE_URL: `http://127.0.0.1:${settings.port}`,
    ANTHROPIC_AUTH_TOKEN: settings.key,
    ANTHROPIC_API_KEY: undefined,
    ANTHROPIC_MODEL: models.main,
    ANTHROPIC_DEFAULT_OPUS_MODEL: models.opus,
    ANTHROPIC_DEFAULT_SONNET_MODEL: models.sonnet,
    ANTHROPIC_DEFAULT_HAIKU_MODEL: models.haiku,
    CLAUDE_CODE_SUBAGENT_MODEL: models.sonnet,
    // Tells the session's bridge to read the budget from the Codex CLI (src/bridge/budget.ts).
    TELECLAUDE_PROVIDER: "codex",
  };
}

/** Told with every sign-in code: ChatGPT accounts refuse device codes until it is on. */
export const DEVICE_CODE_HINT =
  "If ChatGPT refuses the code, turn on device code sign-in for Codex in your ChatGPT " +
  "account's security settings first: it is off by default.";

/** What the device-code sign-in prints that matters. */
export type LoginLine = { url: string } | { code: string } | { done: true } | undefined;

export function parseLoginLine(line: string): LoginLine {
  const url = /device URL:\s*(https:\/\/\S+)/i.exec(line)?.[1];
  if (url !== undefined) {
    return { url };
  }
  const code = /device code:\s*([A-Z0-9-]{4,})/i.exec(line)?.[1];
  if (code !== undefined) {
    return { code };
  }
  if (/device authentication successful/i.test(line)) {
    return { done: true };
  }
  return undefined;
}

/** Whether a file in the proxy's auth-dir is a Codex sign-in. */
export function isCodexSignIn(file: string): boolean {
  return /^codex-.+\.json$/.test(file);
}

export type ProxyHealth =
  | { state: "not-installed" }
  | { state: "down"; why: string }
  | { state: "signed-out" }
  | { state: "ready" };

/** The system as the proxy's code sees it: the service's, and a little more. */
export interface ProxyDeps extends ServiceDeps {
  arch: string;
  /** A program on PATH or in Homebrew's folders, absolute; undefined when there is none. */
  findProgram: (name: string) => string | undefined;
  /** Runs a command that may take minutes (brew install), its output passing through. */
  runLong: (program: string, args: string[]) => Promise<RunResult>;
  download: (url: string, file: string) => Promise<void>;
  sha256: (file: string) => Promise<string>;
  /** A file readable by the user only, in a folder that is too. */
  writePrivate: (file: string, text: string) => Promise<void>;
  makePrivateDir: (dir: string) => Promise<void>;
  chmod: (file: string, mode: number) => Promise<void>;
  randomKey: () => string;
  /** Whether someone is at a terminal to enter a sign-in code. */
  terminal: boolean;
  /** GET /v1/models with the key: whether the proxy answers. */
  probe: (port: number, key: string) => Promise<{ ok: true } | { ok: false; why: string }>;
  /** Runs the device-code sign-in, each output line to onLine; its exit code. */
  login: (
    binary: string,
    config: string,
    onLine: (line: string) => void,
    signal?: AbortSignal,
  ) => Promise<number>;
}

/**
 * GET /v1/models with the key: whether the proxy answers. The runner's probe, and the images
 * extension's health check (extensions/images), which runs in the switchboard.
 */
export async function probeProxy(
  port: number,
  key: string,
  fetcher: typeof fetch = fetch,
): Promise<{ ok: true } | { ok: false; why: string }> {
  try {
    const response = await fetcher(`http://127.0.0.1:${port}/v1/models`, {
      headers: { "x-api-key": key },
      signal: AbortSignal.timeout(5_000),
    });
    return response.ok ? { ok: true } : { ok: false, why: `HTTP ${response.status}` };
  } catch (error) {
    const cause = (error as { cause?: { code?: string } }).cause?.code;
    return { ok: false, why: cause ?? (error as Error).message };
  }
}

/** Reads proxy.json; undefined when there is none (or it is broken). */
export async function readProxySettings(
  deps: Pick<ProxyDeps, "readFile">,
  paths: ProxyPaths,
): Promise<ProxySettings | undefined> {
  const text = await deps.readFile(paths.settings);
  return text === undefined ? undefined : parseProxySettings(text);
}

export async function proxyHealth(
  deps: Pick<ProxyDeps, "readFile" | "listDir" | "probe">,
  paths: ProxyPaths,
): Promise<ProxyHealth> {
  const settings = await readProxySettings(deps, paths);
  if (settings === undefined) {
    return { state: "not-installed" };
  }
  const probe = await deps.probe(settings.port, settings.key);
  if (!probe.ok) {
    return { state: "down", why: probe.why };
  }
  const signedIn = (await deps.listDir(paths.auth)).some(isCodexSignIn);
  return signedIn ? { state: "ready" } : { state: "signed-out" };
}

/** Where CLIProxyAPI is, installing it when it isn't; undefined when that failed (told). */
async function ensureBinary(
  deps: ProxyDeps,
  paths: ProxyPaths,
  dryRun: boolean,
): Promise<string | undefined> {
  const found = deps.findProgram(BREW_BINARY) ?? deps.findProgram(RELEASE_BINARY);
  if (found !== undefined) {
    deps.out(`CLIProxyAPI: ${found}\n`);
    return found;
  }
  if (deps.platform === "darwin") {
    const brew = deps.findProgram("brew");
    if (brew === undefined) {
      deps.err(
        "teleclaude proxy: CLIProxyAPI isn't installed and Homebrew isn't either; install Homebrew (https://brew.sh) or put cliproxyapi on PATH",
      );
      return undefined;
    }
    deps.out(`${dryRun ? "would run" : "running"}: ${shellLine([brew, "install", BREW_BINARY])}\n`);
    if (dryRun) {
      return path.join(path.dirname(brew), BREW_BINARY);
    }
    const result = await deps.runLong(brew, ["install", BREW_BINARY]);
    const installed = deps.findProgram(BREW_BINARY);
    if (result.code !== 0 || installed === undefined) {
      deps.err(`teleclaude proxy: brew install ${BREW_BINARY} failed (exit ${result.code})`);
      return undefined;
    }
    return installed;
  }
  const asset = releaseAsset(deps.platform, deps.arch);
  if (asset === undefined) {
    deps.err(
      `teleclaude proxy: no CLIProxyAPI release is pinned for ${deps.platform} ${deps.arch}; put cliproxyapi on PATH`,
    );
    return undefined;
  }
  const dir = path.join(paths.install, PINNED_RELEASE.version);
  const binary = path.join(dir, RELEASE_BINARY);
  if (await deps.exists(binary)) {
    deps.out(`CLIProxyAPI: ${binary}\n`);
    return binary;
  }
  deps.out(`${dryRun ? "would download" : "downloading"} ${asset.url}\n`);
  if (dryRun) {
    return binary;
  }
  await deps.makeDir(dir);
  const tarball = path.join(dir, asset.name);
  try {
    await deps.download(asset.url, tarball);
    const sum = await deps.sha256(tarball);
    if (sum !== asset.sha256) {
      deps.err(
        `teleclaude proxy: ${asset.name} doesn't match its pinned checksum (got ${sum}); not installed`,
      );
      return undefined;
    }
    const untar = await deps.run("tar", ["-xzf", tarball, "-C", dir, RELEASE_BINARY]);
    if (untar.code !== 0) {
      deps.err(`teleclaude proxy: unpacking ${asset.name} failed: ${untar.stderr.trim()}`);
      return undefined;
    }
    await deps.chmod(binary, 0o755);
  } catch (error) {
    deps.err(`teleclaude proxy: downloading CLIProxyAPI failed: ${(error as Error).message}`);
    return undefined;
  } finally {
    await deps.removeFile(tarball).catch(() => undefined);
  }
  deps.out(`installed CLIProxyAPI ${PINNED_RELEASE.version}: ${binary}\n`);
  return binary;
}

/** The proxy's service: CLIProxyAPI with its config, restarted when it stops. */
export async function proxyServiceSpec(
  deps: ProxyDeps,
  manager: Manager,
  paths: ProxyPaths,
  binary: string,
): Promise<ServiceSpec> {
  const existing = new Set<string>();
  for (const dir of servicePathCandidates(deps.home, deps.platform)) {
    if (await deps.exists(dir)) {
      existing.add(dir);
    }
  }
  const spec: ServiceSpec = {
    name: PROXY_SERVICE_NAME,
    description: "teleclaude: the Codex proxy (CLIProxyAPI)",
    workingDir: paths.dir,
    command: [binary, "-config", paths.config],
    env: [
      [
        "PATH",
        servicePath({
          home: deps.home,
          platform: deps.platform,
          nodeDir: undefined,
          claudeDir: undefined,
          exists: (dir) => existing.has(dir),
        }),
      ],
    ],
    restart: "always",
  };
  if (manager === "launchd") {
    spec.logs = launchdLogs(deps.home, PROXY_SERVICE_NAME);
  }
  return spec;
}

/** How long install waits for the proxy to answer once its service started. */
const UP_TRIES = 20;
const UP_PAUSE_MS = 500;

/**
 * Restarts the proxy's service and waits for it to answer: the runner does when an API refusal
 * looks stale (src/runner/refusals.ts), since whatever CLIProxyAPI remembers goes with it.
 */
export async function restartProxyService(
  deps: Pick<ProxyDeps, "platform" | "uid" | "home" | "readFile" | "run" | "probe" | "sleep">,
): Promise<{ ok: true } | { ok: false; why: string }> {
  const manager = managerOf(deps.platform);
  if (manager === undefined) {
    return { ok: false, why: `${deps.platform} isn't supported` };
  }
  const settings = await readProxySettings(deps, proxyPaths(deps.home));
  if (settings === undefined) {
    return { ok: false, why: "the proxy isn't installed" };
  }
  const result =
    manager === "systemd"
      ? await deps.run("systemctl", ["--user", "restart", systemdUnitName(PROXY_SERVICE_NAME)])
      : await deps.run("launchctl", [
          "kickstart",
          "-k",
          `gui/${deps.uid}/${launchdLabel(PROXY_SERVICE_NAME)}`,
        ]);
  if (result.code !== 0) {
    const why = result.stderr.trim().split("\n")[0] ?? "";
    return { ok: false, why: why === "" ? `exit ${result.code}` : why.slice(0, 200) };
  }
  let why = "it doesn't answer";
  for (let attempt = 0; attempt < UP_TRIES; attempt++) {
    const probe = await deps.probe(settings.port, settings.key);
    if (probe.ok) {
      return { ok: true };
    }
    why = probe.why;
    await deps.sleep(UP_PAUSE_MS);
  }
  return { ok: false, why: `restarted, but ${why}` };
}

/**
 * Where CLIProxyAPI writes a log of each failed request, `request-log: false` or not: the whole
 * request (the conversation, with code and files) and the answer, one file of megabytes each.
 * No setting turns them off (`error-logs-max-files: 0` only stops their cleanup).
 */
export function errorLogsDir(paths: ProxyPaths): string {
  return path.join(paths.auth, "logs");
}

/** An error log of CLIProxyAPI's (`error-v1-messages-<time>-<id>.log`). */
const ERROR_LOG = /^error-.*\.log$/;

/**
 * Stops CLIProxyAPI's error logs (see {@link errorLogsDir}): the ones written so far go, and
 * the folder is left readable but not writable, so it can't write more (it answers as before
 * and only warns). Installing makes it so; the runner does again when it starts on Codex.
 */
export async function muteErrorLogs(
  deps: Pick<ProxyDeps, "makePrivateDir" | "listDir" | "removeFile" | "chmod">,
  paths: ProxyPaths,
): Promise<number> {
  const dir = errorLogsDir(paths);
  await deps.makePrivateDir(dir);
  let removed = 0;
  for (const name of await deps.listDir(dir)) {
    if (ERROR_LOG.test(name)) {
      await deps.removeFile(path.join(dir, name));
      removed += 1;
    }
  }
  await deps.chmod(dir, 0o500);
  return removed;
}

/** `teleclaude proxy install`: the binary, the config and the service; false when it failed. */
export async function installProxy(deps: ProxyDeps, dryRun: boolean): Promise<boolean> {
  const manager = managerOf(deps.platform);
  if (manager === undefined) {
    deps.err(`teleclaude proxy: ${deps.platform} isn't supported (Linux and macOS are)`);
    return false;
  }
  const paths = proxyPaths(deps.home);
  const binary = await ensureBinary(deps, paths, dryRun);
  if (binary === undefined) {
    return false;
  }
  // Installing again keeps the key, so running sessions go on working.
  const previous = await readProxySettings(deps, paths);
  const settings: ProxySettings = {
    binary,
    port: previous?.port ?? PROXY_PORT,
    key: previous?.key ?? deps.randomKey(),
  };
  if (dryRun) {
    deps.out(`would write ${paths.config} and ${paths.settings} (readable by you only)\n`);
  } else {
    await deps.makePrivateDir(paths.dir);
    await deps.makePrivateDir(paths.auth);
    await muteErrorLogs(deps, paths);
    await deps.writePrivate(paths.config, proxyConfigText({ ...settings, auth: paths.auth }));
    await deps.writePrivate(paths.settings, `${JSON.stringify(settings, null, 2)}\n`);
    deps.out(`wrote ${paths.config} and ${paths.settings}\n`);
  }
  const spec = await proxyServiceSpec(deps, manager, paths, binary);
  if (!(await writeService(spec, manager, deps, dryRun))) {
    return false;
  }
  if (dryRun) {
    return true;
  }
  for (let attempt = 0; attempt < UP_TRIES; attempt++) {
    const probe = await deps.probe(settings.port, settings.key);
    if (probe.ok) {
      deps.out(`the Codex proxy answers on 127.0.0.1:${settings.port}\n`);
      return true;
    }
    await deps.sleep(UP_PAUSE_MS);
  }
  deps.err(
    `teleclaude proxy: the service started, but nothing answers on 127.0.0.1:${settings.port} yet; \`teleclaude proxy status\` shows its logs`,
  );
  return false;
}

/** What a sign-in tells on its way: the URL and code to enter, as soon as both are known. */
export interface LoginProgress {
  onCode: (url: string, code: string) => void;
}

/**
 * Runs the device-code sign-in: CLIProxyAPI prints a URL and a code, the user enters the
 * code there, and it saves the sign-in into its auth-dir (the running proxy picks it up).
 */
export async function signInCodex(
  deps: Pick<ProxyDeps, "login" | "readFile" | "home">,
  progress: LoginProgress,
  signal?: AbortSignal,
): Promise<{ ok: true } | { ok: false; why: string }> {
  const paths = proxyPaths(deps.home);
  const settings = await readProxySettings(deps, paths);
  if (settings === undefined) {
    return { ok: false, why: "the Codex proxy isn't installed (teleclaude proxy install)" };
  }
  let url: string | undefined;
  let code: string | undefined;
  let told = false;
  let done = false;
  const last: string[] = [];
  let exit: number;
  try {
    exit = await deps.login(
      settings.binary,
      paths.config,
      (line) => {
        const parsed = parseLoginLine(line);
        if (parsed === undefined) {
          if (line.trim() !== "") {
            last.push(line.trim());
            last.splice(0, Math.max(0, last.length - 3));
          }
          return;
        }
        if ("url" in parsed) {
          url = parsed.url;
        } else if ("code" in parsed) {
          code = parsed.code;
        } else {
          done = true;
        }
        if (!told && url !== undefined && code !== undefined) {
          told = true;
          progress.onCode(url, code);
        }
      },
      signal,
    );
  } catch (error) {
    return { ok: false, why: (error as Error).message };
  }
  if (exit === 0 && done) {
    return { ok: true };
  }
  const detail = last.at(-1);
  return {
    ok: false,
    why: `the sign-in ended (exit ${exit})${detail === undefined ? "" : `: ${detail}`}`,
  };
}

export const PROXY_ACTIONS = ["install", "login", "status", "uninstall"] as const;
export type ProxyAction = (typeof PROXY_ACTIONS)[number];

/** `teleclaude proxy <action>`; the exit code. */
export async function proxy(
  action: ProxyAction,
  dryRun: boolean,
  deps: ProxyDeps,
): Promise<number> {
  switch (action) {
    case "install": {
      if (!(await installProxy(deps, dryRun))) {
        return 1;
      }
      if (!dryRun) {
        await loginOnTerminal(deps);
      }
      return 0;
    }
    case "login":
      return (await loginOnTerminal(deps, true)) ? 0 : 1;
    case "status":
      return proxyStatus(deps);
    case "uninstall": {
      const code = await service(
        {
          action: "uninstall",
          name: PROXY_SERVICE_NAME,
          remoteControl: false,
          dryRun,
          extraArgs: [],
        },
        deps,
      );
      const paths = proxyPaths(deps.home);
      deps.out(
        `its config and ChatGPT sign-in stay in ${paths.dir}; delete that folder to forget them\n`,
      );
      return code;
    }
  }
}

/**
 * Signs the proxy in on the terminal unless it already is (or `again`). A failure is a
 * warning: a session using Codex asks the owner to sign in through Telegram instead.
 */
export async function loginOnTerminal(deps: ProxyDeps, again = false): Promise<boolean> {
  const paths = proxyPaths(deps.home);
  if (!again && (await deps.listDir(paths.auth)).some(isCodexSignIn)) {
    deps.out(
      "the Codex proxy is already signed in to ChatGPT (teleclaude proxy login signs in again)\n",
    );
    return true;
  }
  if (!again && !deps.terminal) {
    deps.err(
      "warning: the Codex proxy isn't signed in to ChatGPT, and there is no terminal here to do it: a session using Codex will ask you to sign in through Telegram; or run teleclaude proxy login",
    );
    return false;
  }
  deps.out("Signing the Codex proxy in to your ChatGPT account:\n");
  const result = await signInCodex(deps, {
    onCode: (url, code) =>
      deps.out(`  open ${url}\n  and enter the code ${code}\n  (${DEVICE_CODE_HINT})\n`),
  });
  if (result.ok) {
    deps.out("signed in to ChatGPT\n");
    return true;
  }
  deps.err(
    `warning: the Codex sign-in didn't complete (${result.why}). A session using Codex will ask you to sign in through Telegram; or run teleclaude proxy login`,
  );
  return false;
}

async function proxyStatus(deps: ProxyDeps): Promise<number> {
  const paths = proxyPaths(deps.home);
  const settings = await readProxySettings(deps, paths);
  if (settings === undefined) {
    deps.out(`the Codex proxy isn't installed (no ${paths.settings}): teleclaude proxy install\n`);
    return 1;
  }
  deps.out(`CLIProxyAPI: ${settings.binary}\n`);
  deps.out(`address: http://127.0.0.1:${settings.port}\n`);
  deps.out(`config: ${paths.config}\n`);
  const health = await proxyHealth(deps, paths);
  deps.out(
    `state: ${
      health.state === "ready"
        ? "answering, signed in to ChatGPT"
        : health.state === "signed-out"
          ? "answering, not signed in (teleclaude proxy login)"
          : health.state === "down"
            ? `not answering (${health.why})`
            : "not installed"
    }\n\n`,
  );
  return service(
    {
      action: "status",
      name: PROXY_SERVICE_NAME,
      remoteControl: false,
      dryRun: false,
      extraArgs: [],
    },
    deps,
  );
}

/** For `service install --codex`: the proxy installed and, if it can be, signed in. */
export async function setUpCodex(deps: ProxyDeps, dryRun: boolean): Promise<boolean> {
  deps.out("Setting up the Codex proxy (teleclaude proxy install):\n");
  if (!(await installProxy(deps, dryRun))) {
    return false;
  }
  if (!dryRun) {
    await loginOnTerminal(deps);
  }
  deps.out("\n");
  return true;
}
