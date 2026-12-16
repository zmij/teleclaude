import { describe, expect, it } from "vitest";
import {
  allowed,
  ClaudeModelSource,
  claudeModelsOf,
  globMatch,
  ModelCatalog,
  type ModelSource,
  openAiModelsOf,
  type ProviderModels,
  proxyModelSource,
} from "./models.js";

function source(
  name: string,
  options: {
    available?: { ok: true } | { ok: false; reason: string };
    models?: string[] | Error;
    fallback?: string[];
  },
): ModelSource & { asked: number } {
  const made = {
    name,
    asked: 0,
    fallback: options.fallback ?? [],
    available: async () => options.available ?? { ok: true as const },
    models: async () => {
      made.asked++;
      if (options.models instanceof Error) {
        throw options.models;
      }
      return options.models ?? [];
    },
  };
  return made;
}

describe("globMatch", () => {
  it("takes * and ? over the whole name, case-sensitively", () => {
    expect(globMatch("claude-*", "claude-opus-4")).toBe(true);
    expect(globMatch("*haiku*", "claude-haiku-4-5")).toBe(true);
    expect(globMatch("gpt-?", "gpt-6")).toBe(true);
    expect(globMatch("gpt-?", "gpt-62")).toBe(false);
    expect(globMatch("opus", "opus-x")).toBe(false);
    expect(globMatch("Opus", "opus")).toBe(false);
    // Regular-expression characters are literal.
    expect(globMatch("a.b", "axb")).toBe(false);
    expect(globMatch("opus[1m]", "opus[1m]")).toBe(true);
  });
});

describe("allowed", () => {
  it("lets everything through without a filter", () => {
    expect(allowed(undefined, "opus")).toBe(true);
    expect(allowed({}, "opus")).toBe(true);
  });

  it("limits to allow, takes deny out, and deny wins", () => {
    const filter = { allow: ["claude-*", "sonnet"], deny: ["*haiku*", "sonnet"] };
    expect(allowed(filter, "claude-opus-4")).toBe(true);
    expect(allowed(filter, "claude-haiku-4-5")).toBe(false);
    expect(allowed(filter, "sonnet")).toBe(false);
    expect(allowed(filter, "opus")).toBe(false);
    expect(allowed({ deny: ["haiku"] }, "opus")).toBe(true);
    expect(allowed({ allow: [] }, "opus")).toBe(false);
  });
});

describe("claudeModelsOf", () => {
  it("takes the initialize answer's models, without default", () => {
    const record = {
      type: "control_response",
      response: {
        subtype: "success",
        request_id: "x",
        response: {
          commands: [],
          models: [
            { value: "default", displayName: "Default" },
            { value: "opus", resolvedModel: "claude-opus-4-7" },
            { value: "haiku", resolvedModel: "claude-haiku-4-5-20251001" },
            { value: "claude-haiku-4-5-20251001", resolvedModel: "claude-haiku-4-5-20251001" },
            { value: "bad name!" },
            null,
          ],
        },
      },
    };
    expect(claudeModelsOf(record)).toEqual([
      "opus",
      "claude-opus-4-7",
      "haiku",
      "claude-haiku-4-5-20251001",
    ]);
  });

  it("is undefined when the answer has none", () => {
    expect(claudeModelsOf({ response: { subtype: "success", response: {} } })).toBeUndefined();
    expect(claudeModelsOf({ response: { subtype: "error" } })).toBeUndefined();
    expect(claudeModelsOf({})).toBeUndefined();
  });
});

describe("openAiModelsOf", () => {
  it("takes the ids, valid ones once, bounded", () => {
    expect(
      openAiModelsOf({ data: [{ id: "gpt-6" }, { id: "gpt-6" }, { id: 3 }, {}, { id: "a b" }] }),
    ).toEqual(["gpt-6"]);
    const many = { data: Array.from({ length: 100 }, (_, i) => ({ id: `m-${i}` })) };
    expect(openAiModelsOf(many)).toHaveLength(64);
  });

  it("refuses another shape", () => {
    expect(() => openAiModelsOf({ models: [] })).toThrow("not {data");
    expect(() => openAiModelsOf(null)).toThrow();
  });
});

