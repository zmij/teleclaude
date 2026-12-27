import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseConfig } from "../shared/config.js";
import {
  type OneShotLinkEvent,
  parseOneShotLinkSpec,
  sanitizeFileName,
  secretNameFrom,
} from "../shared/one-shot-links.js";
import { Logger } from "../shared/telemetry/logger.js";
import type { LogRecord } from "../shared/telemetry/otlp.js";
import type { LinkDelivery } from "./apps-service.js";
import { Drops } from "./drops.js";
import { HttpRoutes } from "./http-routes.js";
import type { LinkPlace } from "./one-shot-links.js";
import { hashLinkToken } from "./one-shot-links.js";
import { MessageStore } from "./store.js";
import { WebhookServer } from "./webhook-server.js";

const OWNER = 1001;
const FRIEND = 2002;
const PUBLIC = "https://bot.example/tlc";

describe("one-shot links", () => {
  let dir: string;
  let store: MessageStore;
  let server: WebhookServer;
  let base: string;
  let drops: Drops;
  let sent: LinkDelivery[];
  let told: { identity: string | undefined; event: OneShotLinkEvent }[];
  let used: { place: LinkPlace; text: string }[];
  let markFails: boolean;
  /** The edit fails for a passing reason (a network error), this many more times. */
  let markFlaky: number;
  let markTries: number;
  let records: LogRecord[];
  let allowed: Set<number>;
  let clock: number;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-drops-"));
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    await mkdir(path.join(dir, "allowed"));
    sent = [];
    told = [];
    used = [];
    markFails = false;
    markFlaky = 0;
    markTries = 0;
    records = [];
    allowed = new Set([OWNER, FRIEND]);
    clock = Date.now();
    drops = new Drops({
      store: store.oneShotLinks,
      publicUrl: PUBLIC,
      config: { uploadMaxBytes: 1000, secretFolders: [path.join(dir, "allowed")] },
      uploadsDir: path.join(dir, "uploads"),
      secretsDir: path.join(dir, "secrets"),
      ownerId: OWNER,
      mayUse: async (userId) => allowed.has(userId),
      sendLink: async (link) => {
        sent.push(link);
        return {
          where: "in their private chat",
          place:
            link.chatId === undefined
              ? { chatId: link.userId, messageId: 100 + sent.length }
              : { chatId: link.chatId, ephemeralId: 900 + sent.length, receiverId: link.userId },
        };
      },
      markEnded: async (place, text) => {
        markTries++;
        if (markFails) {
          throw Object.assign(new Error("Bad Request: message to edit not found"), {
            error_code: 400,
          });
        }
        if (markFlaky > 0) {
          markFlaky--;
          throw Object.assign(new Error("Network request failed"), { name: "HttpError" });
        }
        used.push({ place, text });
      },
      sender: (userId) => ({ name: `user ${userId}`, access: userId === OWNER ? "owner" : "dm" }),
      notify: (identity, event) => told.push({ identity, event }),
      events: new Logger({ level: "debug", sinks: [(record) => records.push(record)] }, "links"),
      now: () => clock,
    });
    const routes = new HttpRoutes();
    routes.register("core", drops.route());
    server = new WebhookServer({
      config: { host: "127.0.0.1", port: 0, basePath: "/tlc" },
      events: new Logger({ level: "debug", sinks: [(record) => records.push(record)] }),
      routes,
    });
    await server.start();
    base = `http://127.0.0.1:${server.port}/tlc`;
  });

  afterEach(async () => {
    await server.close();
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  /** Mints a link for FRIEND and returns its local URL (the token from the sent button). */
  async function mint(extra: Record<string, unknown> = {}): Promise<string> {
    const outcome = await drops.mint(
      parseOneShotLinkSpec({ kind: "upload", label: "the logs", userId: FRIEND, ...extra }),
      "identity-1",
    );
    expect(outcome.url).toBeUndefined();
    const url = sent.at(-1)?.url as string;
    expect(url.startsWith(`${PUBLIC}/_tc/drop/`)).toBe(true);
    expect(outcome.summary).not.toContain(url.split("/").pop() as string);
    return url.replace(PUBLIC, base);
  }

  function upload(
    url: string,
    body: string,
    name = "logs.txt",
    headers: Record<string, string> = {},
  ) {
    return fetch(url, {
      method: "POST",
      body,
      headers: {
        "x-teleclaude": "1",
        origin: "https://bot.example",
        "x-filename": encodeURIComponent(name),
        ...headers,
      },
    });
  }

  it("sends a button, serves the page without using the link, and takes one file", async () => {
    const url = await mint();
    expect(sent[0]).toMatchObject({ userId: FRIEND, button: "Upload a file" });
    expect(sent[0]?.text).toContain("the logs");
    const page = await fetch(url);
    expect(page.status).toBe(200);
    expect(page.headers.get("referrer-policy")).toBe("no-referrer");
    expect(page.headers.get("cache-control")).toBe("no-store");
    expect(page.headers.get("content-security-policy")).toMatch(/script-src 'nonce-/);
    expect(await page.text()).toContain("the logs");
    expect((await fetch(url)).status).toBe(200);

    const answer = await upload(url, "hello world");
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({ ok: true, name: "logs.txt", size: 11 });
    expect(told).toHaveLength(1);
    const { identity, event } = told[0] as (typeof told)[number];
    expect(identity).toBe("identity-1");
    expect(event).toMatchObject({
      type: "upload-received",
      label: "the logs",
      user: { id: FRIEND, name: `user ${FRIEND}`, access: "dm" },
      name: "logs.txt",
      size: 11,
    });
    expect(await readFile(event.path, "utf8")).toBe("hello world");
    expect(event.path.startsWith(path.join(dir, "uploads"))).toBe(true);
    expect((await stat(event.path)).mode & 0o777).toBe(0o600);
    expect((await stat(path.dirname(event.path))).mode & 0o777).toBe(0o700);
    expect((await readdir(path.dirname(event.path))).some((name) => name.endsWith(".part"))).toBe(
      false,
    );

    // Single use: the page and a second upload answer 409.
    expect((await fetch(url)).status).toBe(409);
    expect((await upload(url, "again")).status).toBe(409);
    expect(told).toHaveLength(1);
  });

  it("never logs the token", async () => {
    const url = await mint();
    await fetch(url);
    await upload(url, "data");
    const token = url.split("/").pop() as string;
    const logged = JSON.stringify(records);
    expect(logged).not.toContain(token);
    expect(records.some((record) => record.event === "links.uploaded")).toBe(true);
  });

  it("refuses an expired link with 410 and an unknown one with 404", async () => {
    const url = await mint({ expiresMs: 5 * 60_000 });
    clock += 5 * 60_000 + 1;
    expect((await fetch(url)).status).toBe(410);
    expect((await upload(url, "late")).status).toBe(410);
    expect((await fetch(`${base}/_tc/drop/${"A".repeat(43)}`)).status).toBe(404);
    expect((await fetch(`${base}/_tc/drop/short`)).status).toBe(404);
    expect(told).toEqual([]);
  });

  it("refuses someone who lost access, and uploads from another page", async () => {
    const url = await mint();
    expect((await upload(url, "x", "a.txt", { origin: "https://evil.example" })).status).toBe(403);
    expect((await upload(url, "x", "a.txt", { "x-teleclaude": "0" })).status).toBe(403);
    allowed.delete(FRIEND);
    expect((await fetch(url)).status).toBe(403);
    expect((await upload(url, "x")).status).toBe(403);
    allowed.add(FRIEND);
    expect((await upload(url, "x")).status).toBe(200);
  });

  it("refuses a file over the link's size, and leaves the link usable", async () => {
    const url = await mint({ maxBytes: 10 });
    expect((await upload(url, "x".repeat(11))).status).toBe(413);
    expect((await upload(url, "x".repeat(2000))).status).toBe(413);
    expect((await upload(url, "small")).status).toBe(200);
    await expect(
      drops.mint(parseOneShotLinkSpec({ kind: "upload", label: "big", maxBytes: 5000 }), "i"),
    ).rejects.toThrow(/at most/);
  });

  it("sanitises the file's name", async () => {
    const url = await mint();
    const answer = await upload(url, "pw", "../../etc/passwd");
    expect(await answer.json()).toMatchObject({ name: "passwd" });
    expect(told[0]?.event.path.startsWith(path.join(dir, "uploads"))).toBe(true);
    expect(sanitizeFileName("..\\..\\boot.ini")).toBe("boot.ini");
    expect(sanitizeFileName(".bashrc")).toBe("bashrc");
    expect(sanitizeFileName("a<b>|c?.txt")).toBe("a_b__c_.txt");
    expect(sanitizeFileName("")).toBe("upload");
    expect(sanitizeFileName("..")).toBe("upload");
    expect(sanitizeFileName("x\u0000y\n.txt")).toBe("x_y_.txt");
    expect(Buffer.byteLength(sanitizeFileName(`${"é".repeat(300)}.pdf`))).toBeLessThanOrEqual(200);
    expect(sanitizeFileName(`${"a".repeat(300)}.pdf`).endsWith(".pdf")).toBe(true);
  });

  it("limits links per person and an hour", async () => {
    for (let i = 0; i < 10; i++) {
      await mint();
    }
    await expect(mint()).rejects.toThrow(/too many links/);
    clock += 3_600_001;
    await mint();
  });

  it("refuses a person without access, and a chat that is someone else's", async () => {
    allowed.delete(FRIEND);
    await expect(mint()).rejects.toThrow(/no access/);
    allowed.add(FRIEND);
    await expect(mint({ chatId: 3003 })).rejects.toThrow(/own private chat/);
  });

  it("hands the URL back when asked, and says the sender is unknown", async () => {
    const outcome = await drops.mint(
      parseOneShotLinkSpec({ kind: "upload", label: "x", returnUrl: true }),
      "identity-1",
    );
    expect(sent).toEqual([]);
    expect(outcome.url?.startsWith(`${PUBLIC}/_tc/drop/`)).toBe(true);
    await upload((outcome.url as string).replace(PUBLIC, base), "data");
    expect(told[0]?.event.handedBack).toBe(true);
  });

  it("takes the button off once the file came, saying it was uploaded", async () => {
    const url = await mint();
    const token = url.split("/").pop() as string;
    expect(used).toEqual([]);
    expect((await upload(url, "x".repeat(10), "big.log")).status).toBe(200);
    await vi.waitFor(() => expect(used).toHaveLength(1));
    expect(used[0]).toEqual({
      place: { chatId: FRIEND, messageId: 101 },
      text: "the logs — uploaded: big.log (10 B).",
    });
    expect(used[0]?.text).not.toContain(token);
  });

  it("takes an ephemeral button off too, and nothing on a failed use", async () => {
    allowed.add(FRIEND);
    const url = await mint({ chatId: -500 });
    expect((await upload(url, "x".repeat(2000))).status).toBe(413);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(used).toEqual([]);
    expect((await upload(url, "ok")).status).toBe(200);
    await vi.waitFor(() => expect(used).toHaveLength(1));
    expect(used[0]?.place).toEqual({ chatId: -500, ephemeralId: 901, receiverId: FRIEND });
  });

  it("keeps the upload when the button can't be removed, and only warns", async () => {
    markFails = true;
    const url = await mint();
    const token = url.split("/").pop() as string;
    expect((await upload(url, "data")).status).toBe(200);
    expect(told).toHaveLength(1);
    await vi.waitFor(() =>
      expect(records.some((record) => record.event === "links.unmark_failed")).toBe(true),
    );
    const warned = records.find((r) => r.event === "links.unmark_failed");
    expect(warned?.level).toBe("warn");
    expect(JSON.stringify(records)).not.toContain(token);
  });

  it("takes an expired link's button off on the sweep, once", async () => {
    const url = await mint();
    const token = url.split("/").pop() as string;
    await drops.prune();
    expect(used).toEqual([]);
    clock += 2 * 3_600_000;
    await drops.prune();
    expect(used).toEqual([
      { place: { chatId: FRIEND, messageId: 101 }, text: "the logs — expired." },
    ]);
    expect(store.oneShotLinks.get(hashLinkToken(token))?.sent).toBeUndefined();
    await drops.prune();
    expect(used).toHaveLength(1);
    // Pressed afterwards: still 410, and nothing more to edit.
    expect((await fetch(url)).status).toBe(410);
    await drops.prune();
    expect(used).toHaveLength(1);
  });

  it("takes the button off when an expired link is pressed, before the sweep", async () => {
    const url = await mint();
    clock += 2 * 3_600_000;
    const page = await fetch(url);
    expect(page.status).toBe(410);
    await vi.waitFor(() => expect(used).toHaveLength(1));
    expect(used[0]?.text).toBe("the logs — expired.");
    await drops.prune();
    expect(used).toHaveLength(1);
  });

  it("leaves used, open and handed-back links to themselves on the sweep", async () => {
    const usedUrl = await mint();
    expect((await upload(usedUrl, "data")).status).toBe(200);
    await vi.waitFor(() => expect(used).toHaveLength(1));
    await mint({ expiresMs: 3 * 3_600_000 });
    await drops.mint(
      parseOneShotLinkSpec({ kind: "upload", label: "x", returnUrl: true }),
      "identity-1",
    );
    clock += 2 * 3_600_000;
    await drops.prune();
    expect(used).toHaveLength(1);
  });

  it("tries an expired link's message once when Telegram refuses the edit", async () => {
    markFails = true;
    await mint();
    clock += 2 * 3_600_000;
    await drops.prune();
    await drops.prune();
    expect(markTries).toBe(1);
    expect(records.filter((r) => r.event === "links.unmark_failed")).toHaveLength(1);
    expect(records.find((r) => r.event === "links.unmark_failed")?.level).toBe("warn");
  });

  it("tries again on later sweeps after network errors, three times at most", async () => {
    markFlaky = 10;
    await mint();
    clock += 2 * 3_600_000;
    for (let sweep = 0; sweep < 5; sweep++) {
      await drops.prune();
    }
    expect(markTries).toBe(3);
    expect(used).toEqual([]);

    markFlaky = 1;
    await mint({ label: "the dump" });
    clock += 2 * 3_600_000;
    await drops.prune();
    await drops.prune();
    expect(used.map((edit) => edit.text)).toEqual(["the dump — expired."]);
  });

  it("has no button to remove when the URL was handed back", async () => {
    const outcome = await drops.mint(
      parseOneShotLinkSpec({ kind: "upload", label: "x", returnUrl: true }),
      "identity-1",
    );
    expect((await upload((outcome.url as string).replace(PUBLIC, base), "data")).status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(used).toEqual([]);
  });

  it("forgets a link that could not be sent", async () => {
    const failing = new Drops({
      store: store.oneShotLinks,
      publicUrl: PUBLIC,
      uploadsDir: path.join(dir, "uploads"),
      secretsDir: path.join(dir, "secrets"),
      ownerId: OWNER,
      mayUse: async () => true,
      sendLink: async () => {
        throw new Error("blocked");
      },
      sender: () => ({}),
      notify: () => undefined,
      events: new Logger({ level: "info", sinks: [] }),
    });
    await expect(
      failing.mint(parseOneShotLinkSpec({ kind: "upload", label: "x" }), "i"),
    ).rejects.toThrow(/could not be sent: blocked/);
    expect(store.oneShotLinks.countSince(OWNER, 0)).toBe(0);
  });

  it("cleans up ended links and old uploads", async () => {
    const url = await mint();
    await upload(url, "data");
    const folder = path.dirname(told[0]?.event.path as string);
    const old = path.join(dir, "uploads", "2020-01-01-deadbeef");
    await mkdir(old);
    const past = new Date(Date.now() - 30 * 86_400_000);
    await utimes(old, past, past);
    clock += 8 * 86_400_000;
    await drops.prune();
    expect((await readdir(path.join(dir, "uploads"))).sort()).toEqual([path.basename(folder)]);
    expect((await fetch(url)).status).toBe(404);
  });

  it("opens a link a restart cut off again", async () => {
    const url = await mint();
    const hash = (await import("./one-shot-links.js")).hashLinkToken(
      url.split("/").pop() as string,
    );
    expect(store.oneShotLinks.claim(hash, clock)).toBe(true);
    expect((await fetch(url)).status).toBe(409);
    store.oneShotLinks.reopenBusy();
    expect((await fetch(url)).status).toBe(200);
  });

  // Secret links (#450)

  const SECRET = "sk-test-VERY-SECRET-value-42";

  async function mintSecret(extra: Record<string, unknown> = {}): Promise<{
    url: string;
    summary: string;
  }> {
    const outcome = await drops.mint(
      parseOneShotLinkSpec({ kind: "secret", label: "OpenAI key", userId: FRIEND, ...extra }),
      "identity-1",
    );
    const url = String(sent.at(-1)?.url).replace(PUBLIC, base);
    return { url, summary: outcome.summary };
  }

  function sendSecret(url: string, value: string, headers: Record<string, string> = {}) {
    return fetch(url, {
      method: "POST",
      body: value,
      headers: { "x-teleclaude": "1", origin: "https://bot.example", "x-kind": "text", ...headers },
    });
  }

  it("writes a secret once to a 0600 file, and tells only its path", async () => {
    const { url, summary } = await mintSecret();
    expect(sent[0]).toMatchObject({ userId: FRIEND, button: "Enter it privately" });
    const page = await fetch(url);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain('type="password"');
    expect(html).toContain("OpenAI key");

    const answer = await sendSecret(url, SECRET);
    expect(answer.status).toBe(200);
    const answerText = await answer.text();
    expect(answerText).toBe('{"ok":true}');
    expect(told).toHaveLength(1);
    const event = told[0]?.event;
    expect(event).toMatchObject({ type: "secret-received", label: "OpenAI key" });
    const file = event?.path as string;
    expect(path.dirname(file)).toBe(await realpath(path.join(dir, "secrets")));
    expect(path.basename(file)).toMatch(/^openai-key-[0-9a-f]{8}$/);
    expect(await readFile(file, "utf8")).toBe(SECRET);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect((await stat(path.dirname(file))).mode & 0o777).toBe(0o700);
    expect((await readdir(path.dirname(file))).filter((name) => name.endsWith(".tmp"))).toEqual([]);
    expect((await sendSecret(url, "again")).status).toBe(409);
    expect(await readFile(file, "utf8")).toBe(SECRET);
    // The button comes off, once; the text says it was received.
    await vi.waitFor(() => expect(used).toHaveLength(1));
    expect(used[0]).toEqual({
      place: { chatId: FRIEND, messageId: 101 },
      text: "OpenAI key — received.",
    });

    // The value is nowhere but the file: not in the logs, the event, the reply, the
    // message sent or edited, nor the store.
    const everywhere = [
      JSON.stringify(records),
      JSON.stringify(told),
      JSON.stringify(sent),
      JSON.stringify(used),
      summary,
      answerText,
    ].join("\n");
    expect(everywhere).not.toContain(SECRET);
    store.close();
    const raw = await readFile(path.join(dir, "bot.sqlite"));
    expect(raw.includes(Buffer.from(SECRET))).toBe(false);
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
  });

  it("hands a handled secret's path to its handler, telling no session but the one that asked", async () => {
    const paths: string[] = [];
    await drops.mint(
      parseOneShotLinkSpec({ kind: "secret", label: "GitHub token", target: "github-token" }),
      undefined,
      (file) => {
        paths.push(file);
      },
    );
    const url = String(sent.at(-1)?.url).replace(PUBLIC, base);
    expect((await sendSecret(url, SECRET)).status).toBe(200);
    await vi.waitFor(() => expect(paths).toHaveLength(1));
    const file = path.join(await realpath(path.join(dir, "secrets")), "github-token");
    expect(paths).toEqual([file]);
    expect(await readFile(file, "utf8")).toBe(SECRET);
    // No identity: no session hears of it (not every attached one).
    expect(told).toEqual([]);
    // With the asking session's identity, that session is told the path, as with its own links.
    await drops.mint(
      parseOneShotLinkSpec({ kind: "secret", label: "GitHub token", target: "github-token" }),
      "identity-1",
      (next) => {
        paths.push(next);
      },
    );
    const again = String(sent.at(-1)?.url).replace(PUBLIC, base);
    expect((await sendSecret(again, `${SECRET}-2`)).status).toBe(200);
    await vi.waitFor(() => expect(paths).toHaveLength(2));
    expect(told).toMatchObject([
      { identity: "identity-1", event: { type: "secret-received", path: file, replaced: true } },
    ]);
    expect(JSON.stringify(records)).not.toContain(SECRET);
    // Only a secret link takes a handler.
    await expect(
      drops.mint(parseOneShotLinkSpec({ kind: "upload", label: "x" }), undefined, () => {}),
    ).rejects.toThrow(/only a secret link/);
  });

  it("writes a secret to a named target, replacing what was there", async () => {
    const { url } = await mintSecret({ target: "openai.key" });
    expect((await sendSecret(url, "first")).status).toBe(200);
    const file = path.join(await realpath(path.join(dir, "secrets")), "openai.key");
    expect(told[0]?.event.path).toBe(file);
    const again = await mintSecret({ target: "openai.key" });
    expect((await sendSecret(again.url, "second")).status).toBe(200);
    expect(await readFile(file, "utf8")).toBe("second");
    expect(told[1]?.event).toMatchObject({ replaced: true });
  });

  it("writes into an allowed folder, and nowhere else", async () => {
    const allowedDir = path.join(dir, "allowed");
    const target = path.join(allowedDir, "app.token");
    const { url } = await mintSecret({ target });
    expect((await sendSecret(url, "tok")).status).toBe(200);
    expect(await readFile(target, "utf8")).toBe("tok");

    await expect(mintSecret({ target: path.join(dir, "elsewhere.key") })).rejects.toThrow(
      /outside the folders/,
    );
    await expect(mintSecret({ target: "/etc/../tmp/x" })).rejects.toThrow(/target must be/);
    await expect(mintSecret({ target: "../x" })).rejects.toThrow(/target must be/);
    // A link inside the allowed folder that leads out of it.
    const outside = path.join(dir, "outside");
    await mkdir(outside);
    await symlink(outside, path.join(allowedDir, "out"));
    await expect(mintSecret({ target: path.join(allowedDir, "out", "x") })).rejects.toThrow(
      /outside the folders/,
    );
    // A target that is a link is not written through.
    await writeFile(path.join(outside, "victim"), "keep");
    await symlink(path.join(outside, "victim"), path.join(allowedDir, "victim"));
    await expect(mintSecret({ target: path.join(allowedDir, "victim") })).rejects.toThrow(
      /isn't a plain file/,
    );
    expect(await readFile(path.join(outside, "victim"), "utf8")).toBe("keep");
  });

  it("checks the target again when the secret comes", async () => {
    const allowedDir = path.join(dir, "allowed");
    const { url } = await mintSecret({ target: path.join(allowedDir, "late.key") });
    await rm(allowedDir, { recursive: true });
    const answer = await sendSecret(url, SECRET);
    expect(answer.status).toBe(500);
    expect(JSON.stringify(records)).not.toContain(SECRET);
    expect(told).toEqual([]);
    // The link is still there for another try once the folder is back.
    await mkdir(allowedDir);
    expect((await sendSecret(url, SECRET)).status).toBe(200);
  });

  it("refuses a secret over 64 KiB, an empty one, and one from elsewhere", async () => {
    const { url } = await mintSecret();
    expect((await sendSecret(url, "x".repeat(64 * 1024 + 1))).status).toBe(413);
    expect((await sendSecret(url, "")).status).toBe(411);
    expect((await sendSecret(url, SECRET, { origin: "https://evil.example" })).status).toBe(403);
    expect(told).toEqual([]);
    expect((await sendSecret(url, SECRET)).status).toBe(200);
  });

  it("validates a secret link's request", () => {
    expect(() =>
      parseOneShotLinkSpec({ kind: "secret", label: "x", expiresMs: 2 * 86_400_000 }),
    ).toThrow(/a day/);
    expect(() => parseOneShotLinkSpec({ kind: "secret", label: "x", maxBytes: 10 })).toThrow(
      /max_size/,
    );
    expect(() => parseOneShotLinkSpec({ kind: "upload", label: "x", target: "a" })).toThrow(
      /secret links/,
    );
    expect(secretNameFrom("My GitHub token!")).toBe("my-github-token");
    expect(secretNameFrom("ключ")).toBe("secret");
  });
});

describe("the one-shot links table", () => {
  it("upgrades a schema 65 store with where the buttons went", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "teleclaude-links-store-"));
    const file = path.join(dir, "bot.sqlite");
    try {
      MessageStore.open(file).close();
      const db = new DatabaseSync(file);
      db.exec(`
        ALTER TABLE one_shot_links DROP COLUMN sent_chat_id;
        ALTER TABLE one_shot_links DROP COLUMN sent_message_id;
        ALTER TABLE one_shot_links DROP COLUMN sent_ephemeral_id;
        INSERT INTO one_shot_links (token_hash, kind, user_id, label, spec, created_at, expires_at, state)
          VALUES ('old', 'upload', 1, 'x', '{}', 1, 2, 'open');
        PRAGMA user_version = 65;
      `);
      db.close();
      const store = MessageStore.open(file);
      expect(store.oneShotLinks.get("old")?.sent).toBeUndefined();
      store.oneShotLinks.placed("old", { chatId: 1, messageId: 7 });
      expect(store.oneShotLinks.get("old")?.sent).toEqual({ chatId: 1, messageId: 7 });
      store.oneShotLinks.placed("old", { chatId: -5, ephemeralId: 9, receiverId: 1 });
      expect(store.oneShotLinks.get("old")?.sent).toEqual({
        chatId: -5,
        ephemeralId: 9,
        receiverId: 1,
      });
      store.close();
      const check = new DatabaseSync(file, { readOnly: true });
      expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 86 });
      check.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("upgrades a schema 64 store", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "teleclaude-links-store-"));
    const file = path.join(dir, "bot.sqlite");
    try {
      MessageStore.open(file).close();
      const db = new DatabaseSync(file);
      db.exec("DROP TABLE one_shot_links; PRAGMA user_version = 64");
      db.close();
      const store = MessageStore.open(file);
      store.oneShotLinks.add("hash", {
        kind: "upload",
        userId: 1,
        label: "x",
        spec: { maxBytes: 5 },
        createdAt: 1,
        expiresAt: 2,
      });
      expect(store.oneShotLinks.get("hash")).toMatchObject({
        state: "open",
        spec: { maxBytes: 5 },
      });
      store.close();
      const check = new DatabaseSync(file, { readOnly: true });
      expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 86 });
      check.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("parseOneShotLinkSpec", () => {
  it("validates what a session asks for", () => {
    expect(parseOneShotLinkSpec({ kind: "upload", label: " logs " })).toEqual({
      kind: "upload",
      label: "logs",
    });
    expect(() => parseOneShotLinkSpec({ kind: "other", label: "x" })).toThrow(/kind/);
    expect(() => parseOneShotLinkSpec({ kind: "upload", label: "" })).toThrow(/label/);
    expect(() => parseOneShotLinkSpec({ kind: "upload", label: "x", expiresMs: 1000 })).toThrow(
      /5 minutes/,
    );
    expect(() =>
      parseOneShotLinkSpec({ kind: "upload", label: "x", returnUrl: true, chatId: -5 }),
    ).toThrow(/sent nowhere/);
  });
});

