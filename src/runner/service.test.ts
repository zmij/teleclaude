import { describe, expect, it } from "vitest";
import { LAUNCHER_MARKER } from "../shared/cli-launcher.js";
import { parseArgs, SERVICE_USAGE } from "./args.js";
import {
  isOurs,
  LAUNCHD_RELOAD,
  launchdPlist,
  type RunResult,
  runnerExitTimeoutSec,
  SERVICE_MARKER,
  type ServiceArgs,
  type ServiceDeps,
  type ServiceSpec,
  service,
  serviceNameOf,
  servicePath,
  stopTimeoutOf,
  systemdUnit,
  systemdWord,
  teleclaudeCommandOf,
  validServiceName,
} from "./service.js";

const HOME = "/home/alice";

const spec: ServiceSpec = {
  name: "myproject",
  description: "teleclaude: myproject (runner)",
  workingDir: "/home/alice/src/my project",
  command: [
    "/home/alice/.local/bin/teleclaude",
    "run",
    "--config",
    "/home/alice/src/my project/.teleclaude.yaml",
  ],
  env: [["PATH", "/home/alice/.local/bin:/usr/bin:/bin"]],
  restart: "always",
};

describe("service names", () => {
  it("takes plain names and refuses the rest", () => {
    expect(validServiceName("tcld-frontdesk.v2")).toBe(true);
    expect(validServiceName("-x")).toBe(false);
    expect(validServiceName("a/b")).toBe(false);
    expect(validServiceName("a b")).toBe(false);
    expect(validServiceName("")).toBe(false);
  });

  it("makes one of a folder's name", () => {
    expect(serviceNameOf("/home/alice/src/my project")).toBe("my-project");
    expect(serviceNameOf("/home/alice/.hidden")).toBe("hidden");
    expect(serviceNameOf("/")).toBe("session");
  });
});

describe("the systemd unit", () => {
  it("runs the command in the folder with PATH, restarting on failure", () => {
    const unit = systemdUnit(spec);
    expect(unit).toContain(SERVICE_MARKER);
    expect(unit).toContain("WorkingDirectory=/home/alice/src/my project\n");
    expect(unit).toContain('Environment="PATH=/home/alice/.local/bin:/usr/bin:/bin"\n');
    expect(unit).toContain(
      'ExecStart=/home/alice/.local/bin/teleclaude run --config "/home/alice/src/my project/.teleclaude.yaml"\n',
    );
    expect(unit).toContain("Restart=on-failure\n");
    expect(unit).toContain("WantedBy=default.target\n");
    expect(unit).toContain(
      "[Unit]\nDescription=teleclaude: myproject (runner)\nX-Teleclaude-Service=myproject\n",
    );
  });

  it("escapes systemd's specifiers, variables and quotes", () => {
    expect(systemdWord("plain/path.yaml")).toBe("plain/path.yaml");
    expect(systemdWord("100%")).toBe('"100%%"');
    expect(systemdWord("$HOME")).toBe('"$$HOME"');
    expect(systemdWord('say "hi"')).toBe('"say \\"hi\\""');
    expect(systemdUnit({ ...spec, env: [["PATH", "/a%b"]] })).toContain('Environment="PATH=/a%%b"');
  });

  it("refuses line breaks", () => {
    expect(() =>
      systemdUnit({ ...spec, command: ["/bin/x", "a\nExecStartPre=/bin/evil"] }),
    ).toThrow(/line breaks/);
  });
});

describe("the launchd plist", () => {
  it("has the shape tested on macOS", () => {
    const plist = launchdPlist({
      ...spec,
      logs: { out: "/Users/alice/Library/Logs/o.log", err: "/Users/alice/Library/Logs/e.log" },
    });
    expect(plist).toContain("<string>com.teleclaude.myproject</string>");
    expect(plist).toContain("<string>/home/alice/src/my project/.teleclaude.yaml</string>");
    expect(plist).toContain("<key>KeepAlive</key>\n  <true/>");
    expect(plist).toContain("<key>RunAtLoad</key>\n  <true/>");
    expect(plist).toContain("<integer>15</integer>");
    expect(plist).toContain("<key>PATH</key>");
    expect(plist).toContain(
      "<key>StandardErrorPath</key>\n  <string>/Users/alice/Library/Logs/e.log</string>",
    );
    expect(plist).toContain(SERVICE_MARKER);
    expect(plist).toContain("<key>TeleclaudeService</key>\n  <true/>");
    // An XML comment can't hold "--".
    expect(/<!--([\s\S]*?)-->/.exec(plist)?.[1]).not.toContain("--");
  });

  it("escapes XML and restarts remote control only on failure", () => {
    const plist = launchdPlist({ ...spec, command: ["/bin/x", "a<b&c"], restart: "on-failure" });
    expect(plist).toContain("<string>a&lt;b&amp;c</string>");
    expect(plist).toContain("<key>SuccessfulExit</key>\n    <false/>");
  });
});

describe("the service's PATH", () => {
  it("is node's and claude's folders, the usual ones that exist, and the system's", () => {
    expect(
      servicePath({
        home: HOME,
        platform: "linux",
        nodeDir: "/home/alice/.local/share/fnm/aliases/default/bin",
        claudeDir: "/home/alice/.local/bin",
        exists: (dir) => dir === "/home/alice/.local/bin",
      }),
    ).toBe(
      "/home/alice/.local/share/fnm/aliases/default/bin:/home/alice/.local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
    );
    expect(
      servicePath({
        home: "/Users/a",
        platform: "darwin",
        nodeDir: "/opt/homebrew/bin",
        claudeDir: "/Users/a/.local/bin",
        exists: () => true,
      }),
    ).toBe("/opt/homebrew/bin:/Users/a/.local/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin");
  });

  it("never keeps per-shell, per-boot or plugin folders", () => {
    expect(
      servicePath({
        home: HOME,
        platform: "linux",
        nodeDir: "/run/user/1000/fnm_multishells/4242_1700000000000/bin",
        claudeDir: "/home/alice/.claude/plugins/cache/x/bin",
        exists: () => false,
      }),
    ).toBe("/usr/bin:/bin:/usr/sbin:/sbin");
    expect(
      servicePath({
        home: "/Users/a",
        platform: "darwin",
        nodeDir: "/var/run/com.apple.security.cryptexd/codex.system/bootstrap/usr/bin",
        claudeDir: "/private/tmp/x",
        exists: () => false,
      }),
    ).toBe("/usr/bin:/bin:/usr/sbin:/sbin");
  });
});

