import { describe, expect, it } from "vitest";
import { Secret } from "../shared/config.js";
import { type LaunchInput, launchArgs, launchSettings, modelOf } from "./launch.js";

describe("launchArgs", () => {
  it("keeps the config's and the command line's arguments without a model of its own", () => {
    expect(launchArgs(["--model", "opus", "--add-dir", "/x"], ["--debug"], undefined)).toEqual({
      configArgs: ["--model", "opus", "--add-dir", "/x"],
      extraArgs: ["--debug"],
    });
  });

  it("replaces their --model with its own", () => {
    expect(
      launchArgs(["--model", "opus", "--add-dir", "/x"], ["--model=haiku", "--debug"], "sonnet"),
    ).toEqual({
      configArgs: ["--add-dir", "/x", "--model", "sonnet"],
      extraArgs: ["--debug"],
    });
  });
});

describe("modelOf", () => {
  it("reads claude's --model, the last one winning", () => {
    expect(modelOf(["--add-dir", "/x"])).toBeUndefined();
    expect(modelOf(["--model", "opus", "--add-dir", "/x"])).toBe("opus");
    expect(modelOf(["--model", "opus", "--model=haiku"])).toBe("haiku");
  });
});

describe("launchSettings", () => {
  const input = (over: Partial<LaunchInput>): LaunchInput => ({
    plan: { provider: "anthropic" },
    configArgs: ["--model", "opus"],
    extraArgs: [],
    env: { TELECLAUDE_CAPABILITIES: "gpu" },
    ...over,
  });

  it("takes the session's environment and its own variables over it", async () => {
    const settings = await launchSettings(
      input({
        plan: { provider: "anthropic", model: "sonnet" },
        own: { TELECLAUDE_SPAWN_ID: "x" },
      }),
    );
    expect(settings.env).toEqual({ TELECLAUDE_CAPABILITIES: "gpu", TELECLAUDE_SPAWN_ID: "x" });
    expect(settings.configArgs).toEqual(["--model", "sonnet"]);
    expect(settings.fresh).toBeUndefined();
    // Who answers, to name it in API errors.
    expect(settings.provider).toBe("anthropic");
  });

  it("always sets an environment", async () => {
    const settings = await launchSettings(input({}));
    expect(settings.env).toEqual({ TELECLAUDE_CAPABILITIES: "gpu" });
    const { env: _, ...bare } = input({});
    const none = await launchSettings(bare);
    expect(none.env).toEqual({});
  });

  it("asks for credentials when the session runs on a plan", async () => {
    let asked = 0;
    const credentials = async () => {
      asked += 1;
      return { plan: "sfp", secretEnv: { CLAUDE_CODE_OAUTH_TOKEN: new Secret("fake") } };
    };
    const on = await launchSettings(input({ credentials }));
    expect(on.credentials?.plan).toBe("sfp");
    expect(asked).toBe(1);
    const off = await launchSettings(input({}));
    expect(off.credentials).toBeUndefined();
  });

  it("says a launch without credentials has none", async () => {
    await expect(
      launchSettings(
        input({
          credentials: async () => {
            throw new Error("there is no plan sfp");
          },
        }),
      ),
    ).rejects.toThrow("no credentials: there is no plan sfp");
  });

  it("starts a new conversation when the plan asks", async () => {
    const settings = await launchSettings(input({ plan: { provider: "anthropic", fresh: true } }));
    expect(settings.fresh).toBe(true);
  });
});
