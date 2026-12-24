/**
 * The relay under load (docs/design/app-rooms.md#the-load-test): the
 * switchboard's own WebSocket server and relay on a loopback listener, in a
 * process of its own so its CPU, memory and event-loop delay are measured
 * apart from the clients. Not a test: `node scripts/relay-load.mjs` bundles
 * and runs it.
 *
 * - `/admit?user=&group=`: a ticket, as the app's code would get one;
 * - `/stats`: CPU since the last `/stats?reset=1`, memory, event-loop delay,
 *   the relay's counts and the largest unsent buffer seen;
 * - `/relay`: the WebSocket.
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { DEFAULT_RELAY_LIMITS, type RelayLimits } from "../../src/shared/apps.js";
import { Logger } from "../../src/shared/telemetry/logger.js";
import { Relay } from "../../src/switchboard/relay.js";
import { checkHandshake, handshakeResponse } from "../../src/switchboard/websocket.js";

const limits: RelayLimits = {
  ...DEFAULT_RELAY_LIMITS,
  // The load test measures the relay, not its caps: they are set from what it finds.
  ...(JSON.parse(process.env.RELAY_LIMITS ?? "{}") as Partial<RelayLimits>),
};
const relay = new Relay({
  limits: () => limits,
  events: new Logger({ level: "warn", sinks: [] }),
  alive: async () => true,
});
const delay = monitorEventLoopDelay({ resolution: 10 });
delay.enable();
let cpu = process.cpuUsage();
let since = performance.now();
let maxBuffered = 0;
const sockets = new Set<import("node:stream").Duplex>();
// The largest unsent buffer of any socket, sampled every 20 ms.
setInterval(() => {
  for (const socket of sockets) {
    maxBuffered = Math.max(maxBuffered, socket.writableLength);
  }
}, 20).unref();

const server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://load");
  if (url.pathname === "/admit") {
    const issued = relay.admit({
      app: "load",
      user: Number(url.searchParams.get("user")),
      session: `s${url.searchParams.get("user")}`,
      group: url.searchParams.get("group") ?? "",
    });
    res.end(JSON.stringify(issued));
    return;
  }
  if (url.pathname === "/stats") {
    const used = process.cpuUsage(cpu);
    const wall = performance.now() - since;
    const memory = process.memoryUsage();
    const out = {
      cpuPercent: ((used.user + used.system) / 1000 / wall) * 100,
      rssMiB: memory.rss / 1048576,
      heapMiB: memory.heapUsed / 1048576,
      loopDelayMs: {
        // Past the timer's own 10 ms: how late the loop was.
        p50: Math.max(0, delay.percentile(50) / 1e6 - 10),
        p99: Math.max(0, delay.percentile(99) / 1e6 - 10),
        max: Math.max(0, delay.max / 1e6 - 10),
      },
      maxBufferedBytes: maxBuffered,
      relay: relay.stats(),
    };
    if (url.searchParams.get("reset") === "1") {
      cpu = process.cpuUsage();
      since = performance.now();
      delay.reset();
      maxBuffered = 0;
    }
    res.end(JSON.stringify(out));
    return;
  }
  res.statusCode = 404;
  res.end();
});
server.on("upgrade", (req, socket, head) => {
  const check = checkHandshake(req.method, req.headers);
  if (!check.ok) {
    socket.destroy();
    return;
  }
  sockets.add(socket);
  socket.on("close", () => sockets.delete(socket));
  socket.write(handshakeResponse(check.key));
  relay.accept(socket, head, "load");
});
server.listen(0, "127.0.0.1", () => {
  process.stdout.write(`${(server.address() as AddressInfo).port}\n`);
});
