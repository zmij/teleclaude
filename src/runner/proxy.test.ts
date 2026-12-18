import { describe, expect, it } from "vitest";
import { PROXY_USAGE, parseArgs } from "./args.js";
import { CodexSignIn } from "./codex-signin.js";
import {
  CODEX_DEFAULTS,
  codexEnv,
  codexModels,
  errorLogsDir,
  installProxy,
  isCodexSignIn,
  loginOnTerminal,
  muteErrorLogs,
  PINNED_RELEASE,
  type ProxyDeps,
  type ProxyHealth,
  parseLoginLine,
  parseProxySettings,
  proxyConfigText,
  proxyHealth,
  proxyPaths,
  releaseAsset,
  restartProxyService,
  signInCodex,
} from "./proxy.js";
import type { RunResult } from "./service.js";

const KEY = "tc-0123456789abcdef0123456789abcdef";

/** A fake system: files in a map, commands recorded, nothing installed or started. */
function fakeProxySystem(
  platform: NodeJS.Platform,
  options: {
    files?: Record<string, string>;
    programs?: Record<string, string>;
    /** What `brew install` leaves on PATH. */
    brewInstalls?: boolean;
    /** The downloaded tarball's checksum. */
    sum?: string;
    up?: boolean;
    loginLines?: string[];
    loginExit?: number;
    arch?: string;
    terminal?: boolean;
  } = {},
) {
  const home = platform === "darwin" ? "/Users/alice" : "/home/alice";
  const files = new Map(Object.entries(options.files ?? {}));
  const programs = new Map(Object.entries(options.programs ?? {}));
  const ran: string[] = [];
  const downloads: string[] = [];
  const privateFiles = new Set<string>();
  let out = "";
  const errors: string[] = [];
  const deps: ProxyDeps = {
    platform,
    home,
    uid: 501,
    user: "alice",
    cwd: home,
    readFile: async (file) => files.get(file),
    tailFile: async () => undefined,
    exists: async (file) => files.has(file),
    writeFile: async (file, text) => {
      files.set(file, text);
    },
    makeDir: async () => {},
    removeFile: async (file) => {
      files.delete(file);
    },
    listDir: async (dir) =>
      [...files.keys()]
        .filter((file) => file.startsWith(`${dir}/`))
        .map((file) => file.slice(dir.length + 1)),
    run: async (program, args): Promise<RunResult> => {
      const line = [program, ...args].join(" ");
      ran.push(line);
      if (program === "tar") {
        files.set(`${args[3]}/cli-proxy-api`, "binary");
      }
      return { code: 0, stdout: "", stderr: "" };
    },
    sleep: async () => {},
    teleclaudeCommand: async () => ({ ok: true, argv: [`${home}/.local/bin/teleclaude`] }),
    claudePath: async () => undefined,
    nodeDir: async () => undefined,
    loadConfig: () => ({}),
    setUpCodex: async () => true,
    out: (text) => {
      out += text;
    },
    err: (line) => errors.push(line),
    arch: options.arch ?? "x64",
    findProgram: (name) => programs.get(name),
    runLong: async (program, args) => {
      ran.push([program, ...args].join(" "));
      if (options.brewInstalls === true) {
        programs.set("cliproxyapi", "/opt/homebrew/bin/cliproxyapi");
      }
      return { code: options.brewInstalls === true ? 0 : 1, stdout: "", stderr: "" };
    },
    download: async (url, file) => {
      downloads.push(url);
      files.set(file, "tarball");
    },
    sha256: async () => options.sum ?? PINNED_RELEASE.sha256.amd64,
    writePrivate: async (file, text) => {
      files.set(file, text);
      privateFiles.add(file);
    },
    makePrivateDir: async (dir) => {
      privateFiles.add(dir);
    },
    chmod: async () => {},
    randomKey: () => KEY,
    terminal: options.terminal ?? true,
    probe: async () => (options.up === false ? { ok: false, why: "ECONNREFUSED" } : { ok: true }),
    login: async (_binary, _config, onLine) => {
      for (const line of options.loginLines ?? []) {
        onLine(line);
      }
      return options.loginExit ?? 0;
    },
  };
  return {
    deps,
    files,
    ran,
    downloads,
    privateFiles,
    output: () => out,
    errors,
    paths: proxyPaths(home),
  };
}

const LOGIN_OK = [
  "CLIProxyAPI Version: 8.1.27",
  "Starting Codex device authentication...",
  "Codex device URL: https://auth.openai.com/codex/device",
  "Codex device code: 29OY-AC5T8",
  "Codex authentication successful",
  "Codex device authentication successful!",
];