describe("ClaudeModelSource", () => {
  it("throws until a session reported, and tells whether a report changed the list", async () => {
    const claude = new ClaudeModelSource();
    expect(await claude.available()).toEqual({ ok: true });
    await expect(claude.models()).rejects.toThrow("listed Claude's models");
    expect(claude.report(["opus", "sonnet"])).toBe(true);
    expect(claude.report(["opus", "sonnet"])).toBe(false);
    expect(await claude.models()).toEqual(["opus", "sonnet"]);
  });
});

describe("proxyModelSource", () => {
  const settings = async () => ({ port: 8317, key: "tc-fake-key" });

  it("is unavailable, with the reason, unless the proxy is ready", async () => {
    for (const [health, reason] of [
      [{ state: "not-installed" }, "isn't installed"],
      [{ state: "down", why: "ECONNREFUSED" }, "isn't answering (ECONNREFUSED)"],
      [{ state: "signed-out" }, "isn't signed in"],
    ] as const) {
      const codex = proxyModelSource(
        { health: async () => health, settings, get: async () => ({ status: 200, body: {} }) },
        [],
      );
      const available = await codex.available();
      expect(available.ok).toBe(false);
      expect(available.ok ? "" : available.reason).toContain(reason);
    }
  });

  it("reads /v1/models off the proxy with its local key", async () => {
    const asked: Array<{ url: string; headers: Record<string, string> }> = [];
    const codex = proxyModelSource(
      {
        health: async () => ({ state: "ready" }),
        settings,
        get: async (url, headers) => {
          asked.push({ url, headers });
          return { status: 200, body: { object: "list", data: [{ id: "gpt-6.3-astra" }] } };
        },
      },
      ["gpt-6-luna"],
    );
    expect(await codex.available()).toEqual({ ok: true });
    expect(await codex.models()).toEqual(["gpt-6.3-astra"]);
    expect(asked).toEqual([
      { url: "http://127.0.0.1:8317/v1/models", headers: { "x-api-key": "tc-fake-key" } },
    ]);
    expect(codex.fallback).toEqual(["gpt-6-luna"]);
  });

  it("throws on an HTTP error, or without settings", async () => {
    const failing = proxyModelSource(
      {
        health: async () => ({ state: "ready" }),
        settings,
        get: async () => ({ status: 500, body: undefined }),
      },
      [],
    );
    await expect(failing.models()).rejects.toThrow("HTTP 500");
    const unset = proxyModelSource(
      {
        health: async () => ({ state: "ready" }),
        settings: async () => undefined,
        get: async () => ({ status: 200, body: { data: [] } }),
      },
      [],
    );
    await expect(unset.models()).rejects.toThrow("isn't installed");
  });
});

