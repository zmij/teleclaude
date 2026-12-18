import { mkdir, mkdtemp, readdir, readFile, rm, stat, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseConfig } from "../shared/config.js";
import {
  parseOneShotLinkSpec,
  sanitizeFileName,
  type UploadReceivedEvent,
} from "../shared/one-shot-links.js";
import { Logger } from "../shared/telemetry/logger.js";
import type { LogRecord } from "../shared/telemetry/otlp.js";
import type { LinkDelivery } from "./apps-service.js";
import { Drops } from "./drops.js";
import { HttpRoutes } from "./http-routes.js";
import { MessageStore } from "./store.js";
import { WebhookServer } from "./webhook-server.js";

const OWNER = 1001;
const FRIEND = 2002;
const PUBLIC = "https://bot.example/tlc";

describe("upload links", () => {
  let dir: string;
  let store: MessageStore;
  let server: WebhookServer;
  let base: string;
  let drops: Drops;
  let sent: LinkDelivery[];
  let told: { identity: string | undefined; event: UploadReceivedEvent }[];
  let records: LogRecord[];
  let allowed: Set<number>;
  let clock: number;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-drops-"));
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    sent = [];
    told = [];
    records = [];
    allowed = new Set([OWNER, FRIEND]);
    clock = Date.now();
    drops = new Drops({
      store: store.oneShotLinks,
      publicUrl: PUBLIC,
      config: { uploadMaxBytes: 1000 },
      uploadsDir: path.join(dir, "uploads"),
      ownerId: OWNER,
      mayUse: async (userId) => allowed.has(userId),
      sendLink: async (link) => {
        sent.push(link);
        return "in their private chat";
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

  it("forgets a link that could not be sent", async () => {
    const failing = new Drops({
      store: store.oneShotLinks,
      publicUrl: PUBLIC,
      uploadsDir: path.join(dir, "uploads"),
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
});

describe("the one-shot links table", () => {
  it("upgrades a schema 63 store", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "teleclaude-links-store-"));
    const file = path.join(dir, "bot.sqlite");
    try {
      MessageStore.open(file).close();
      const db = new DatabaseSync(file);
      db.exec("DROP TABLE one_shot_links; PRAGMA user_version = 63");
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
      expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 64 });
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
  });
});
