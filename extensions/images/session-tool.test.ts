import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Caller,
  ExtensionSdk,
  ImageResultDelivery,
  ModelCallRequest,
  ToolDefinition,
} from "../../src/extension-sdk/index.js";
import type { ImagesConfig } from "./config.js";
import { ImageJobs } from "./jobs.js";
import { registerSessionTool } from "./session-tool.js";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

describe("the images session tool", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-images-tool-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  function setup() {
    let tool: ToolDefinition | undefined;
    const skills: string[] = [];
    const delivered: { to: Caller; result: ImageResultDelivery }[] = [];
    const requests: ModelCallRequest[] = [];
    const sdk = {
      config: { provider: "codex", permissionTimeoutMs: 300_000 } as ImagesConfig,
      permissions: {
        check: async () => ({ outcome: "allowed", reason: "grant", text: "allowed", for: "Ann" }),
        whom: () => "Ann (@ann, 5)",
      },
      caps: { check: async () => ({ allowed: true }) },
      metering: { images: () => {} },
      log: { info: () => {}, warn: () => {}, error: () => {} },
      models: {
        call: async (request: ModelCallRequest) => {
          requests.push(request);
          return {
            ok: true,
            images: [{ bytes: PNG, mime: "image/png" }],
            model: "gpt-image-2",
            runner: "r1",
            plan: "work",
            source: { runner: "laptop", plan: "work" },
          };
        },
        servers: () => [],
      },
      skills: { add: (text: string) => skills.push(text) },
      tools: {
        register: (definition: ToolDefinition) => {
          tool = definition;
        },
      },
      sessions: {
        imageResult: async (to: Caller, result: ImageResultDelivery) => {
          delivered.push({ to, result });
        },
      },
    } as unknown as ExtensionSdk<ImagesConfig>;
    registerSessionTool(sdk, new ImageJobs({ sdk }));
    const caller: Caller = {
      identity: "id-1",
      name: "artist",
      roles: [],
      maySendTo: () => true,
      files: "paths",
      readFile: async (ref) => {
        if (ref !== "/in/sketch.png") {
          throw new Error("not readable");
        }
        return { bytes: PNG, name: "sketch.png" };
      },
    };
    const call = (input: unknown, by: Caller = caller) => {
      if (tool === undefined) {
        throw new Error("no tool");
      }
      return tool.handle(input, by);
    };
    return { call, tool: () => tool, skills, delivered, requests, caller };
  }

  it("registers generate, whose inputs are files, with its skill", () => {
    const { tool, skills } = setup();
    expect(tool()).toMatchObject({ name: "generate", files: ["inputs"], sandbox: true });
    expect(skills.join("")).toContain("image-result");
  });

  it("returns at once with the job id and whom it is for, and delivers the result later", async () => {
    const { call, delivered, requests, caller } = setup();
    const started = await call({ prompt: "a cat", count: 2, dir });
    expect(started.error).toBeUndefined();
    expect(started.text).toMatch(/^Image job img-[0-9a-f]{12} started, for Ann \(@ann, 5\)\./);
    const job = (started.data as { job: string }).job;
    await vi.waitFor(() => expect(delivered).toHaveLength(1));
    // One call per picture, each given to a runner.
    expect(requests).toEqual([
      { capability: "images.generate", provider: "codex", prompt: "a cat" },
      { capability: "images.generate", provider: "codex", prompt: "a cat" },
    ]);
    expect(delivered[0]?.to).toBe(caller);
    expect(delivered[0]?.result).toMatchObject({
      job,
      outcome: "done",
      dir,
      images: [{ name: `${job}-1.png` }, { name: `${job}-2.png` }],
    });
  });

  it("reads input images through the caller, and refuses what it can't use", async () => {
    const { call, delivered, requests } = setup();
    await call({ prompt: "colour it", inputs: ["/in/sketch.png"], dir });
    await vi.waitFor(() => expect(delivered).toHaveLength(1));
    expect(requests[0]?.inputs).toHaveLength(1);
    expect(await call({ prompt: "x", inputs: ["/in/other.png"], dir })).toMatchObject({
      error: true,
    });
    expect(await call({ prompt: "x", dir: "relative" })).toMatchObject({ error: true });
    expect(await call({ prompt: "x", dir: path.join(dir, "missing") })).toMatchObject({
      error: true,
    });
    expect(await call({ prompt: "x", dir, count: 0 })).toMatchObject({ error: true });
    expect(
      await call(
        { prompt: "x", dir },
        { identity: "", roles: [], outside: true, maySendTo: () => false },
      ),
    ).toMatchObject({ error: true });
  });

  it("serves a sandbox caller with its files as contents: uploaded inputs, a dir it never checks", async () => {
    const { call, delivered, requests } = setup();
    const read: string[] = [];
    const sandbox: Caller = {
      identity: "id-sandbox",
      name: "helper",
      roles: [],
      sandbox: true,
      maySendTo: () => true,
      files: "contents",
      readFile: async (ref) => {
        read.push(ref);
        return { bytes: PNG, name: "sketch.png" };
      },
    };
    // The dir is the sandbox's own: the switchboard never looks into it, nor writes there.
    const theirs = "/workspace/out";
    const started = await call(
      { prompt: "colour it", inputs: ["upload:u1"], dir: theirs },
      sandbox,
    );
    expect(started.error).toBeUndefined();
    expect(started.data).toMatchObject({ dir: theirs });
    await vi.waitFor(() => expect(delivered).toHaveLength(1));
    expect(read).toEqual(["upload:u1"]);
    expect(requests[0]?.inputs).toHaveLength(1);
    // Handed to the host with the caller as it is: files "contents", so a hand-off, not a write.
    expect(delivered[0]?.to).toBe(sandbox);
    expect(delivered[0]?.to.files).toBe("contents");
    expect(delivered[0]?.result).toMatchObject({ outcome: "done", dir: theirs });
  });
});