describe("the links config", () => {
  const TOKEN = "111111:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
  const config = (links: string) =>
    parseConfig(`
telegram:
  alpha_bot:
    api-key: "${TOKEN}"
    owner-id: 1001
    webhooks: { listen: 127.0.0.1:8470, base-path: /tlc }
    apps:
      public-url: https://wip.example.test/tlc
${links}`);

  it("parses apps.links and refuses a cap over 20 GiB", () => {
    const alpha = config("      links: { upload-max-size: 500MiB, keep-uploads: 2d }").bots.get(
      "alpha_bot",
    );
    expect(alpha?.apps?.links).toEqual({
      uploadMaxBytes: 500 * 1024 ** 2,
      keepUploadsMs: 2 * 86_400_000,
    });
    expect(config("").bots.get("alpha_bot")?.apps?.links).toBeUndefined();
    expect(() => config("      links: { upload-max-size: 30GiB }")).toThrow(/at most 20GiB/);
    expect(
      config("      links: { secret-folders: [/srv/keys, ~/keys] }").bots.get("alpha_bot")?.apps
        ?.links?.secretFolders,
    ).toEqual(["/srv/keys", path.join(homedir(), "keys")]);
    expect(() => config("      links: { secret-folders: [relative] }")).toThrow(/absolute/);
    expect(() => config("      links: { secret-folders: [/] }")).toThrow(/root/);
  });
});

