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
  const codexEnv = { ANTHROPIC_BASE_URL: "http://127.0.0.1:4000", ANTHROPIC_MODEL: "gpt-5.5" };
  const input = (over: Partial<LaunchInput>): LaunchInput => ({
    plan: { provider: "anthropic" },
    configArgs: ["--model", "opus"],
    extraArgs: [],
    providerEnv: async (provider, model) =>
      provider === "codex"
        ? { ...codexEnv, ANTHROPIC_MODEL: model ?? "default" }
        : { TELECLAUDE_CAPABILITIES: "gpu" },
    ...over,
  });

  it("takes the provider's environment and the session's own variables over it", async () => {
    const settings = await launchSettings(
      input({ plan: { provider: "codex", model: "gpt-5.5" }, own: { TELECLAUDE_SPAWN_ID: "x" } }),
    );
    expect(settings.env).toEqual({ ...codexEnv, TELECLAUDE_SPAWN_ID: "x" });
    expect(settings.configArgs).toEqual(["--model", "gpt-5.5"]);
    expect(settings.fresh).toBeUndefined();
    // Who answers, to name it in API errors.
    expect(settings.provider).toBe("codex");
  });

  it("sets an environment on Anthropic too, so none of the proxy's stays", async () => {
    const settings = await launchSettings(input({}));
    expect(settings.env).toEqual({ TELECLAUDE_CAPABILITIES: "gpu" });
    const none = await launchSettings(input({ providerEnv: async () => undefined }));
    expect(none.env).toEqual({});
  });

  it("asks for credentials on Anthropic only", async () => {
    let asked = 0;
    const credentials = async () => {
      asked += 1;
      return { plan: "sfp", secretEnv: { CLAUDE_CODE_OAUTH_TOKEN: new Secret("fake") } };
    };
    const on = await launchSettings(input({ credentials }));
    expect(on.credentials?.plan).toBe("sfp");
    const codex = await launchSettings(
      input({ plan: { provider: "codex", model: "gpt-5.5" }, credentials }),
    );
    expect(codex.credentials).toBeUndefined();
    expect(asked).toBe(1);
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

  it("passes a provider that can't be used on", async () => {
    await expect(
      launchSettings(
        input({
          plan: { provider: "codex" },
          providerEnv: async () => {
            throw new Error("the Codex proxy isn't installed here");
          },
        }),
      ),
    ).rejects.toThrow("the Codex proxy isn't installed here");
  });

  it("starts a new conversation when the plan asks", async () => {
    const settings = await launchSettings(input({ plan: { provider: "anthropic", fresh: true } }));
    expect(settings.fresh).toBe(true);
  });
});
