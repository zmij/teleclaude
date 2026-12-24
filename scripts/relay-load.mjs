// The app rooms' relay load test (docs/design/app-rooms.md#the-load-test), on loopback: bundles
// test/load/relay-server.ts and test/load/relay-load.ts and runs them. Not run in CI. Options go
// to the driver: --groups=1,5,20,50 --sizes=64,512,4096 --rate=30 --seconds=20 --json=<file>.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { build } from "esbuild";

const dir = mkdtempSync(path.join(tmpdir(), "relay-load-"));
try {
  await build({
    entryPoints: {
      "relay-server": "test/load/relay-server.ts",
      "relay-load": "test/load/relay-load.ts",
    },
    outdir: dir,
    outExtension: { ".js": ".mjs" },
    bundle: true,
    platform: "node",
    target: "node24",
    format: "esm",
    logLevel: "warning",
  });
  const result = spawnSync(
    process.execPath,
    [
      path.join(dir, "relay-load.mjs"),
      `--server=${path.join(dir, "relay-server.mjs")}`,
      ...process.argv.slice(2),
    ],
    { stdio: "inherit" },
  );
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