describe("ModelCatalog", () => {
  const quiet = () => {};

  it("starts unchecked, then lists each provider's models, filtered", async () => {
    const changes: ProviderModels[][] = [];
    const catalog = new ModelCatalog({
      sources: [
        source("anthropic", { models: ["opus", "sonnet", "haiku"] }),
        source("codex", { models: ["gpt-6", "gpt-6-mini"] }),
      ],
      filters: new Map([
        ["anthropic", { deny: ["haiku"] }],
        ["codex", { allow: ["gpt-6"] }],
      ]),
      log: quiet,
      onChange: (list) => changes.push(list),
    });
    expect(catalog.list()).toEqual([
      { provider: "anthropic", available: false, reason: "not checked yet", models: [] },
      { provider: "codex", available: false, reason: "not checked yet", models: [] },
    ]);
    await catalog.refresh();
    const expected = [
      { provider: "anthropic", available: true, models: ["opus", "sonnet"] },
      { provider: "codex", available: true, models: ["gpt-6"] },
    ];
    expect(catalog.list()).toEqual(expected);
    expect(changes).toEqual([expected]);
    // Unchanged: not told again.
    await catalog.refresh();
    expect(changes).toHaveLength(1);
  });

  it("falls back to a source's built-in list, marked, when its models can't be had", async () => {
    const logged: string[] = [];
    const catalog = new ModelCatalog({
      sources: [
        source("anthropic", { models: new Error("boom"), fallback: ["opus", "sonnet"] }),
        source("codex", { models: [], fallback: ["gpt-6"] }),
      ],
      filters: new Map(),
      log: (line) => logged.push(line),
    });
    await catalog.refresh();
    expect(catalog.list()).toEqual([
      { provider: "anthropic", available: true, models: ["opus", "sonnet"], fallback: true },
      { provider: "codex", available: true, models: ["gpt-6"], fallback: true },
    ]);
    expect(logged).toEqual(["anthropic's models: boom; offering its built-in list"]);
  });

  it("lists an unavailable provider with its reason, bounded, and asks it nothing more", async () => {
    const codex = source("codex", {
      available: { ok: false, reason: `not signed in ${"x".repeat(300)}` },
      models: ["gpt-6"],
    });
    const catalog = new ModelCatalog({ sources: [codex], filters: new Map(), log: quiet });
    await catalog.refresh();
    const [entry] = catalog.list();
    expect(entry?.available).toBe(false);
    expect(entry?.models).toEqual([]);
    expect(entry?.reason?.length).toBe(200);
    expect(codex.asked).toBe(0);
  });

  it("runs a refresh asked during one once after it", async () => {
    const anthropic = source("anthropic", { models: ["opus"] });
    const catalog = new ModelCatalog({ sources: [anthropic], filters: new Map(), log: quiet });
    const first = catalog.refresh();
    const second = catalog.refresh();
    const third = catalog.refresh();
    await Promise.all([first, second, third]);
    expect(anthropic.asked).toBe(2);
  });

  it("chooses the provider offering a model, the preferred one first", async () => {
    const catalog = new ModelCatalog({
      sources: [
        source("anthropic", { models: ["opus", "shared"] }),
        source("codex", { models: ["gpt-6", "shared"] }),
      ],
      filters: new Map(),
      log: quiet,
    });
    await catalog.refresh();
    expect(catalog.choose("opus", "codex")).toEqual({ provider: "anthropic" });
    expect(catalog.choose("gpt-6", "anthropic")).toEqual({ provider: "codex" });
    expect(catalog.choose("shared", "codex")).toEqual({ provider: "codex" });
    expect(catalog.choose("shared", "anthropic")).toEqual({ provider: "anthropic" });
  });

  it("refuses a model the filters take out, naming the filter", async () => {
    const catalog = new ModelCatalog({
      sources: [source("anthropic", { models: ["opus", "haiku"] })],
      filters: new Map([["anthropic", { deny: ["haiku"] }]]),
      log: quiet,
    });
    await catalog.refresh();
    expect(catalog.choose("haiku", "anthropic")).toEqual({
      error: "the model haiku is filtered out here (spawn.models.anthropic in the wrapper config)",
    });
  });

  it("refuses a model no available provider offers, saying what is offered", async () => {
    const catalog = new ModelCatalog({
      sources: [
        source("anthropic", { models: [], fallback: ["opus"] }),
        source("codex", { available: { ok: false, reason: "the proxy isn't installed" } }),
      ],
      filters: new Map(),
      log: quiet,
    });
    await catalog.refresh();
    expect(catalog.choose("gpt-6", "anthropic")).toEqual({
      error:
        "no available provider here offers the model gpt-6 (anthropic: opus (built-in list); codex: unavailable, the proxy isn't installed)",
    });
    // Before any refresh: nothing is offered yet.
    const fresh = new ModelCatalog({
      sources: [source("anthropic", { models: ["opus"] })],
      filters: new Map(),
      log: quiet,
    });
    expect("error" in fresh.choose("opus", "anthropic")).toBe(true);
  });
});

describe("ModelCatalog.checked", () => {
  it("is true once the sources were asked", async () => {
    const catalog = new ModelCatalog({
      sources: [source("anthropic", { models: ["opus"] })],
      filters: new Map(),
      log: () => {},
    });
    expect(catalog.checked).toBe(false);
    await catalog.refresh();
    expect(catalog.checked).toBe(true);
  });
});
