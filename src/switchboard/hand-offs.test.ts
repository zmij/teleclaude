import { mkdir, mkdtemp, readFile, rm, stat, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TRANSFER_CHUNK_BYTES } from "../shared/protocol.js";
import { HAND_OFF_TTL_MS, HandOffs, handOffName, MAX_HAND_OFF_BYTES } from "./hand-offs.js";

describe("handOffName", () => {
  it("keeps a plain name and drops folders, leading dots and control characters", () => {
    expect(handOffName("report.pdf")).toBe("report.pdf");
    expect(handOffName("/home/me/../../etc/passwd")).toBe("passwd");
    expect(handOffName("..\\..\\boot.ini")).toBe("boot.ini");
    expect(handOffName(".env")).toBe("env");
    expect(handOffName("...")).toBe("file");
    expect(handOffName("a\nb\u0007c.txt")).toBe("a_b_c.txt");
    expect(handOffName("x".repeat(300))).toHaveLength(120);
  });

  it("numbers a name already taken", () => {
    expect(handOffName("a.txt", new Set(["a.txt"]))).toBe("2-a.txt");
    expect(handOffName("a.txt", new Set(["a.txt", "2-a.txt"]))).toBe("3-a.txt");
  });
});

describe("hand-offs", () => {
  let dir: string;
  let base: string;
  let now: number;
  let handOffs: HandOffs;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-hand-offs-"));
    base = path.join(dir, "hand-offs", "bot");
    now = 1_000_000;
    handOffs = new HandOffs(() => ({ dir: base }), { now: () => now });
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function file(name: string, contents: string | Buffer): Promise<string> {
    const at = path.join(dir, name);
    await writeFile(at, contents);
    return at;
  }

  it("copies the files, so the sender may change or delete its own", async () => {
    const source = await file("notes.md", "first");
    const made = await handOffs.create([{ file: source, name: "notes.md" }]);
    await writeFile(source, "changed");
    await rm(source);
    expect(made.files).toHaveLength(1);
    const copy = made.files[0];
    expect(copy?.name).toBe("notes.md");
    expect(copy?.size).toBe(5);
    expect(await readFile(copy?.path ?? "", "utf8")).toBe("first");
    // Private to the switchboard's user when the bot is not shared.
    expect((await stat(copy?.path ?? "")).mode & 0o777).toBe(0o600);
    expect((await stat(path.dirname(copy?.path ?? ""))).mode & 0o777).toBe(0o700);
    expect(await handOffs.list(made.id)).toEqual(made);
  });

  it("gives a shared bot's hand-offs to the group, readable but not writable", async () => {
    const gid = process.getgid?.() ?? 0;
    const shared = new HandOffs(() => ({ dir: path.join(dir, "bot.hand-offs"), gid }));
    const made = await shared.create([{ file: await file("a.txt", "a"), name: "a.txt" }]);
    const copy = made.files[0]?.path ?? "";
    expect((await stat(copy)).mode & 0o777).toBe(0o640);
    expect((await stat(path.dirname(copy))).mode & 0o777).toBe(0o750);
    expect((await stat(path.join(dir, "bot.hand-offs"))).mode & 0o777).toBe(0o750);
  });

  it("refuses a hand-off folder someone else made", async () => {
    await mkdir(base, { recursive: true });
    const foreign = new HandOffs(() => ({ dir: base }), { uid: 999_999 });
    await expect(
      foreign.create([{ file: await file("a.txt", "a"), name: "a.txt" }]),
    ).rejects.toThrow(/not the switchboard's own/);
  });

  it("refuses folders (how to pack them), oversized files, and too many files", async () => {
    const folder = path.join(dir, "folder");
    await mkdir(folder);
    await expect(handOffs.create([{ file: folder, name: "folder" }])).rejects.toThrow(
      /is a folder.*tar -czf/,
    );
    const big = await file("big.bin", "");
    await truncate(big, MAX_HAND_OFF_BYTES + 1);
    await expect(handOffs.create([{ file: big, name: "big.bin" }])).rejects.toThrow(/50 MB/);
    const small = await file("s.txt", "s");
    await expect(
      handOffs.create(Array.from({ length: 11 }, () => ({ file: small, name: "s.txt" }))),
    ).rejects.toThrow(/1 to 10 files/);
    await expect(handOffs.create([])).rejects.toThrow(/1 to 10 files/);
  });

  it("keeps two files of one name apart", async () => {
    const a = await file("a.txt", "one");
    const made = await handOffs.create([
      { file: a, name: "a.txt" },
      { file: a, name: "a.txt" },
    ]);
    expect(made.files.map((entry) => entry.name)).toEqual(["a.txt", "2-a.txt"]);
  });

  it("hands the contents out in chunks, and goes once every file was fetched", async () => {
    const bytes = Buffer.alloc(TRANSFER_CHUNK_BYTES + 10, 3);
    const made = await handOffs.create([
      { file: await file("big.bin", bytes), name: "big.bin" },
      { file: await file("small.txt", "hi"), name: "small.txt" },
    ]);
    const first = await handOffs.fetch(made.id, 0, 0);
    expect(first.eof).toBe(false);
    expect(Buffer.from(first.data, "base64")).toHaveLength(TRANSFER_CHUNK_BYTES);
    const rest = await handOffs.fetch(made.id, 0, TRANSFER_CHUNK_BYTES);
    expect(rest.eof).toBe(true);
    expect(Buffer.from(rest.data, "base64")).toHaveLength(10);
    // One file of two: still kept.
    expect((await handOffs.list(made.id)).files).toHaveLength(2);
    await expect(handOffs.fetch(made.id, 2, 0)).rejects.toThrow(/no file 2/);
    const small = await handOffs.fetch(made.id, 1, 0);
    expect(Buffer.from(small.data, "base64").toString()).toBe("hi");
    expect(small.eof).toBe(true);
    await expect(handOffs.list(made.id)).rejects.toThrow(/no such hand-off/);
    await expect(stat(path.join(base, made.id))).rejects.toThrow();
  });

  it("for a multicast, goes once each recipient fetched every file", async () => {
    const made = await handOffs.create(
      [
        { file: await file("a.txt", "a"), name: "a.txt" },
        { file: await file("b.txt", "b"), name: "b.txt" },
      ],
      2,
    );
    await handOffs.fetch(made.id, 0, 0, "alpha");
    await handOffs.fetch(made.id, 1, 0, "alpha");
    // The same recipient again counts once.
    await handOffs.fetch(made.id, 1, 0, "alpha");
    await handOffs.fetch(made.id, 0, 0, "beta");
    expect((await handOffs.list(made.id)).files).toHaveLength(2);
    await handOffs.fetch(made.id, 1, 0, "beta");
    await expect(handOffs.list(made.id)).rejects.toThrow(/no such hand-off/);
  });

  it("lets a recipient that can't receive the files go, as if it had fetched them", async () => {
    const one = await handOffs.create([{ file: await file("a.txt", "a"), name: "a.txt" }]);
    await handOffs.release(one.id);
    await expect(handOffs.list(one.id)).rejects.toThrow(/no such hand-off/);
    // Gone already: fine.
    await handOffs.release(one.id);

    const shared = await handOffs.create(
      [
        { file: await file("a.txt", "a"), name: "a.txt" },
        { file: await file("b.txt", "b"), name: "b.txt" },
      ],
      2,
    );
    // Let go and fetched at once: both count.
    await Promise.all([
      handOffs.release(shared.id, "old"),
      handOffs.fetch(shared.id, 0, 0, "alpha"),
      handOffs.fetch(shared.id, 1, 0, "alpha"),
    ]);
    await expect(handOffs.list(shared.id)).rejects.toThrow(/no such hand-off/);
  });

  it("expires after a week: refused at once, removed by the sweep", async () => {
    const made = await handOffs.create([{ file: await file("a.txt", "a"), name: "a.txt" }]);
    now += HAND_OFF_TTL_MS - 1;
    expect(await handOffs.sweep()).toBe(0);
    expect((await handOffs.list(made.id)).files).toHaveLength(1);
    now += 1;
    await expect(handOffs.list(made.id)).rejects.toThrow(/expired/);
    expect(await handOffs.sweep()).toBe(1);
    await expect(stat(path.join(base, made.id))).rejects.toThrow();
  });

  it("refuses ids that aren't a hand-off's", async () => {
    await expect(handOffs.list("../../etc")).rejects.toThrow(/no such hand-off/);
    await expect(handOffs.list("0".repeat(32))).rejects.toThrow(/no such hand-off/);
  });
});
