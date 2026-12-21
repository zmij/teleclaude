import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_TELEMETRY } from "../shared/config.js";
import type { CustodianReply, CustodianRequest } from "../shared/custody.js";
import { configuredTracing } from "../shared/telemetry/configured.js";
import { type SpanRecord, Tracer } from "../shared/telemetry/traces.js";
import {
  budgetTracing,
  sandboxTracer,
  tracedClaudeRun,
  tracedCustodianAsk,
  tracedGit,
} from "./traces.js";

const TRACE_ID = "4bf92f3577b34da6a3ce929d0e0e4736";

function tracing() {
  const spans: SpanRecord[] = [];
  return { spans, tracer: new Tracer({ enabled: true, sink: (span) => spans.push(span) }) };
}

describe("a runner's requests to its custodian", () => {
  it("go in client spans named by their type, their context passed on", async () => {
    const { spans, tracer } = tracing();
    const sent: CustodianRequest[] = [];
    const ask = tracedCustodianAsk(
      () => tracer,
      async (request) => {
        sent.push(request);
        return request.type === "credentials"
          ? { id: request.id, ok: false, error: "plan nosuch: no such plan" }
          : ({
              id: request.id,
              ok: true,
              type: "plans",
              plans: [],
              warnings: [],
            } as CustodianReply);
      },
    );
    await ask({ id: 1, type: "plans" }, true);
    await ask({ id: 2, type: "credentials", plan: "nosuch" }, true);
    expect(spans.map((span) => [span.name, span.kind, span.error, span.attributes])).toEqual([
      [
        "plans",
        "client",
        undefined,
        { "teleclaude.custodian.request": "plans", "teleclaude.outcome": "ok" },
      ],
      [
        "credentials",
        "client",
        "refused",
        {
          "teleclaude.custodian.request": "credentials",
          "teleclaude.plan": "nosuch",
          "teleclaude.outcome": "refused",
          "error.type": "refused",
        },
      ],
    ]);
    expect(sent.map((request) => request.traceparent)).toEqual(
      spans.map((span) => `00-${span.traceId}-${span.spanId}-01`),
    );
    expect(JSON.stringify(spans)).not.toContain("no such plan");
  });

  it("leave a request with its caller's context alone, and fail one with no answer", async () => {
    const { spans, tracer } = tracing();
    const sent: CustodianRequest[] = [];
    const traceparent = `00-${TRACE_ID}-00f067aa0ba902b7-01`;
    const ask = tracedCustodianAsk(
      () => tracer,
      async (request) => {
        sent.push(request);
        if (request.type === "version") {
          throw new Error("the custodian closed the connection");
        }
        return { id: request.id, ok: true, type: "limits", plan: "work" };
      },
    );
    await ask({ id: 1, type: "read-limits", plan: "work", traceparent }, true, true);
    await expect(ask({ id: 2, type: "version" }, true)).rejects.toThrow(/closed/);
    expect(sent[0]).toEqual({ id: 1, type: "read-limits", plan: "work", traceparent });
    expect(spans.map((span) => [span.name, span.error])).toEqual([["version", "no-answer"]]);
  });
});

describe("a sandbox runner's git commands", () => {
  it("go in client spans by their subcommand and exit code, never their arguments", async () => {
    const { spans, tracer } = tracing();
    const git = tracedGit(
      () => tracer,
      async (args: string[]) => ({ code: args.includes("fetch") ? 128 : 0, output: "x" }),
    );
    await git(["-c", "credential.helper=", "-c", "x=y", "clone", "https://github.com/me/x"], {});
    await git(["fetch", "--prune", "origin"], {});
    expect(spans.map((span) => [span.name, span.error, span.attributes])).toEqual([
      [
        "git clone",
        undefined,
        {
          "process.executable.name": "git",
          "teleclaude.git.command": "clone",
          "process.exit.code": 0,
        },
      ],
      [
        "git fetch",
        "exit 128",
        {
          "process.executable.name": "git",
          "teleclaude.git.command": "fetch",
          "process.exit.code": 128,
          "error.type": "exit 128",
        },
      ],
    ]);
    expect(JSON.stringify(spans)).not.toMatch(/github|origin|helper/);
  });
});

