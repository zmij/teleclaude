// Test fixture standing in for a bridge: starts the lock-holder fixture through
// the launcher, prints "connected", and stays alive until killed.
// Usage: node starter.mjs <dir> <lock-holder.mjs>
import { connect, type Socket } from "node:net";
import path from "node:path";
import { connectOrStart } from "../../src/shared/launcher.js";

const [dir = ".", holder = ""] = process.argv.slice(2);
await connectOrStart({
  connect: () =>
    new Promise<Socket>((resolve, reject) => {
      const socket = connect(path.join(dir, "bot.sock"));
      socket.once("connect", () => resolve(socket));
      socket.once("error", reject);
    }),
  command: [process.execPath, holder, dir],
  logPath: path.join(dir, "bot.log"),
});
process.stdout.write("connected\n");
setInterval(() => {}, 1000);
