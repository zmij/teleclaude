// Test fixture standing in for a switchboard process: takes the bot lock, clears a
// stale socket, listens, and records its PID once it has won.
// Usage: node lock-holder.mjs <dir>
import { appendFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { detachFromParent } from "../../src/shared/detach.js";
import { acquireLock, socketIsServing } from "../../src/switchboard/lock.js";

detachFromParent();

const dir = process.argv[2] ?? ".";
const socketPath = path.join(dir, "bot.sock");
const lock = await acquireLock(path.join(dir, "bot.lock"), {
  isServing: () => socketIsServing(socketPath),
});
if (lock === undefined) {
  // Another instance holds the lock: exit cleanly, as a losing switchboard does.
  process.exit(0);
}
appendFileSync(path.join(dir, "winners"), `${process.pid}\n`);
await rm(socketPath, { force: true });
const server = createServer((socket) => socket.on("error", () => {}));
server.listen(socketPath);
process.on("SIGTERM", async () => {
  server.close();
  await lock.release();
  process.exit(0);
});