const settingsFile = (binary: string, key = KEY) => JSON.stringify({ binary, port: 8317, key });

describe("the proxy's files", () => {
  it("keeps its config on loopback with the key, no panel and no request logs", () => {
    const text = proxyConfigText({ port: 8317, key: KEY, auth: "/home/alice/a b/auth" });
    expect(text).toContain('host: "127.0.0.1"');
    expect(text).toContain("port: 8317");
    expect(text).toContain(`- "${KEY}"`);
    expect(text).toContain("allow-remote: false");
    expect(text).toContain("disable-control-panel: true");
    // A remembered quota refusal never refuses by itself: upstream says.
    expect(text).toMatch(/^disable-cooling: true$/m);
    expect(text).toContain("request-log: false");
    expect(text).toContain('auth-dir: "/home/alice/a b/auth"');
  });

  it("removes the proxy's error logs and leaves their folder read-only", async () => {
    const t = fakeProxySystem("linux");
    const modes: [string, number][] = [];
    t.deps.chmod = async (file, mode) => {
      modes.push([file, mode]);
    };
    const logs = errorLogsDir(t.paths);
    t.files.set(`${logs}/error-v1-messages-2026-12-18T181211-a60e9213.log`, "the conversation");
    t.files.set(`${logs}/notes.txt`, "kept");
    expect(await muteErrorLogs(t.deps, t.paths)).toBe(1);
    expect([...t.files.keys()].filter((file) => file.startsWith(logs))).toEqual([
      `${logs}/notes.txt`,
    ]);
    expect(t.privateFiles.has(logs)).toBe(true);
    expect(modes).toEqual([[logs, 0o500]]);
  });

  it("reads proxy.json, and refuses a broken one", () => {
    expect(parseProxySettings(settingsFile("/opt/homebrew/bin/cliproxyapi"))).toEqual({
      binary: "/opt/homebrew/bin/cliproxyapi",
      port: 8317,
      key: KEY,
    });
    expect(parseProxySettings("{")).toBeUndefined();
    expect(parseProxySettings(settingsFile("cliproxyapi"))).toBeUndefined();
    expect(parseProxySettings(settingsFile("/x", "short"))).toBeUndefined();
    expect(parseProxySettings(JSON.stringify({ binary: "/x", port: 0, key: KEY }))).toBeUndefined();
  });

  it("pins a Linux release per machine, and none elsewhere", () => {
    expect(releaseAsset("linux", "x64")).toEqual({
      name: `CLIProxyAPI_${PINNED_RELEASE.version}_linux_amd64.tar.gz`,
      url: `https://github.com/router-for-me/CLIProxyAPI/releases/download/v${PINNED_RELEASE.version}/CLIProxyAPI_${PINNED_RELEASE.version}_linux_amd64.tar.gz`,
      sha256: PINNED_RELEASE.sha256.amd64,
    });
    expect(releaseAsset("linux", "arm64")?.sha256).toBe(PINNED_RELEASE.sha256.aarch64);
    expect(releaseAsset("linux", "riscv64")).toBeUndefined();
    expect(releaseAsset("darwin", "arm64")).toBeUndefined();
  });
});

describe("claude's environment for Codex", () => {
  it("points claude at the proxy, names the models and drops an Anthropic key", () => {
    const env = codexEnv(
      { binary: "/x", port: 8317, key: KEY },
      codexModels(undefined, { haiku: "gpt-mini" }),
    );
    expect(env).toEqual({
      ANTHROPIC_BASE_URL: "http://127.0.0.1:8317",
      ANTHROPIC_AUTH_TOKEN: KEY,
      ANTHROPIC_API_KEY: undefined,
      ANTHROPIC_MODEL: CODEX_DEFAULTS.main,
      ANTHROPIC_DEFAULT_OPUS_MODEL: CODEX_DEFAULTS.opus,
      ANTHROPIC_DEFAULT_SONNET_MODEL: CODEX_DEFAULTS.sonnet,
      ANTHROPIC_DEFAULT_HAIKU_MODEL: "gpt-mini",
      CLAUDE_CODE_SUBAGENT_MODEL: CODEX_DEFAULTS.sonnet,
      TELECLAUDE_PROVIDER: "codex",
    });
    expect("ANTHROPIC_API_KEY" in env).toBe(true);
    expect(codexModels("gpt-x", undefined).main).toBe("gpt-x");
  });
});

