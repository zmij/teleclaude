import { describe, expect, it } from "vitest";
import { switchboardEnv } from "./switchboard-env.js";

describe("the switchboard's environment", () => {
  const parent: NodeJS.ProcessEnv = {
    PATH: "/usr/bin",
    HOME: "/home/u",
    USER: "u",
    LANG: "en_US.UTF-8",
    LC_ALL: "C.UTF-8",
    TMPDIR: "/tmp/u",
    XDG_RUNTIME_DIR: "/run/user/1000",
    XDG_CONFIG_HOME: "/home/u/.config",
    DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus",
    TELECLAUDE_BOT: "b",
    TELECLAUDE_LOG_LEVEL: "debug",
    TELECLAUDE_DETACHED: "1",
    OTEL_SERVICE_NAME: "svc",
    OTEL_RESOURCE_ATTRIBUTES: "a=b",
    HTTPS_PROXY: "http://proxy:3128",
    PIP_INDEX_URL: "https://pypi.example/simple",
    HF_HOME: "/home/u/.cache/hf",
    HF_TOKEN: "hf_secret",
    CLAUDE_CODE_MESSAGING_TOKEN: "session-secret",
    CLAUDE_CODE_SESSION_ID: "abc",
    CLAUDECODE: "1",
    ANTHROPIC_API_KEY: "sk-secret",
    GH_TOKEN: "ghs_secret",
    DISPLAY: ":0",
    SSH_AUTH_SOCK: "/tmp/agent",
  };

  it("keeps what the switchboard and its tools need", () => {
    const env = switchboardEnv(parent);
    for (const name of [
      "PATH",
      "HOME",
      "USER",
      "LANG",
      "LC_ALL",
      "TMPDIR",
      "XDG_RUNTIME_DIR",
      "XDG_CONFIG_HOME",
      "DBUS_SESSION_BUS_ADDRESS",
      "TELECLAUDE_BOT",
      "TELECLAUDE_LOG_LEVEL",
      "OTEL_SERVICE_NAME",
      "OTEL_RESOURCE_ATTRIBUTES",
      "HTTPS_PROXY",
      "PIP_INDEX_URL",
      "HF_HOME",
    ]) {
      expect(env[name], name).toBe(parent[name]);
    }
  });

  it("drops the session's tokens and everything else", () => {
    const env = switchboardEnv(parent);
    for (const name of [
      "CLAUDE_CODE_MESSAGING_TOKEN",
      "CLAUDE_CODE_SESSION_ID",
      "CLAUDECODE",
      "ANTHROPIC_API_KEY",
      "GH_TOKEN",
      "HF_TOKEN",
      "TELECLAUDE_DETACHED",
      "DISPLAY",
      "SSH_AUTH_SOCK",
    ]) {
      expect(env[name], name).toBeUndefined();
    }
  });
});