describe("how the service starts teleclaude", () => {
  it("prefers the install-cli launcher", () => {
    expect(
      teleclaudeCommandOf({
        home: HOME,
        script:
          "/home/alice/.claude/plugins/cache/teleclaude/teleclaude/0.1.202/dist/teleclaude.mjs",
        nodePath: "/usr/bin/node",
        launcherText: `#!/bin/sh\n${LAUNCHER_MARKER}\n`,
      }),
    ).toEqual({ ok: true, argv: ["/home/alice/.local/bin/teleclaude"] });
  });

  it("never points into the plugin's versioned folder", () => {
    const result = teleclaudeCommandOf({
      home: HOME,
      script: "/home/alice/.claude/plugins/cache/teleclaude/teleclaude/0.1.202/dist/teleclaude.mjs",
      nodePath: "/usr/bin/node",
      launcherText: "#!/bin/sh\necho someone else's\n",
    });
    expect(result.ok).toBe(false);
    expect(!result.ok && result.message).toMatch(/install-cli/);
  });

  it("runs a checkout's build with node", () => {
    expect(
      teleclaudeCommandOf({
        home: HOME,
        script: "/home/alice/src/teleclaude/dist/teleclaude.mjs",
        nodePath: "/usr/bin/node",
        launcherText: undefined,
      }),
    ).toEqual({
      ok: true,
      argv: ["/usr/bin/node", "/home/alice/src/teleclaude/dist/teleclaude.mjs"],
    });
  });
});

describe("parsing", () => {
  it("reads install's options and claude's arguments", () => {
    expect(
      parseArgs([
        "service",
        "install",
        "--config=cfg/.teleclaude.yaml",
        "--name",
        "front",
        "--dry-run",
        "--",
        "--permission-mode",
        "auto",
      ]),
    ).toEqual({
      kind: "service",
      service: {
        action: "install",
        config: "cfg/.teleclaude.yaml",
        name: "front",
        remoteControl: false,
        dryRun: true,
        extraArgs: ["--permission-mode", "auto"],
      },
    });
  });

  it("reads --path", () => {
    expect(parseArgs(["service", "install", "--config=c", "--path=/a:/b"])).toMatchObject({
      kind: "service",
      service: { path: "/a:/b" },
    });
    expect(parseArgs(["service", "status", "x", "--path=/a"]).kind).toBe("error");
  });

  it("answers --help with the service's own usage, and its errors with it too", () => {
    for (const argv of [
      ["service", "--help"],
      ["service", "-h"],
      ["service", "install", "--help"],
      ["service", "status", "x", "--help"],
    ]) {
      expect(parseArgs(argv)).toEqual({ kind: "help", usage: SERVICE_USAGE });
    }
    // After --, --help is claude's.
    expect(parseArgs(["service", "install", "--config=c", "--", "--help"])).toMatchObject({
      kind: "service",
      service: { extraArgs: ["--help"] },
    });
    expect(parseArgs(["service"])).toMatchObject({ kind: "error", usage: SERVICE_USAGE });
    expect(parseArgs(["service", "install", "--bogus"])).toMatchObject({
      kind: "error",
      usage: SERVICE_USAGE,
    });
  });

  it("needs a name for status, restart and uninstall, and keeps install's options to install", () => {
    expect(parseArgs(["service", "status"]).kind).toBe("error");
    expect(parseArgs(["service", "restart", "x", "--config=y"]).kind).toBe("error");
    expect(parseArgs(["service", "list", "x"]).kind).toBe("error");
    expect(parseArgs(["service", "frobnicate"]).kind).toBe("error");
    expect(parseArgs(["service", "uninstall", "x"])).toMatchObject({
      kind: "service",
      service: { action: "uninstall", name: "x" },
    });
  });
});

/** A fake system: files in a map, commands recorded, answers by command line. */
function fakeSystem(
  platform: NodeJS.Platform,
  options: {
    files?: Record<string, string>;
    answers?: (line: string) => RunResult | undefined;
    config?: { dir?: string };
    /** Folders and files that exist besides the files map. */
    existing?: string[];
  } = {},
) {
  const home = platform === "darwin" ? "/Users/alice" : HOME;
  const files = new Map(Object.entries(options.files ?? {}));
  const ran: string[] = [];
  let out = "";
  const errors: string[] = [];
  const deps: ServiceDeps = {
    platform,
    home,
    uid: 501,
    user: "alice",
    cwd: `${home}/src/proj`,
    readFile: async (file) => files.get(file),
    tailFile: async (file, lines) => files.get(file)?.split("\n").slice(-lines),
    exists: async (file) => files.has(file) || (options.existing ?? []).includes(file),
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
    run: async (program, args) => {
      const line = [program, ...args].join(" ");
      ran.push(line);
      return options.answers?.(line) ?? { code: 0, stdout: "", stderr: "" };
    },
    sleep: async () => {},
    teleclaudeCommand: async () => ({ ok: true, argv: [`${home}/.local/bin/teleclaude`] }),
    claudePath: async () => `${home}/.local/bin/claude`,
    nodeDir: async () => "/usr/bin",
    loadConfig: (file) => {
      if (file.endsWith("missing.yaml")) {
        throw new Error(`--config: there is no ${file}`);
      }
      return options.config ?? {};
    },
    out: (text) => {
      out += text;
    },
    err: (line) => errors.push(line),
  };
  return { deps, files, ran, output: () => out, errors };
}