describe("the sign-in's output", () => {
  it("finds the URL, the code and the end", () => {
    expect(parseLoginLine("Codex device URL: https://auth.openai.com/codex/device")).toEqual({
      url: "https://auth.openai.com/codex/device",
    });
    expect(parseLoginLine("Codex device code: 29OY-AC5T8")).toEqual({ code: "29OY-AC5T8" });
    expect(parseLoginLine("Codex device authentication successful!")).toEqual({ done: true });
    expect(parseLoginLine("Saving credentials to /x/codex-a.json")).toBeUndefined();
    expect(isCodexSignIn("codex-a243d130-someone-plus.json")).toBe(true);
    expect(isCodexSignIn("codex-a.json.lock")).toBe(false);
  });
});

describe("teleclaude proxy install", () => {
  it("installs with Homebrew on macOS, writes private files and the service, and keeps the key", async () => {
    const system = fakeProxySystem("darwin", {
      programs: { brew: "/opt/homebrew/bin/brew" },
      brewInstalls: true,
    });
    expect(await installProxy(system.deps, false)).toBe(true);
    expect(system.ran[0]).toBe("/opt/homebrew/bin/brew install cliproxyapi");
    const { paths } = system;
    expect(system.privateFiles).toEqual(
      new Set([paths.dir, paths.auth, errorLogsDir(paths), paths.config, paths.settings]),
    );
    expect(JSON.parse(system.files.get(paths.settings) ?? "")).toEqual({
      binary: "/opt/homebrew/bin/cliproxyapi",
      port: 8317,
      key: KEY,
    });
    const plist = system.files.get("/Users/alice/Library/LaunchAgents/com.teleclaude.proxy.plist");
    expect(plist).toContain("<string>/opt/homebrew/bin/cliproxyapi</string>");
    expect(plist).toContain(`<string>${paths.config}</string>`);
    expect(system.ran).toContain(
      "launchctl bootstrap gui/501 /Users/alice/Library/LaunchAgents/com.teleclaude.proxy.plist",
    );

    // Again, with another key on offer: the old one stays, so sessions go on working.
    const again = fakeProxySystem("darwin", {
      programs: { cliproxyapi: "/opt/homebrew/bin/cliproxyapi" },
      files: { [paths.settings]: settingsFile("/old/cliproxyapi", "tc-kept-kept-kept-kept-kept") },
    });
    expect(await installProxy(again.deps, false)).toBe(true);
    expect(again.ran.some((line) => line.includes("brew install"))).toBe(false);
    expect(JSON.parse(again.files.get(paths.settings) ?? "").key).toBe(
      "tc-kept-kept-kept-kept-kept",
    );
  });

  it("tells what to do on macOS without Homebrew", async () => {
    const system = fakeProxySystem("darwin");
    expect(await installProxy(system.deps, false)).toBe(false);
    expect(system.errors.join("\n")).toContain("Homebrew");
  });

  it("downloads the pinned release on Linux into the user's home, checked by its checksum", async () => {
    const system = fakeProxySystem("linux");
    expect(await installProxy(system.deps, false)).toBe(true);
    expect(system.downloads).toEqual([releaseAsset("linux", "x64")?.url]);
    const binary = `${system.paths.install}/${PINNED_RELEASE.version}/cli-proxy-api`;
    expect(JSON.parse(system.files.get(system.paths.settings) ?? "").binary).toBe(binary);
    // The tarball goes once unpacked.
    expect([...system.files.keys()].some((file) => file.endsWith(".tar.gz"))).toBe(false);
    const unit = system.files.get("/home/alice/.config/systemd/user/teleclaude-proxy.service");
    expect(unit).toContain(`ExecStart=${binary} -config ${system.paths.config}`);
  });

  it("installs nothing from a tarball whose checksum doesn't match", async () => {
    const system = fakeProxySystem("linux", { sum: "0".repeat(64) });
    expect(await installProxy(system.deps, false)).toBe(false);
    expect(system.errors.join("\n")).toContain("doesn't match its pinned checksum");
    expect(system.ran.some((line) => line.startsWith("tar"))).toBe(false);
    expect(system.files.has(system.paths.settings)).toBe(false);
  });

  it("changes nothing on a dry run", async () => {
    const system = fakeProxySystem("linux");
    expect(await installProxy(system.deps, true)).toBe(true);
    expect(system.downloads).toEqual([]);
    expect(system.files.size).toBe(0);
    expect(system.output()).toContain("would download");
  });

  it("fails when the service starts but nothing answers", async () => {
    const system = fakeProxySystem("linux", { up: false });
    expect(await installProxy(system.deps, false)).toBe(false);
    expect(system.errors.join("\n")).toContain("nothing answers");
  });
});

