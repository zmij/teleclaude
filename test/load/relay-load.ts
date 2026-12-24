/**
 * The relay's load test (docs/design/app-rooms.md#the-load-test), on
 * loopback: groups of two pages (Node.js's own WebSocket client), each
 * sending `rate` messages a second to the other, at a few message sizes and
 * group counts. It measures delivery latency (median, p95, p99), what was
 * lost, the relay process's CPU, memory and event-loop delay, and the time
 * to join. Not a unit test and not run in CI: `node scripts/relay-load.mjs`.
 *
 * Options: --groups=1,5,20,50 --sizes=64,512,4096 --rate=30 --seconds=20
 * --warmup=3 --members=2 --json=<file>. Received counts each delivery (a
 * message to a group of n pages is n-1 deliveries).
 */
import { type ChildProcess, spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

const options = Object.fromEntries(
  process.argv.slice(2).map((arg) => {
    const [key, value] = arg.replace(/^--/, "").split("=");
    return [key, value ?? "true"];
  }),
) as Record<string, string>;
const groupCounts = (options.groups ?? "1,5,20,50").split(",").map(Number);
const sizes = (options.sizes ?? "64,512,4096").split(",").map(Number);
const rate = Number(options.rate ?? 30);
/** Pages per group (2: a duel); each message goes to all the others. */
const members = Number(options.members ?? 2);
const seconds = Number(options.seconds ?? 20);
const warmup = Number(options.warmup ?? 3);
const serverFile = options.server as string;

// High caps while measuring: the caps are what this test is for.
const LOAD_LIMITS = {
  maxMessageBytes: 1024 * 1024,
  rate: 100_000,
  burst: 100_000,
  sendBufferBytes: 64 * 1024 * 1024,
  connectionsPerGroup: 1000,
  socketsPerPerson: 1000,
  groupsPerSocket: 1000,
  admissionsPerMinute: 100_000,
  appBytesPerSecond: 1024 * 1024 * 1024,
  botBytesPerSecond: 1024 * 1024 * 1024,
};

interface Scenario {
  groups: number;
  members: number;
  size: number;
  rate: number;
  sent: number;
  received: number;
  lost: number;
  latencyMs: { p50: number; p95: number; p99: number; max: number };
  joinMs: { p50: number; max: number };
  server: {
    cpuPercent: number;
    rssMiB: number;
    rssIdleMiB: number;
    heapMiB: number;
    loopDelayMs: { p50: number; p99: number; max: number };
    maxBufferedBytes: number;
  };
  clientCpuPercent: number;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) {
    return Number.NaN;
  }
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] as number;
}