const install = (more: Partial<ServiceArgs> = {}): ServiceArgs => ({
  action: "install",
  config: "frontdesk/.teleclaude.yaml",
  remoteControl: false,
  dryRun: false,
  extraArgs: [],
  ...more,
});

describe("install on Linux", () => {
  it("names the session with --name too, before claude's arguments", async () => {
    const system = fakeSystem("linux");
    expect(
      await service(install({ name: "qtd-dev", extraArgs: ["--effort", "high"] }), system.deps),
    ).toBe(0);
    const unit = system.files.get(
      `${HOME}/.config/systemd/user/teleclaude-qtd-dev.service`,
    ) as string;
    expect(unit).toContain(
      `ExecStart=${HOME}/.local/bin/teleclaude run --config ${HOME}/src/proj/frontdesk/.teleclaude.yaml --name qtd-dev -- --effort high`,
    );
  });

  it("writes the unit, enables and (re)starts it, and hints at linger", async () => {
    const system = fakeSystem("linux", {
      answers: (line) =>
        line.startsWith("loginctl") ? { code: 0, stdout: "no\n", stderr: "" } : undefined,
    });
    expect(await service(install(), system.deps)).toBe(0);
    const file = `${HOME}/.config/systemd/user/teleclaude-frontdesk.service`;
    const unit = system.files.get(file) as string;
    expect(unit).toContain(`WorkingDirectory=${HOME}/src/proj/frontdesk`);
    expect(unit).toContain(
      `ExecStart=${HOME}/.local/bin/teleclaude run --config ${HOME}/src/proj/frontdesk/.teleclaude.yaml`,
    );
    expect(system.ran).toEqual([
      "systemctl --user daemon-reload",
      "systemctl --user enable teleclaude-frontdesk.service",
      "systemctl --user restart teleclaude-frontdesk.service",
      "loginctl show-user alice -p Linger --value",
    ]);
    expect(system.output()).toContain("sudo loginctl enable-linger alice");
    expect(system.output()).toContain(`files: ${file}`);
    // Node's (/usr/bin here) and claude's folders and the system's; ~/.local/bin doesn't exist.
    expect(unit).toContain(`Environment="PATH=/usr/bin:${HOME}/.local/bin:/bin:/usr/sbin:/sbin"`);
    expect(system.output()).toContain(`PATH: /usr/bin:${HOME}/.local/bin:/bin:/usr/sbin:/sbin`);
  });

  it("adds the usual folders that exist, and takes --path as it is", async () => {
    const system = fakeSystem("linux", { existing: ["/usr/local/bin"] });
    await service(install(), system.deps);
    expect([...system.files.values()][0]).toContain(
      `Environment="PATH=/usr/bin:${HOME}/.local/bin:/usr/local/bin:/bin:/usr/sbin:/sbin"`,
    );
    const given = fakeSystem("linux");
    await service(install({ path: "/opt/node/bin:/usr/bin" }), given.deps);
    expect([...given.files.values()][0]).toContain('Environment="PATH=/opt/node/bin:/usr/bin"\n');
  });

  it("uses the config's dir, --bot and claude's arguments", async () => {
    const system = fakeSystem("linux", { config: { dir: "/srv/work" } });
    await service(
      install({ bot: "my_bot", extraArgs: ["--permission-mode", "auto"] }),
      system.deps,
    );
    const unit = [...system.files.values()][0] as string;
    expect(unit).toContain("WorkingDirectory=/srv/work\n");
    expect(unit).toContain("--bot my_bot -- --permission-mode auto\n");
  });

  it("changes nothing with --dry-run", async () => {
    const system = fakeSystem("linux");
    expect(await service(install({ dryRun: true }), system.deps)).toBe(0);
    expect(system.files.size).toBe(0);
    expect(system.ran).toEqual([]);
    expect(system.output()).toContain("would write");
    expect(system.output()).toContain(
      "would run: systemctl --user enable teleclaude-frontdesk.service",
    );
  });

  it("leaves a unit it didn't write alone, and refuses a bad name or config", async () => {
    const file = `${HOME}/.config/systemd/user/teleclaude-frontdesk.service`;
    const foreign = fakeSystem("linux", { files: { [file]: "[Service]\n" } });
    expect(await service(install(), foreign.deps)).toBe(1);
    expect(foreign.files.get(file)).toBe("[Service]\n");
    expect(foreign.errors.join("\n")).toContain(
      `To remove it by hand: systemctl --user disable --now teleclaude-frontdesk.service; rm ${file}; systemctl --user daemon-reload`,
    );

    const badName = fakeSystem("linux");
    expect(await service(install({ name: "../x" }), badName.deps)).toBe(2);
    expect(badName.files.size).toBe(0);

    const missing = fakeSystem("linux");
    expect(await service(install({ config: "missing.yaml" }), missing.deps)).toBe(2);
    expect(missing.errors.join("\n")).toMatch(/there is no/);
  });

  it("runs claude remote-control with --remote-control", async () => {
    const system = fakeSystem("linux");
    const { config: _config, ...withoutConfig } = install({
      remoteControl: true,
      bot: "my_bot",
      extraArgs: ["--spawn", "worktree"],
    });
    await service(withoutConfig, system.deps);
    const unit = system.files.get(`${HOME}/.config/systemd/user/teleclaude-proj.service`) as string;
    expect(unit).toContain(
      `ExecStart=${HOME}/.local/bin/claude remote-control --name proj --spawn worktree`,
    );
    expect(unit).toContain('Environment="TELECLAUDE_BOT=my_bot"');
    // The session's `service` fact (docs/design/session-metadata.md).
    expect(unit).toContain('Environment="TELECLAUDE_SERVICE=systemd"');
    expect(unit).toContain(`WorkingDirectory=${HOME}/src/proj\n`);
  });
});