describe("the sign-in", () => {
  it("tells the URL and the code, then succeeds", async () => {
    const { paths } = fakeProxySystem("linux");
    const system = fakeProxySystem("linux", {
      files: { [paths.settings]: settingsFile("/x/cli-proxy-api") },
      loginLines: LOGIN_OK,
    });
    const codes: string[] = [];
    expect(
      await signInCodex(system.deps, { onCode: (url, code) => codes.push(`${url} ${code}`) }),
    ).toEqual({ ok: true });
    expect(codes).toEqual(["https://auth.openai.com/codex/device 29OY-AC5T8"]);
  });

  it("fails without an installed proxy, or when the sign-in ends badly", async () => {
    const bare = fakeProxySystem("linux");
    expect(await signInCodex(bare.deps, { onCode: () => {} })).toMatchObject({ ok: false });
    const { paths } = bare;
    const failed = fakeProxySystem("linux", {
      files: { [paths.settings]: settingsFile("/x/cli-proxy-api") },
      loginLines: ["Codex device URL: https://u", "Codex device code: AB-CD", "error: expired"],
      loginExit: 1,
    });
    expect(await signInCodex(failed.deps, { onCode: () => {} })).toEqual({
      ok: false,
      why: "the sign-in ended (exit 1): error: expired",
    });
  });

  it("on the terminal, warns and goes on when it fails", async () => {
    const { paths } = fakeProxySystem("linux");
    const system = fakeProxySystem("linux", {
      files: { [paths.settings]: settingsFile("/x/cli-proxy-api") },
      loginExit: 1,
    });
    expect(await loginOnTerminal(system.deps)).toBe(false);
    expect(system.errors.join("\n")).toContain("will ask you to sign in through Telegram");
    // Already signed in: nothing to do.
    const signed = fakeProxySystem("linux", {
      files: { [`${paths.auth}/codex-a-plus.json`]: "{}" },
    });
    expect(await loginOnTerminal(signed.deps)).toBe(true);
    // No terminal: no sign-in that nobody can see; the session asks through Telegram.
    let logins = 0;
    const headless = fakeProxySystem("linux", {
      files: { [paths.settings]: settingsFile("/x/cli-proxy-api") },
      terminal: false,
    });
    headless.deps.login = async () => {
      logins += 1;
      return 0;
    };
    expect(await loginOnTerminal(headless.deps)).toBe(false);
    expect(logins).toBe(0);
    expect(headless.errors.join("\n")).toContain("no terminal here");
  });
});

describe("restarting the proxy's service (a stale refusal)", () => {
  it("restarts it with the service manager and waits for it to answer", async () => {
    const linux = fakeProxySystem("linux");
    linux.files.set(linux.paths.settings, settingsFile("/x/cli-proxy-api"));
    expect(await restartProxyService(linux.deps)).toEqual({ ok: true });
    expect(linux.ran).toEqual(["systemctl --user restart teleclaude-proxy.service"]);
    const mac = fakeProxySystem("darwin");
    mac.files.set(mac.paths.settings, settingsFile("/x/cli-proxy-api"));
    expect(await restartProxyService(mac.deps)).toEqual({ ok: true });
    expect(mac.ran).toEqual(["launchctl kickstart -k gui/501/com.teleclaude.proxy"]);
  });

  it("says why when it isn't installed, the restart fails, or it doesn't answer", async () => {
    expect(await restartProxyService(fakeProxySystem("linux").deps)).toEqual({
      ok: false,
      why: "the proxy isn't installed",
    });
    const down = fakeProxySystem("linux", { up: false });
    down.files.set(down.paths.settings, settingsFile("/x/cli-proxy-api"));
    expect(await restartProxyService(down.deps)).toEqual({
      ok: false,
      why: "restarted, but ECONNREFUSED",
    });
    const failing = fakeProxySystem("linux");
    failing.files.set(failing.paths.settings, settingsFile("/x/cli-proxy-api"));
    failing.deps.run = async () => ({ code: 5, stdout: "", stderr: "Unit not found.\nmore" });
    expect(await restartProxyService(failing.deps)).toEqual({
      ok: false,
      why: "Unit not found.",
    });
  });
});