async function startServer(): Promise<{ child: ChildProcess; base: string }> {
  const child = spawn(process.execPath, [serverFile], {
    // --caps=defaults: the relay's own defaults, to check they let a game through.
    env: {
      ...process.env,
      RELAY_LIMITS: options.caps === "defaults" ? "{}" : JSON.stringify(LOAD_LIMITS),
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const port = await new Promise<string>((resolve) =>
    createInterface({ input: child.stdout as NodeJS.ReadableStream }).once("line", resolve),
  );
  return { child, base: `127.0.0.1:${port}` };
}

async function stats(
  base: string,
  reset = false,
): Promise<Scenario["server"] & { relay: unknown }> {
  const response = await fetch(`http://${base}/stats${reset ? "?reset=1" : ""}`);
  return (await response.json()) as Scenario["server"] & { relay: unknown };
}

interface Client {
  ws: WebSocket;
  group: string;
}

async function client(base: string, user: number, group: string): Promise<[Client, number]> {
  const started = performance.now();
  const { ticket } = (await (
    await fetch(`http://${base}/admit?user=${user}&group=${group}`)
  ).json()) as { ticket: string };
  const ws = new WebSocket(`ws://${base}/relay`);
  await new Promise<void>((resolve, reject) => {
    ws.onopen = () => resolve();
    ws.onerror = () => reject(new Error("connect failed"));
  });
  await new Promise<void>((resolve) => {
    ws.onmessage = (event) => {
      if (JSON.parse(String(event.data)).t === "admitted") {
        resolve();
      }
    };
    ws.send(JSON.stringify({ t: "admit", ticket }));
  });
  return [{ ws, group }, performance.now() - started];
}

async function run(groups: number, size: number): Promise<Scenario> {
  const { child, base } = await startServer();
  try {
    const idle = await stats(base);
    const clients: Client[] = [];
    const joins: number[] = [];
    for (let g = 0; g < groups; g++) {
      for (let m = 1; m <= members; m++) {
        const user = members * g + m;
        const [made, ms] = await client(base, user, `g${g}`);
        clients.push(made);
        joins.push(ms);
      }
    }
    // The envelope a page sends, padded to `size` bytes.
    const bare = JSON.stringify({
      t: "send",
      group: "g00",
      d: { s: 123456.789, p: "" },
    }).length;
    const pad = "x".repeat(Math.max(0, size - bare));
    let measuring = false;
    let sent = 0;
    let received = 0;
    const latencies: number[] = [];
    for (const each of clients) {
      each.ws.onmessage = (event) => {
        const message = JSON.parse(String(event.data));
        if (message.t !== "msg") {
          return;
        }
        if (message.d.m === true) {
          received += 1;
          latencies.push(performance.now() - message.d.s);
        }
      };
    }
    const timers = clients.map((each, index) =>
      // Spread over the interval, as pages are not in step.
      setTimeout(
        () => {
          const send = () => {
            const m = measuring;
            each.ws.send(
              JSON.stringify({
                t: "send",
                group: each.group,
                d: { s: performance.now(), m, p: pad },
              }),
            );
            if (m) {
              sent += 1;
            }
          };
          timers[index] = setInterval(send, 1000 / rate);
        },
        (index * 1000) / rate / clients.length,
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, warmup * 1000));
    await stats(base, true);
    const cpu = process.cpuUsage();
    const wall = performance.now();
    measuring = true;
    await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
    measuring = false;
    const server = await stats(base);
    const clientCpu = process.cpuUsage(cpu);
    const clientWall = performance.now() - wall;
    for (const timer of timers) {
      clearInterval(timer);
    }
    // Messages still in flight arrive.
    await new Promise((resolve) => setTimeout(resolve, 500));
    for (const each of clients) {
      each.ws.close();
    }
    latencies.sort((a, b) => a - b);
    joins.sort((a, b) => a - b);
    return {
      groups,
      members,
      size,
      rate,
      sent,
      received,
      lost: sent * (members - 1) - received,
      latencyMs: {
        p50: percentile(latencies, 50),
        p95: percentile(latencies, 95),
        p99: percentile(latencies, 99),
        max: latencies.at(-1) ?? Number.NaN,
      },
      joinMs: { p50: percentile(joins, 50), max: joins.at(-1) ?? Number.NaN },
      server: {
        cpuPercent: server.cpuPercent,
        rssMiB: server.rssMiB,
        rssIdleMiB: idle.rssMiB,
        heapMiB: server.heapMiB,
        loopDelayMs: server.loopDelayMs,
        maxBufferedBytes: server.maxBufferedBytes,
      },
      clientCpuPercent: ((clientCpu.user + clientCpu.system) / 1000 / clientWall) * 100,
    };
  } finally {
    child.kill();
  }
}

const results: Scenario[] = [];
const f = (n: number, digits = 2) => n.toFixed(digits);
console.log(
  "groups x pages size rate | deliveries/s delivered lost | latency p50 p95 p99 max (ms) | relay CPU% rss(idle) MiB loop p99 ms maxbuf | join p50/max ms | client CPU%",
);
for (const groups of groupCounts) {
  for (const size of sizes) {
    const result = await run(groups, size);
    results.push(result);
    console.log(
      `${groups}x${members} ${size} ${rate} | ${f(result.received / seconds, 0)} ${result.received} ${result.lost} | ` +
        `${f(result.latencyMs.p50)} ${f(result.latencyMs.p95)} ${f(result.latencyMs.p99)} ${f(result.latencyMs.max)} | ` +
        `${f(result.server.cpuPercent, 1)} ${f(result.server.rssMiB, 0)}(${f(result.server.rssIdleMiB, 0)}) ` +
        `${f(result.server.loopDelayMs.p99)} ${result.server.maxBufferedBytes} | ` +
        `${f(result.joinMs.p50, 1)}/${f(result.joinMs.max, 1)} | ${f(result.clientCpuPercent, 1)}`,
    );
  }
}
if (options.json !== undefined) {
  writeFileSync(options.json, `${JSON.stringify(results, null, 2)}\n`);
}
