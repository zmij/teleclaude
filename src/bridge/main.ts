// The per-session bridge, spawned by the teleclaude mod for each Claude Code
// session. Writes one JSON value per line to stdout (see BridgeOutput).
//
//   node bridge.mjs --session <id> --label <label> [--project <dir>] [--bot <name>]
import { parseArgs } from "node:util";
import { encode } from "../shared/ndjson.js";
import { connectOrStartSidecar, resolveTarget } from "../shared/sidecar.js";
import { type BridgeOutput, runBridge } from "./bridge.js";

const { values } = parseArgs({
  options: {
    session: { type: "string" },
    label: { type: "string" },
    project: { type: "string" },
    bot: { type: "string" },
  },
});

const emit = (output: BridgeOutput): void => {
  process.stdout.write(encode(output));
};

async function main(): Promise<number> {
  const sessionId = values.session;
  if (!sessionId) {
    emit({ type: "error", message: "bridge: --session is required" });
    return 2;
  }
  const target = await resolveTarget(values.project, values.bot);
  const controller = new AbortController();
  process.once("SIGTERM", () => controller.abort());
  process.once("SIGINT", () => controller.abort());

  // The mod ends the bridge with the session; if the session's process dies
  // without doing so, the bridge is re-parented and notices here.
  const parent = process.ppid;
  setInterval(() => {
    if (process.ppid !== parent) {
      controller.abort();
    }
  }, 2000).unref();

  await runBridge({
    bot: target.bot.name,
    sessionId,
    label: values.label || sessionId,
    connect: () => connectOrStartSidecar(target),
    emit,
    signal: controller.signal,
  });
  return 0;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    emit({ type: "error", message: (error as Error).message });
    process.exit(1);
  },
);