describe("install on macOS", () => {
  const plist = "/Users/alice/Library/LaunchAgents/com.teleclaude.frontdesk.plist";

  it("writes the plist and bootstraps it", async () => {
    const system = fakeSystem("darwin", {
      answers: (line) =>
        line.startsWith("launchctl print") ? { code: 113, stdout: "", stderr: "" } : undefined,
    });
    expect(await service(install(), system.deps)).toBe(0);
    expect(system.files.get(plist)).toContain("<string>com.teleclaude.frontdesk</string>");
    expect(system.files.get(plist)).toContain(
      "<string>/Users/alice/Library/Logs/teleclaude-frontdesk.err.log</string>",
    );
    expect(system.ran).toEqual([
      "launchctl print gui/501/com.teleclaude.frontdesk",
      `launchctl bootstrap gui/501 ${plist}`,
      "launchctl kickstart gui/501/com.teleclaude.frontdesk",
    ]);
  });

  it("unloads a loaded agent first, and retries bootstrap while launchd lets go", async () => {
    let bootstraps = 0;
    const system = fakeSystem("darwin", {
      files: { [plist]: `<!-- ${SERVICE_MARKER} -->` },
      answers: (line) => {
        if (line.startsWith("launchctl bootstrap")) {
          bootstraps += 1;
          return bootstraps < 3 ? { code: 5, stdout: "", stderr: "Input/output error" } : undefined;
        }
        return undefined;
      },
    });
    expect(await service(install(), system.deps)).toBe(0);
    expect(system.ran.filter((line) => line.startsWith("launchctl bootout"))).toHaveLength(1);
    expect(bootstraps).toBe(3);
    expect(system.errors).toEqual([]);
    const output = system.output();
    expect(output.match(/running: launchctl bootstrap/g)).toHaveLength(1);
    expect(output).toContain("launchd is still releasing the old agent; retrying (1/4)");
    expect(output).toContain("launchd is still releasing the old agent; retrying (2/4)");
    expect(system.files.get(plist)).toMatch(
      /<key>TELECLAUDE_SERVICE<\/key>\s*<string>launchd<\/string>/,
    );
  });

  it("takes node's folder as found, never a resolved versioned one, and the existing usual ones", async () => {
    const system = fakeSystem("darwin", {
      existing: ["/opt/homebrew/bin", "/Users/alice/.local/bin"],
    });
    system.deps.nodeDir = async () => "/opt/homebrew/bin";
    await service(install(), system.deps);
    expect(system.files.get(plist)).toContain(
      "<key>PATH</key>\n    <string>/opt/homebrew/bin:/Users/alice/.local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>",
    );
  });
});

describe("list, status, restart and uninstall", () => {
  const unitFile = `${HOME}/.config/systemd/user/teleclaude-front.service`;
  const ours = `# ${SERVICE_MARKER}\n[Service]\n`;

  it("lists only the services written here", async () => {
    const system = fakeSystem("linux", {
      files: {
        [unitFile]: ours,
        [`${HOME}/.config/systemd/user/teleclaude-other.service`]: "[Service]\n",
        [`${HOME}/.config/systemd/user/claude-x.service`]: ours,
      },
      answers: (line) =>
        line.includes("is-active") ? { code: 0, stdout: "active\n", stderr: "" } : undefined,
    });
    expect(await service({ ...install(), action: "list" }, system.deps)).toBe(0);
    expect(system.output()).toBe("front: active\n");
  });

  it("restarts gracefully", async () => {
    const linux = fakeSystem("linux", { files: { [unitFile]: ours } });
    await service({ ...install(), action: "restart", name: "front" }, linux.deps);
    expect(linux.ran).toEqual(["systemctl --user restart teleclaude-front.service"]);

    const mac = fakeSystem("darwin", {
      files: { "/Users/alice/Library/LaunchAgents/com.teleclaude.front.plist": ours },
    });
    await service({ ...install(), action: "restart", name: "front" }, mac.deps);
    expect(mac.ran).toEqual(["launchctl kickstart -k gui/501/com.teleclaude.front"]);
  });

  it("uninstalls only its own file", async () => {
    const system = fakeSystem("linux", { files: { [unitFile]: ours } });
    expect(await service({ ...install(), action: "uninstall", name: "front" }, system.deps)).toBe(
      0,
    );
    expect(system.files.has(unitFile)).toBe(false);
    expect(system.ran).toEqual([
      "systemctl --user disable --now teleclaude-front.service",
      "systemctl --user daemon-reload",
    ]);

    const foreign = fakeSystem("linux", { files: { [unitFile]: "[Service]\n" } });
    expect(await service({ ...install(), action: "uninstall", name: "front" }, foreign.deps)).toBe(
      1,
    );
    expect(foreign.files.has(unitFile)).toBe(true);
    expect(foreign.ran).toEqual([]);
  });

  it("uninstalls a hand-edited unit by its X- key, and says the journal keeps the logs", async () => {
    const edited = `[Unit]\nDescription=x\nX-Teleclaude-Service=front\n[Service]\n`;
    const system = fakeSystem("linux", { files: { [unitFile]: edited } });
    expect(await service({ ...install(), action: "uninstall", name: "front" }, system.deps)).toBe(
      0,
    );
    expect(system.files.has(unitFile)).toBe(false);
    expect(system.output()).toContain(
      "its logs stay in the journal: journalctl --user -u teleclaude-front.service",
    );
  });

  it("says which launchd logs uninstall leaves", async () => {
    const plistFile = "/Users/alice/Library/LaunchAgents/com.teleclaude.front.plist";
    const log = "/Users/alice/Library/Logs/teleclaude-front.err.log";
    const system = fakeSystem("darwin", {
      files: { [plistFile]: ours, [log]: "a\n" },
      answers: (line) =>
        line.startsWith("launchctl print") ? { code: 113, stdout: "", stderr: "" } : undefined,
    });
    expect(await service({ ...install(), action: "uninstall", name: "front" }, system.deps)).toBe(
      0,
    );
    expect(system.files.has(plistFile)).toBe(false);
    expect(system.output()).toContain(`its logs stay; delete them if you like: ${log}\n`);
  });

  it("refuses a foreign plist with the way out by hand", async () => {
    const plistFile = "/Users/alice/Library/LaunchAgents/com.teleclaude.front.plist";
    const system = fakeSystem("darwin", { files: { [plistFile]: "<plist/>" } });
    expect(await service({ ...install(), action: "uninstall", name: "front" }, system.deps)).toBe(
      1,
    );
    expect(system.errors.join("\n")).toContain(
      `To remove it by hand: launchctl bootout gui/501/com.teleclaude.front; rm ${plistFile}`,
    );
  });

  it("shows the last log lines in status", async () => {
    const linux = fakeSystem("linux", {
      files: { [unitFile]: ours },
      answers: (line) =>
        line.startsWith("journalctl")
          ? { code: 0, stdout: "Dec 14 linked\nDec 14 turn done\n", stderr: "" }
          : undefined,
    });
    expect(await service({ ...install(), action: "status", name: "front" }, linux.deps)).toBe(0);
    expect(linux.ran).toContain(
      "journalctl --user -u teleclaude-front.service -n 10 --no-pager --quiet",
    );
    expect(linux.output()).toContain("last log lines:\n  Dec 14 linked\n  Dec 14 turn done\n");

    const lines = Array.from({ length: 15 }, (_, i) => `line ${i + 1}`).join("\n");
    const mac = fakeSystem("darwin", {
      files: {
        "/Users/alice/Library/LaunchAgents/com.teleclaude.front.plist": ours,
        "/Users/alice/Library/Logs/teleclaude-front.err.log": lines,
      },
      answers: (line) =>
        line.startsWith("launchctl print")
          ? { code: 0, stdout: "\tstate = running\n", stderr: "" }
          : undefined,
    });
    await service({ ...install(), action: "status", name: "front" }, mac.deps);
    expect(mac.output()).toContain("  line 6\n");
    expect(mac.output()).toContain("  line 15\n");
    expect(mac.output()).not.toContain("  line 5\n");
  });

  it("tells where the logs are", async () => {
    const system = fakeSystem("darwin", {
      files: { "/Users/alice/Library/LaunchAgents/com.teleclaude.front.plist": ours },
      answers: (line) =>
        line.startsWith("launchctl print")
          ? { code: 0, stdout: "\tstate = running\n\tpid = 42\n\truns = 3\n", stderr: "" }
          : undefined,
    });
    expect(await service({ ...install(), action: "status", name: "front" }, system.deps)).toBe(0);
    expect(system.output()).toContain("front: running (pid 42)");
    expect(system.output()).toContain("runs: 3");
    expect(system.output()).toContain("/Users/alice/Library/Logs/teleclaude-front.err.log");
  });

  it("refuses other platforms", async () => {
    const system = fakeSystem("win32");
    expect(await service(install(), system.deps)).toBe(1);
  });
});