describe("a budget poll's claude run", () => {
  it("goes in a client span with its command and a failure's code, never its output", async () => {
    const { spans, tracer } = tracing();
    const run = tracedClaudeRun(tracer, async (args) => {
      if (args.includes("--fail")) {
        throw Object.assign(new Error("secret output sk-123"), { code: "ETIMEDOUT" });
      }
      return "Current session: 12% used";
    });
    expect(await run(["-p", "/usage"], 1000)).toBe("Current session: 12% used");
    await expect(run(["--fail", "-p", "/usage"], 1000)).rejects.toThrow();
    expect(spans.map((span) => [span.name, span.kind, span.error, span.attributes])).toEqual([
      [
        "claude /usage",
        "client",
        undefined,
        {
          "process.executable.name": "claude",
          "teleclaude.command": "/usage",
          "teleclaude.outcome": "ok",
        },
      ],
      [
        "claude /usage",
        "client",
        "ETIMEDOUT",
        {
          "process.executable.name": "claude",
          "teleclaude.command": "/usage",
          "teleclaude.outcome": "failed",
          "error.type": "ETIMEDOUT",
        },
      ],
    ]);
    expect(JSON.stringify(spans)).not.toMatch(/12%|sk-123/);
  });

  it("is left as it is without a tracer", () => {
    expect(budgetTracing(undefined)).toEqual({});
    const { tracer } = tracing();
    const options = budgetTracing(() => tracer);
    expect(typeof options.runClaude).toBe("function");
    expect(typeof options.spawnCodex).toBe("function");
  });
});

describe("a sandbox runner's traces file", () => {
  let dir: string | undefined;
  afterEach(async () => {
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
      dir = undefined;
    }
  });

  const options = (folder: string, extra: { traces?: boolean; includeUserIds?: boolean } = {}) => ({
    telemetry: {
      ...DEFAULT_TELEMETRY,
      dir: folder,
      traces: extra.traces ?? true,
      includeUserIds: extra.includeUserIds ?? false,
    },
    profile: "playground",
    creator: 2001,
    bot: "mybot",
    host: "box",
    user: "me",
    version: "1.2.3",
    pid: 42,
    warn: () => {},
    env: {},
  });

  async function resourceOf(file: string): Promise<Record<string, unknown>> {
    const line = JSON.parse(await readFile(file, "utf8"));
    return Object.fromEntries(
      line.resourceSpans[0].resource.attributes.map(
        (kv: { key: string; value: { stringValue?: string; intValue?: string } }) => [
          kv.key,
          kv.value.stringValue ?? kv.value.intValue,
        ],
      ),
    );
  }

  it("is the runner's, named after its profile and creator, with the profile in its resource", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "sandbox-traces-"));
    const tracer = sandboxTracer(options(dir));
    tracer.start("x").end();
    expect(await readdir(dir)).toEqual(["runner-sandbox-playground-2001.traces.jsonl"]);
    const resource = await resourceOf(
      path.join(dir, "runner-sandbox-playground-2001.traces.jsonl"),
    );
    expect(resource).toMatchObject({
      "service.name": "teleclaude-runner",
      "teleclaude.runner": "sandbox-playground-2001",
      "teleclaude.sandbox.profile": "playground",
      "teleclaude.bot": "mybot",
    });
    // The creator's id only with include-user-ids.
    expect(resource["teleclaude.sandbox.creator"]).toBeUndefined();
  });

  it("names the creator with include-user-ids, and writes nothing with traces off", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "sandbox-traces-"));
    sandboxTracer(options(dir, { includeUserIds: true }))
      .start("x")
      .end();
    const resource = await resourceOf(
      path.join(dir, "runner-sandbox-playground-2001.traces.jsonl"),
    );
    expect(resource["teleclaude.sandbox.creator"]).toBe("2001");
    const off = await mkdtemp(path.join(tmpdir(), "sandbox-traces-"));
    try {
      const tracer = sandboxTracer(options(off, { traces: false }));
      expect(tracer.enabled).toBe(false);
      tracer.start("x").end();
      expect(await readdir(off)).toEqual([]);
    } finally {
      await rm(off, { recursive: true, force: true });
    }
  });
});

describe("configuredTracing", () => {
  let dir: string | undefined;
  afterEach(async () => {
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
      dir = undefined;
    }
  });

  it("takes the named bot's section, else the top-level one; none without a config", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "configured-"));
    const file = path.join(dir, "config.yaml");
    await writeFile(
      file,
      [
        "telemetry:",
        "  traces: true",
        "telegram:",
        "  quiet:",
        '    api-key: "123456:AAfake-token-for-tests-only-0123456789"',
        "    owner-id: 1",
        "    telemetry:",
        "      traces: false",
        "",
      ].join("\n"),
      { mode: 0o600 },
    );
    const warnings: string[] = [];
    const warn = (line: string) => warnings.push(line);
    expect((await configuredTracing("quiet", warn, file))?.traces).not.toBe(true);
    expect((await configuredTracing("other", warn, file))?.traces).toBe(true);
    expect((await configuredTracing(undefined, warn, file))?.traces).toBe(true);
    expect(await configuredTracing(undefined, warn, path.join(dir, "none.yaml"))).toBeUndefined();
    expect(warnings).toEqual([]);
  });
});