describe("the proxy's health", () => {
  it("tells not installed, down, signed out and ready apart", async () => {
    const { paths } = fakeProxySystem("linux");
    const settings = { [paths.settings]: settingsFile("/x/cli-proxy-api") };
    expect(await proxyHealth(fakeProxySystem("linux").deps, paths)).toEqual({
      state: "not-installed",
    });
    expect(
      await proxyHealth(fakeProxySystem("linux", { files: settings, up: false }).deps, paths),
    ).toEqual({
      state: "down",
      why: "ECONNREFUSED",
    });
    expect(await proxyHealth(fakeProxySystem("linux", { files: settings }).deps, paths)).toEqual({
      state: "signed-out",
    });
    expect(
      await proxyHealth(
        fakeProxySystem("linux", {
          files: { ...settings, [`${paths.auth}/codex-a-plus.json`]: "{}" },
        }).deps,
        paths,
      ),
    ).toEqual({ state: "ready" });
  });
});

describe("teleclaude proxy's arguments", () => {
  it("takes its actions, and --dry-run for install and uninstall", () => {
    expect(parseArgs(["proxy", "install"])).toEqual({
      kind: "proxy",
      action: "install",
      dryRun: false,
    });
    expect(parseArgs(["proxy", "uninstall", "--dry-run"])).toEqual({
      kind: "proxy",
      action: "uninstall",
      dryRun: true,
    });
    expect(parseArgs(["proxy", "login", "--dry-run"]).kind).toBe("error");
    expect(parseArgs(["proxy"])).toMatchObject({ kind: "error", usage: PROXY_USAGE });
    expect(parseArgs(["proxy", "--help"])).toEqual({ kind: "help", usage: PROXY_USAGE });
    expect(parseArgs(["run", "--codex"])).toMatchObject({ kind: "run", run: { codex: true } });
  });
});

describe("signing in through the owner's chat", () => {
  function fakeChat(health: ProxyHealth[], signIn: { ok: true } | { ok: false; why: string }) {
    const sent: { text: string; buttons?: unknown }[] = [];
    let signIns = 0;
    const codex = new CodexSignIn({
      health: async () => health.shift() ?? { state: "ready" },
      signIn: async (onCode) => {
        signIns += 1;
        onCode("https://auth.openai.com/codex/device", "AB12-CD34");
        return signIn;
      },
      send: async (text, options) => {
        sent.push({ text, ...(options.buttons !== undefined && { buttons: options.buttons }) });
      },
      log: () => {},
    });
    return { codex, sent, signIns: () => signIns };
  }

  it("says nothing when the proxy is ready", async () => {
    const chat = fakeChat([{ state: "ready" }], { ok: true });
    await chat.codex.check();
    expect(chat.sent).toEqual([]);
  });

  it("sends the code when the proxy is signed out, then the success", async () => {
    const chat = fakeChat([{ state: "signed-out" }], { ok: true });
    await chat.codex.check();
    expect(chat.sent.map((message) => message.text)).toEqual([
      expect.stringMatching(/enter the code `AB12-CD34`\n.*device code sign-in.*off by default/),
      "✓ Codex proxy signed in to ChatGPT.",
    ]);
  });

  it("warns with a button when the sign-in fails, and tries again on its press only", async () => {
    const chat = fakeChat([{ state: "signed-out" }, { state: "signed-out" }], {
      ok: false,
      why: "expired",
    });
    await chat.codex.check();
    const warning = chat.sent.at(-1);
    expect(warning?.text).toContain("didn't complete: expired");
    expect(warning?.buttons).toEqual([[{ text: "Try again", label: "codex:1:retry" }]]);
    expect(chat.codex.onPress("stall:1:kill")).toBe(false);
    // An earlier message's button is taken, but does nothing.
    expect(chat.codex.onPress("codex:0:retry")).toBe(true);
    expect(chat.signIns()).toBe(1);
    expect(chat.codex.onPress("codex:1:retry")).toBe(true);
    await new Promise((resolve) => setImmediate(resolve));
    expect(chat.signIns()).toBe(2);
  });

  it("warns when the proxy is missing or down, without signing in", async () => {
    const chat = fakeChat([{ state: "not-installed" }, { state: "down", why: "ECONNREFUSED" }], {
      ok: true,
    });
    await chat.codex.check();
    await chat.codex.check();
    expect(chat.sent.map((message) => message.text)).toEqual([
      expect.stringContaining("isn't installed"),
      expect.stringContaining("doesn't answer (ECONNREFUSED)"),
    ]);
    expect(chat.signIns()).toBe(0);
  });
});