describe("whether a file is ours", () => {
  const plist = launchdPlist({ ...spec, logs: { out: "/o", err: "/e" } });

  it("knows its comment, and its marker key after an edit drops the comment", () => {
    expect(isOurs("launchd", "myproject", plist)).toBe(true);
    // PlistBuddy, plutil and Xcode write the plist again without comments.
    const edited = plist.replace(/<!--[\s\S]*?-->\n/, "");
    expect(edited).not.toContain(SERVICE_MARKER);
    expect(isOurs("launchd", "myproject", edited)).toBe(true);
    const unit = systemdUnit(spec).replace(/^#.*\n/, "");
    expect(isOurs("systemd", "myproject", unit)).toBe(true);
  });

  it("knows a plist from before the key by its label and what it runs", () => {
    const old = (label: string, argv: string[]) =>
      `<plist version="1.0">\n<dict>\n\t<key>Label</key>\n\t<string>${label}</string>\n\t<key>ProgramArguments</key>\n\t<array>\n${argv
        .map((word) => `\t\t<string>${word}</string>\n`)
        .join("")}\t</array>\n</dict>\n</plist>\n`;
    expect(
      isOurs(
        "launchd",
        "mac-svc",
        old("com.teleclaude.mac-svc", ["/Users/a/.local/bin/teleclaude", "run", "--config", "/x"]),
      ),
    ).toBe(true);
    expect(
      isOurs(
        "launchd",
        "mac-svc",
        old("com.teleclaude.mac-svc", ["/Users/a/.local/bin/claude", "remote-control"]),
      ),
    ).toBe(true);
    expect(
      isOurs("launchd", "mac-svc", old("com.teleclaude.mac-svc", ["/usr/bin/python3", "x.py"])),
    ).toBe(false);
    expect(
      isOurs(
        "launchd",
        "mac-svc",
        old("com.example.other", ["/Users/a/.local/bin/teleclaude", "run"]),
      ),
    ).toBe(false);
  });
});

describe("install without the Codex proxy", () => {
  it("takes --codex and --no-codex no more, and lets a session be named proxy", async () => {
    expect(parseArgs(["service", "install", "--config=c", "--codex"])).toMatchObject({
      kind: "error",
      message: 'service install: unknown option "--codex"',
    });
    expect(parseArgs(["service", "install", "--config=c", "--no-codex"]).kind).toBe("error");
    const named = fakeSystem("linux");
    expect(await service(install({ name: "proxy" }), named.deps)).toBe(0);
    expect(named.errors).toEqual([]);
  });
});

describe("a bot's switchboard as a service (--switchboard)", () => {
  const unitFile = `${HOME}/.config/systemd/user/teleclaude-switchboard-mybot.service`;
  const plist = "/Users/alice/Library/LaunchAgents/com.teleclaude.switchboard-mybot.plist";
  const switchboard = (more: Partial<ServiceArgs> = {}): ServiceArgs => ({
    action: "install",
    switchboard: true,
    bot: "mybot",
    remoteControl: false,
    dryRun: false,
    extraArgs: [],
    ...more,
  });
  /** fakeSystem with the bots' config and a running switchboard to hand over. */
  const withBots = (system: ReturnType<typeof fakeSystem>) => {
    const handedOver: string[] = [];
    system.deps.switchboardBot = async (name) => {
      if (name === "mybot") {
        return { name, fileKey: "mybot" };
      }
      if (name === "test:tbot") {
        return { name, fileKey: "test.tbot" };
      }
      throw new Error(`no bot "${name}" is configured`);
    };
    system.deps.handOver = async (bot) => {
      handedOver.push(bot);
      system.ran.push(`hand over ${bot}`);
      return `the switchboard of ${bot} that was running stopped`;
    };
    return { ...system, handedOver };
  };

  it("parses --switchboard --bot for install, status, restart and uninstall", () => {
    expect(parseArgs(["service", "install", "--switchboard", "--bot=mybot"])).toEqual({
      kind: "service",
      service: {
        action: "install",
        switchboard: true,
        bot: "mybot",
        remoteControl: false,
        dryRun: false,
        extraArgs: [],
      },
    });
    for (const action of ["status", "restart", "uninstall"]) {
      expect(parseArgs(["service", action, "--bot", "mybot", "--switchboard"])).toMatchObject({
        kind: "service",
        service: { action, switchboard: true, bot: "mybot" },
      });
    }
    expect(parseArgs(["service", "install", "--switchboard"])).toMatchObject({
      kind: "error",
      message: expect.stringContaining("--bot"),
    });
    for (const argv of [
      ["service", "install", "--switchboard", "--bot=b", "--config=c"],
      ["service", "install", "--switchboard", "--bot=b", "--name=n"],
      ["service", "install", "--switchboard", "--bot=b", "--remote-control"],
      ["service", "install", "--switchboard", "--bot=b", "--", "--model", "x"],
      ["service", "status", "x", "--switchboard", "--bot=b"],
      ["service", "list", "--switchboard"],
      // --bot outside install is --switchboard's only.
      ["service", "status", "x", "--bot=b"],
    ]) {
      expect(parseArgs(argv).kind).toBe("error");
    }
  });

  it("parses teleclaude switchboard --bot", () => {
    expect(parseArgs(["switchboard", "--bot", "mybot"])).toEqual({
      kind: "switchboard",
      bot: "mybot",
    });
    expect(parseArgs(["switchboard", "--bot=test:tbot"])).toEqual({
      kind: "switchboard",
      bot: "test:tbot",
    });
    expect(parseArgs(["switchboard"]).kind).toBe("error");
    expect(parseArgs(["switchboard", "--bot"]).kind).toBe("error");
    expect(parseArgs(["switchboard", "--bot=b", "--idle-timeout=5"]).kind).toBe("error");
  });

  it("writes a unit that runs the switchboard through the launcher, restarting it always", async () => {
    const system = withBots(fakeSystem("linux"));
    expect(await service(switchboard(), system.deps)).toBe(0);
    const unit = system.files.get(unitFile) as string;
    expect(unit).toContain(SERVICE_MARKER);
    expect(unit).toContain("X-Teleclaude-Service=switchboard-mybot\n");
    expect(unit).toContain("Description=teleclaude: the switchboard of mybot\n");
    expect(unit).toContain(`ExecStart=${HOME}/.local/bin/teleclaude switchboard --bot mybot\n`);
    expect(unit).toContain(`WorkingDirectory=${HOME}\n`);
    expect(unit).toContain('Environment="TELECLAUDE_SERVICE=systemd"\n');
    expect(unit).toContain(`Environment="PATH=/usr/bin:${HOME}/.local/bin:/bin:/usr/sbin:/sbin"\n`);
    expect(unit).toContain("Restart=always\nRestartSec=5\nKillMode=mixed\n");
    expect(unit).toContain("WantedBy=default.target\n");
    // The running switchboard hands over once the unit is enabled, before it starts.
    expect(system.ran.slice(0, 4)).toEqual([
      "systemctl --user daemon-reload",
      "systemctl --user enable teleclaude-switchboard-mybot.service",
      "hand over mybot",
      "systemctl --user restart teleclaude-switchboard-mybot.service",
    ]);
    expect(system.output()).toContain("sessions start it through the service");
  });

  it("names a test-server bot's service by its file key", async () => {
    const system = withBots(fakeSystem("linux"));
    expect(await service(switchboard({ bot: "test:tbot" }), system.deps)).toBe(0);
    const unit = system.files.get(
      `${HOME}/.config/systemd/user/teleclaude-switchboard-test.tbot.service`,
    ) as string;
    expect(unit).toContain(`ExecStart=${HOME}/.local/bin/teleclaude switchboard --bot test:tbot\n`);
  });

  it("changes nothing with --dry-run, and hands nothing over", async () => {
    const system = withBots(fakeSystem("linux"));
    expect(await service(switchboard({ dryRun: true }), system.deps)).toBe(0);
    expect(system.files.size).toBe(0);
    expect(system.ran).toEqual([]);
    expect(system.handedOver).toEqual([]);
    expect(system.output()).toContain(
      "would ask a switchboard of mybot that runs now to hand over",
    );
  });

  it("refuses a bot that isn't configured, and an install without the launcher", async () => {
    const unknown = withBots(fakeSystem("linux"));
    expect(await service(switchboard({ bot: "nobody" }), unknown.deps)).toBe(2);
    expect(unknown.errors.join("\n")).toContain('no bot "nobody"');
    expect(unknown.files.size).toBe(0);
    const noLauncher = withBots(fakeSystem("linux"));
    noLauncher.deps.teleclaudeCommand = async () => ({ ok: false, message: "run install-cli" });
    expect(await service(switchboard(), noLauncher.deps)).toBe(2);
    expect(noLauncher.files.size).toBe(0);
  });

  it("keeps switchboard- names to switchboards", async () => {
    const system = fakeSystem("linux");
    expect(await service(install({ name: "switchboard-x" }), system.deps)).toBe(2);
    expect(system.errors.join("\n")).toContain("are switchboards'");
  });

  it("writes a launchd agent kept alive, handing over before bootstrap", async () => {
    const system = withBots(
      fakeSystem("darwin", {
        answers: (line) =>
          line.startsWith("launchctl print") ? { code: 113, stdout: "", stderr: "" } : undefined,
      }),
    );
    expect(await service(switchboard(), system.deps)).toBe(0);
    const text = system.files.get(plist) as string;
    expect(text).toContain("<string>com.teleclaude.switchboard-mybot</string>");
    expect(text).toContain(
      "<string>/Users/alice/.local/bin/teleclaude</string>\n    <string>switchboard</string>\n    <string>--bot</string>\n    <string>mybot</string>",
    );
    expect(text).toContain("<key>KeepAlive</key>\n  <true/>");
    expect(text).toContain("<key>ThrottleInterval</key>\n  <integer>5</integer>");
    expect(text).toContain(
      "<string>/Users/alice/Library/Logs/teleclaude-switchboard-mybot.err.log</string>",
    );
    expect(system.ran).toEqual([
      "launchctl print gui/501/com.teleclaude.switchboard-mybot",
      "hand over mybot",
      `launchctl bootstrap gui/501 ${plist}`,
      "launchctl kickstart gui/501/com.teleclaude.switchboard-mybot",
    ]);
  });

  it("is listed, shown, restarted and uninstalled by --switchboard --bot or its name", async () => {
    const installed = withBots(
      fakeSystem("linux", {
        answers: (line) =>
          line.includes("is-active") ? { code: 0, stdout: "active\n", stderr: "" } : undefined,
      }),
    );
    await service(switchboard(), installed.deps);
    installed.ran.length = 0;
    expect(await service({ ...switchboard(), action: "list" }, installed.deps)).toBe(0);
    expect(installed.output()).toContain("switchboard-mybot: active\n");

    installed.ran.length = 0;
    expect(await service({ ...switchboard(), action: "status" }, installed.deps)).toBe(0);
    expect(installed.ran[0]).toBe(
      "systemctl --user status --no-pager --lines=0 teleclaude-switchboard-mybot.service",
    );
    expect(installed.output()).toContain(`file: ${unitFile}`);

    installed.ran.length = 0;
    expect(await service({ ...switchboard(), action: "restart" }, installed.deps)).toBe(0);
    expect(installed.ran).toEqual([
      "systemctl --user restart teleclaude-switchboard-mybot.service",
    ]);

    installed.ran.length = 0;
    expect(
      await service(
        {
          action: "uninstall",
          name: "switchboard-mybot",
          remoteControl: false,
          dryRun: false,
          extraArgs: [],
        },
        installed.deps,
      ),
    ).toBe(0);
    expect(installed.files.has(unitFile)).toBe(false);
    expect(installed.ran).toEqual([
      "systemctl --user disable --now teleclaude-switchboard-mybot.service",
      "systemctl --user daemon-reload",
    ]);
    expect(installed.output()).toContain("sessions start it again when they need it");
  });
});

describe("stopping a runner service", () => {
  const plistFile = "/Users/alice/Library/LaunchAgents/com.teleclaude.frontdesk.plist";
  const unitFile = `${HOME}/.config/systemd/user/teleclaude-frontdesk.service`;

  it("gives the runner its stop timeout, claude's kill grace and a margin", () => {
    // 60 s (the runner's default) + 10 s (claude's grace after it) + 10 s.
    expect(runnerExitTimeoutSec()).toBe(80);
    expect(runnerExitTimeoutSec(300)).toBe(320);
    expect(stopTimeoutOf(["/t", "run", "--config", "c", "--stop-timeout", "120"])).toBe(120);
    expect(stopTimeoutOf(["/t", "run", "--stop-timeout=5"])).toBe(5);
    // After --, it is claude's.
    expect(stopTimeoutOf(["/t", "run", "--", "--stop-timeout", "9"])).toBeUndefined();
  });

  it("writes ExitTimeOut into a runner's plist (launchd kills after 20 s otherwise)", async () => {
    const system = fakeSystem("darwin", {
      answers: (line) =>
        line.startsWith("launchctl print") ? { code: 113, stdout: "", stderr: "" } : undefined,
    });
    expect(await service(install(), system.deps)).toBe(0);
    expect(system.files.get(plistFile)).toContain(
      "<key>ExitTimeOut</key>\n  <integer>80</integer>",
    );
  });

  it("passes --stop-timeout on to the runner and sizes the stop to it", async () => {
    const mac = fakeSystem("darwin", {
      answers: (line) =>
        line.startsWith("launchctl print") ? { code: 113, stdout: "", stderr: "" } : undefined,
    });
    expect(await service(install({ stopTimeout: 300, extraArgs: ["--x"] }), mac.deps)).toBe(0);
    const plist = mac.files.get(plistFile) as string;
    expect(plist).toContain("<key>ExitTimeOut</key>\n  <integer>320</integer>");
    expect(plist).toMatch(
      /<string>--stop-timeout<\/string>\s*<string>300<\/string>\s*<string>--<\/string>/,
    );

    const linux = fakeSystem("linux");
    expect(await service(install({ stopTimeout: 300 }), linux.deps)).toBe(0);
    const unit = linux.files.get(unitFile) as string;
    expect(unit).toContain("--stop-timeout 300\n");
    expect(unit).toContain("TimeoutStopSec=320\n");
  });

  it("sets TimeoutStopSec on a runner's unit, not on remote control's", async () => {
    const runner = fakeSystem("linux");
    expect(await service(install(), runner.deps)).toBe(0);
    expect(runner.files.get(unitFile)).toContain("TimeoutStopSec=80\n");
    const remote = fakeSystem("linux");
    const { config: _config, ...rc } = install({ remoteControl: true, name: "rc" });
    expect(await service(rc, remote.deps)).toBe(0);
    expect(remote.files.get(`${HOME}/.config/systemd/user/teleclaude-rc.service`)).not.toContain(
      "TimeoutStopSec",
    );
    expect(await service({ ...rc, stopTimeout: 5 }, remote.deps)).toBe(2);
    expect(remote.errors.join("\n")).toMatch(/no --stop-timeout/);
  });

  it("parses --stop-timeout for install only", () => {
    expect(parseArgs(["service", "install", "--config=c", "--stop-timeout", "90"])).toMatchObject({
      kind: "service",
      service: { stopTimeout: 90 },
    });
    expect(parseArgs(["service", "install", "--config=c", "--stop-timeout=soon"]).kind).toBe(
      "error",
    );
    expect(parseArgs(["service", "restart", "x", "--stop-timeout=5"]).kind).toBe("error");
    expect(parseArgs(["service", LAUNCHD_RELOAD, "x", "--wait=85"])).toMatchObject({
      kind: "service",
      service: { action: LAUNCHD_RELOAD, name: "x", waitSec: 85 },
    });
    expect(parseArgs(["service", LAUNCHD_RELOAD]).kind).toBe("error");
  });

  it("waits for the old agent to finish its turn before bootstrapping the new one", async () => {
    // The old agent: a runner with launchd's default ExitTimeOut, still stopping for 30 polls.
    const old = launchdPlist({
      ...spec,
      name: "frontdesk",
      logs: { out: "/o", err: "/e" },
    });
    let printsAfterBootout = -1;
    const system = fakeSystem("darwin", {
      files: { [plistFile]: old },
      answers: (line) => {
        if (line.startsWith("launchctl bootout")) {
          printsAfterBootout = 0;
        }
        if (line.startsWith("launchctl print") && printsAfterBootout >= 0) {
          printsAfterBootout += 1;
          return printsAfterBootout > 30 ? { code: 113, stdout: "", stderr: "" } : undefined;
        }
        return undefined;
      },
    });
    expect(await service(install(), system.deps)).toBe(0);
    expect(system.errors).toEqual([]);
    expect(system.ran.filter((line) => line.startsWith("launchctl bootstrap"))).toHaveLength(1);
    // Waited past launchd's 20 s: up to the runner's 80 s and launchd's release.
    expect(system.output()).toContain(
      "waiting for the old agent to stop (it lets its current turn finish; up to 85 s)",
    );
    expect(system.output()).not.toContain("still loaded");
    const bootout = system.ran.indexOf("launchctl bootout gui/501/com.teleclaude.frontdesk");
    const bootstrap = system.ran.findIndex((line) => line.startsWith("launchctl bootstrap"));
    expect(system.ran.slice(bootout + 1, bootstrap)).toHaveLength(31);
  });

  it("gives up waiting at the old agent's limit and tries to load the new one", async () => {
    const system = fakeSystem("darwin", {
      files: { [plistFile]: `<!-- ${SERVICE_MARKER} -->` },
    });
    expect(await service(install(), system.deps)).toBe(0);
    expect(system.output()).toContain(
      "the old agent is still loaded after 25 s; loading the new one anyway",
    );
    expect(system.ran.filter((line) => line.startsWith("launchctl bootstrap"))).toHaveLength(1);
  });

  it("hands the reload to a detached process when it runs inside the agent it replaces", async () => {
    const detached: { args: string[]; log: string }[] = [];
    const system = fakeSystem("darwin", {
      files: { [plistFile]: launchdPlist({ ...spec, name: "frontdesk" }) },
    });
    system.deps.launchdJob = "com.teleclaude.frontdesk";
    system.deps.detach = async (args, log) => {
      detached.push({ args, log });
    };
    expect(await service(install(), system.deps)).toBe(0);
    // Nothing of launchctl here: the bootout would end this process before the bootstrap.
    expect(system.ran).toEqual([]);
    expect(detached).toEqual([
      {
        args: ["service", LAUNCHD_RELOAD, "frontdesk", "--wait=85"],
        log: "/Users/alice/Library/Logs/teleclaude-frontdesk.err.log",
      },
    ]);
    expect(system.files.get(plistFile)).toContain("<key>ExitTimeOut</key>");
    expect(system.output()).toContain("a detached process reloads it instead");
    expect(system.output()).toContain("/Users/alice/Library/Logs/teleclaude-frontdesk.err.log");
  });

  it("reloads in place inside another agent", async () => {
    const detached: string[][] = [];
    const system = fakeSystem("darwin", {
      answers: (line) =>
        line.startsWith("launchctl print") ? { code: 113, stdout: "", stderr: "" } : undefined,
    });
    system.deps.launchdJob = "com.teleclaude.other";
    system.deps.detach = async (args) => {
      detached.push(args);
    };
    expect(await service(install(), system.deps)).toBe(0);
    expect(detached).toEqual([]);
    expect(system.ran).toContain(`launchctl bootstrap gui/501 ${plistFile}`);
  });

  it("launchd-reload unloads, waits, loads and starts the installed agent", async () => {
    let gone = false;
    const system = fakeSystem("darwin", {
      files: { [plistFile]: launchdPlist({ ...spec, name: "frontdesk" }) },
      answers: (line) => {
        if (line.startsWith("launchctl bootout")) {
          gone = true;
          return undefined;
        }
        return line.startsWith("launchctl print") && gone
          ? { code: 113, stdout: "", stderr: "" }
          : undefined;
      },
    });
    const reload: ServiceArgs = {
      action: LAUNCHD_RELOAD,
      name: "frontdesk",
      waitSec: 85,
      remoteControl: false,
      dryRun: false,
      extraArgs: [],
    };
    expect(await service(reload, system.deps)).toBe(0);
    expect(system.ran).toEqual([
      "launchctl print gui/501/com.teleclaude.frontdesk",
      "launchctl bootout gui/501/com.teleclaude.frontdesk",
      "launchctl print gui/501/com.teleclaude.frontdesk",
      `launchctl bootstrap gui/501 ${plistFile}`,
      "launchctl kickstart gui/501/com.teleclaude.frontdesk",
    ]);
    expect(system.output()).toMatch(/Z teleclaude service: reloaded frontdesk\n/);
    expect(await service({ ...reload, name: "nope" }, system.deps)).toBe(1);
  });
});
