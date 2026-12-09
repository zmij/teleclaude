import { describe, expect, it } from "vitest";
import {
  canUseScope,
  classifyScopeFailure,
  escapeUnitName,
  ownScope,
  type ScopeHost,
  scopeCommand,
  sidecarScopeUnit,
} from "./scope.js";

describe("unit name escaping", () => {
  it("escapes as systemd-escape does", () => {
    expect(escapeUnitName("zmij_r_test_bot")).toBe("zmij_r_test_bot");
    expect(escapeUnitName("test:teleclaudebot")).toBe("test:teleclaudebot");
    expect(escapeUnitName("my-bot")).toBe("my\\x2dbot");
    expect(escapeUnitName("a/b")).toBe("a-b");
    expect(escapeUnitName(".hidden.x")).toBe("\\x2ehidden.x");
    expect(escapeUnitName("a b")).toBe("a\\x20b");
    expect(escapeUnitName("é")).toBe("\\xc3\\xa9");
  });

  it("names a bot's scope", () => {
    expect(sidecarScopeUnit("test:teleclaudebot")).toBe(
      "teleclaude-sidecar-test:teleclaudebot.scope",
    );
    expect(sidecarScopeUnit("my-bot")).toBe("teleclaude-sidecar-my\\x2dbot.scope");
  });
});

describe("when a scope can be used", () => {
  const host = (overrides: Partial<ScopeHost> & { files?: string[] } = {}): ScopeHost => {
    const files = new Set(overrides.files ?? ["/run/systemd/system", "/run/user/1000/bus"]);
    return {
      platform: overrides.platform ?? "linux",
      env: overrides.env ?? { XDG_RUNTIME_DIR: "/run/user/1000" },
      exists: (file) => files.has(file),
    };
  };

  it("needs Linux booted with systemd", () => {
    expect(canUseScope(host())).toBe(true);
    expect(canUseScope(host({ platform: "darwin" }))).toBe(false);
    expect(canUseScope(host({ files: ["/run/user/1000/bus"] }))).toBe(false);
  });

  it("needs a reachable user bus", () => {
    expect(canUseScope(host({ env: {}, files: ["/run/systemd/system"] }))).toBe(false);
    expect(
      canUseScope(
        host({ env: { XDG_RUNTIME_DIR: "/run/user/1000" }, files: ["/run/systemd/system"] }),
      ),
    ).toBe(false);
    expect(
      canUseScope(
        host({
          env: { DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus" },
          files: ["/run/systemd/system"],
        }),
      ),
    ).toBe(true);
  });
});

describe("the scoped command", () => {
  it("runs the sidecar through systemd-run in the named scope", () => {
    expect(
      scopeCommand("teleclaude-sidecar-b.scope", ["/usr/bin/node", "sidecar.mjs", "--bot", "b"]),
    ).toEqual([
      "systemd-run",
      "--user",
      "--scope",
      "--unit=teleclaude-sidecar-b.scope",
      "--collect",
      "--quiet",
      "--",
      "/usr/bin/node",
      "sidecar.mjs",
      "--bot",
      "b",
    ]);
  });
});

describe("classifying a failed scoped start", () => {
  it("recognises an existing scope", () => {
    expect(
      classifyScopeFailure(
        "Failed to start transient scope unit: Unit teleclaude-sidecar-b.scope already exists.\n",
      ),
    ).toBe("exists");
    // As systemd 259 words it.
    expect(
      classifyScopeFailure(
        "Failed to start transient scope unit: Unit teleclaude-sidecar-b.scope was already loaded or has a fragment file.\n",
      ),
    ).toBe("exists");
  });

  it("recognises systemd-run's own failures", () => {
    expect(
      classifyScopeFailure(
        "Failed to connect to user scope bus via local transport: No medium found\n",
      ),
    ).toBe("systemd-run");
    expect(
      classifyScopeFailure("Failed to create bus connection: No such file or directory\n"),
    ).toBe("systemd-run");
    expect(classifyScopeFailure("Failed to start transient scope unit: Access denied\n")).toBe(
      "systemd-run",
    );
    expect(classifyScopeFailure("systemd-run: unrecognized option '--collect'\n")).toBe(
      "systemd-run",
    );
  });

  it("leaves the sidecar's own failures alone", () => {
    expect(
      classifyScopeFailure("config: telegram must configure at least one bot\n"),
    ).toBeUndefined();
    expect(classifyScopeFailure("")).toBeUndefined();
  });
});

describe("the sidecar's own scope", () => {
  it("is read from the cgroup file", () => {
    expect(
      ownScope(
        "0::/user.slice/user-1000.slice/user@1000.service/app.slice/teleclaude-sidecar-b.scope\n",
      ),
    ).toBe("teleclaude-sidecar-b.scope");
    expect(
      ownScope("0::/user.slice/user-1000.slice/user@1000.service/app.slice/claude-tcl.service\n"),
    ).toBeUndefined();
    expect(ownScope("")).toBeUndefined();
  });
});
