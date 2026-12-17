// The bundled switchboard must still reach Telegram through grammY. Bundling once renamed the
// abort-controller shim's AbortSignal class (to AbortSignal2) when our own code used the global
// AbortSignal, and node-fetch, which grammY uses, accepts a signal only by its constructor's name:
// every Telegram call failed with "Network request for 'getMe' failed!". This bundles a small entry
// with the real build options and has it call a local stand-in for the Bot API.
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
// @ts-expect-error: a plain .mjs module without types.
import { buildOptions } from "../scripts/build-options.mjs";

const run = promisify(execFile);

describe("the bundle", () => {
  let dir: string;
  const server = createServer((_req, res) => {
    res.setHeader("content-type", "application/json");
    res.end(
      JSON.stringify({
        ok: true,
        result: { id: 1, is_bot: true, first_name: "Fake", username: "fake_bot" },
      }),
    );
  });

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "teleclaude-bundle-"));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  });
  afterAll(async () => {
    server.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("keeps grammY's requests working when our code uses the global AbortSignal", async () => {
    const entry = join(dir, "entry.ts");
    await writeFile(
      entry,
      [
        'import { Api } from "grammy";',
        // The global, as the watch module uses it: this is what made esbuild rename the shim's class.
        "const signal = AbortSignal.timeout(5000);",
        "const api = new Api('123:fake', { apiRoot: process.argv[2] });",
        "const me = await api.getMe();",
        "console.log(signal.aborted ? 'aborted' : me.username);",
      ].join("\n"),
    );
    const { entryPoints: _entries, outdir: _outdir, outExtension: _ext, ...options } = buildOptions;
    const outfile = join(dir, "entry.mjs");
    await build({
      ...options,
      entryPoints: [entry],
      outfile,
      sourcemap: false,
      logLevel: "silent",
      absWorkingDir: process.cwd(),
      nodePaths: [join(process.cwd(), "node_modules")],
    });
    const { port } = server.address() as AddressInfo;
    const { stdout } = await run(process.execPath, [outfile, `http://127.0.0.1:${port}`]);
    expect(stdout.trim()).toBe("fake_bot");
  }, 30_000);
});
