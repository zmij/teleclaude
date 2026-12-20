import { describe, expect, it } from "vitest";
import { DEFAULT_PERMISSION_TIMEOUT_MS, parseImagesSection } from "./config.js";

const PLACE = { where: "config.yaml: telegram.my_bot.extensions.images" };
const parse = (section: unknown) => parseImagesSection(section, PLACE, ["codex"]);

describe("the images section", () => {
  it("takes the provider, with the defaults", () => {
    expect(parse({ provider: "codex" })).toEqual({
      provider: "codex",
      permissionTimeoutMs: DEFAULT_PERMISSION_TIMEOUT_MS,
    });
  });

  it("takes the model, the prompt's wait and the longest keep", () => {
    expect(
      parse({
        provider: "codex",
        model: "gpt-image-2.5",
        "permission-timeout": "90s",
        "max-keep": "30d",
      }),
    ).toEqual({
      provider: "codex",
      model: "gpt-image-2.5",
      permissionTimeoutMs: 90_000,
      maxKeepMs: 30 * 24 * 60 * 60 * 1000,
    });
    expect(parse({ provider: "codex", "max-keep": "forever" })).not.toHaveProperty("maxKeepMs");
  });

  it("refuses what it can't use, saying where", () => {
    expect(() => parse(true)).toThrow(/extensions\.images must be a map with provider \(codex\)/);
    expect(() => parse({})).toThrow(/\.provider must be one of codex/);
    expect(() => parse({ provider: "dalle" })).toThrow(/\.provider must be one of codex/);
    expect(() => parse({ provider: "codex", model: "two words" })).toThrow(/\.model/);
    expect(() => parse({ provider: "codex", "permission-timeout": "1d" })).toThrow(
      /permission-timeout/,
    );
    expect(() => parse({ provider: "codex", "max-keep": "soon" })).toThrow(/max-keep/);
    expect(() => parse({ provider: "codex", size: "1024x1024" })).toThrow(
      /\.size is not a key here/,
    );
  });
});