/** The envoy login's pages (docs/envoy.md#logging-in-from-the-bot): Mini App pages, the owner's. */
describe("an envoy login's page", () => {
  let dir: string;
  let store: MessageStore;
  let server: WebhookServer;
  let base: string;
  let drops: Drops;
  let records: LogRecord[];
  let answers: { login: string; answer: string }[];
  let ended: boolean;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-envoy-page-"));
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    records = [];
    answers = [];
    ended = false;
    drops = new Drops({
      store: store.oneShotLinks,
      publicUrl: PUBLIC,
      uploadsDir: path.join(dir, "uploads"),
      secretsDir: path.join(dir, "secrets"),
      ownerId: OWNER,
      mayUse: async (userId) => userId === OWNER,
      sendLink: async () => ({ where: "nowhere" }),
      sender: () => ({}),
      notify: () => {},
      events: new Logger({ level: "debug", sinks: [(record) => records.push(record)] }, "links"),
      // The launch data, as Telegram would have signed it: "owner", "friend", or not at all.
      checkInitData: (raw) =>
        raw === "owner"
          ? { ok: true, data: { userId: OWNER, authDate: 1 } }
          : raw === "friend"
            ? { ok: true, data: { userId: FRIEND, authDate: 1 } }
            : { ok: false, reason: "bad signature" },
      envoyAnswer: (login, answer) => {
        if (ended) {
          return false;
        }
        answers.push({ login, answer });
        return true;
      },
    });
    const routes = new HttpRoutes();
    routes.register("core", drops.route());
    server = new WebhookServer({
      config: { host: "127.0.0.1", port: 0, basePath: "/tlc" },
      events: new Logger({ level: "debug", sinks: [(record) => records.push(record)] }),
      routes,
    });
    await server.start();
    base = `http://127.0.0.1:${server.port}/tlc`;
  });

  afterEach(async () => {
    await server.close();
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  const CODE = "24680";

  function answer(url: string, value: string, launch: string | null = "owner") {
    return fetch(url, {
      method: "POST",
      body: value,
      headers: {
        "x-teleclaude": "1",
        origin: "https://bot.example",
        ...(launch !== null && { "x-init-data": launch }),
      },
    });
  }

  it("serves a Mini App page and passes the owner's answer to the envoy, once, nowhere else", async () => {
    const page = drops.mintEnvoy({ login: "L1", ask: "code", hint: "app" });
    const url = page.url.replace(PUBLIC, base);
    const html = await (await fetch(url)).text();
    expect(html).toContain("The login code");
    expect(html).toContain("tgWebAppData");
    expect(html).toContain("never send it in a chat");
    // Opened outside Telegram, or by someone else: refused.
    expect((await answer(url, CODE, null)).status).toBe(403);
    expect((await answer(url, CODE, "friend")).status).toBe(403);
    expect(answers).toEqual([]);
    const reply = await answer(url, ` ${CODE} `);
    expect(reply.status).toBe(200);
    expect(answers).toEqual([{ login: "L1", answer: CODE }]);
    expect((await answer(url, CODE)).status).toBe(409);
    // The code is in no log line and not in the store.
    expect(JSON.stringify(records)).not.toContain(CODE);
    store.close();
    expect((await readFile(path.join(dir, "bot.sqlite"))).includes(Buffer.from(CODE))).toBe(false);
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
  });

  it("says the password's hint, and that the last answer was wrong", async () => {
    const page = drops.mintEnvoy({ login: "L1", ask: "password", hint: "<the cat>", retry: true });
    const html = await (await fetch(page.url.replace(PUBLIC, base))).text();
    expect(html).toContain("Its hint: &#60;the cat&#62;");
    expect(html).toContain("That wasn't right");
    expect(html).toContain('type="password"');
  });

  it("refuses what isn't one line of plain characters, leaving the page usable", async () => {
    const url = drops.mintEnvoy({ login: "L1", ask: "password" }).url.replace(PUBLIC, base);
    expect((await answer(url, "pässword")).status).toBe(400);
    expect((await answer(url, "x".repeat(300))).status).toBe(413);
    expect((await answer(url, "password")).status).toBe(200);
  });

  it("answers 410 once the login has ended, and 409 once the dialogue ended the page", async () => {
    const first = drops.mintEnvoy({ login: "L1", ask: "phone" });
    ended = true;
    expect((await answer(first.url.replace(PUBLIC, base), "+15550001111")).status).toBe(410);
    ended = false;
    const second = drops.mintEnvoy({ login: "L2", ask: "phone" });
    drops.endEnvoy(second.hash);
    expect((await answer(second.url.replace(PUBLIC, base), "+15550001111")).status).toBe(409);
    expect(answers).toEqual([]);
  });
});
