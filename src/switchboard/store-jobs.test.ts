import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CodeCommandSpec } from "../shared/code-commands.js";
import { formatJobsReport } from "../shared/jobs.js";
import { parseSchedule } from "../shared/schedule.js";
import { type JobMaker, type JobsAction, parseJobsAction } from "../shared/store-jobs.js";
import { Logger } from "../shared/telemetry/logger.js";
import type { LogRecord } from "../shared/telemetry/otlp.js";
import type { RunOutcome } from "./code-commands.js";
import { type ClockJob, JobClock } from "./jobs.js";
import { MessageStore } from "./store.js";
import { type JobActor, StoreJobs } from "./store-jobs.js";

const OK: RunOutcome = { ok: true, exitCode: 0, timedOut: false, calls: 1 };
const SPEC = { handler: { type: "code" } } as unknown as CodeCommandSpec;
const SESSION: JobMaker = { kind: "session", identity: "id-1", name: "dev" };
const OWNER_CHAT = 1;
/** The bot owner's session. */
const OPERATOR: JobActor = { owner: { kind: "operator" }, operator: true, by: SESSION };
/** Another OS user's session. */
const ALICE: JobActor = {
  owner: { kind: "os-user", user: "alice" },
  operator: false,
  by: { kind: "session", identity: "id-2", name: "alice-proj" },
};

/**
 * The switchboard's wiring of app.ts in small: a real store, the clock with
 * a timer the test moves, and the config's job `config-job` plus the
 * programs `job:digest` and `command:remind`.
 */
function harness(file: string, start: string, allowedChats = new Set([-100])) {
  let now = Date.parse(start);
  let timer: { at: number; wake: () => void } | undefined;
  const store = MessageStore.open(file);
  const records: LogRecord[] = [];
  const events = new Logger({ level: "debug", sinks: [(record) => records.push(record)] }, "jobs");
  const configJobs = new Map<string, ClockJob>([
    ["config-job", { schedule: parseSchedule("0 3 * * *", "UTC") }],
  ]);
  const specs = new Map<string, CodeCommandSpec>([
    ["job:digest", SPEC],
    ["command:remind", SPEC],
  ]);
  const clockJobs = new Map<string, ClockJob>(configJobs);
  const runs: string[] = [];
  const told: string[] = [];
  let storeJobs: StoreJobs | undefined;
  const clock = new JobClock({
    jobs: clockJobs,
    runs: store.jobs,
    now: () => now,
    events,
    tellOwner: (text) => told.push(text),
    run: async (name, scheduled) => {
      const at = new Date(scheduled).toISOString().slice(11, 16);
      if (configJobs.has(name)) {
        runs.push(`${name} ${at}`);
        return OK;
      }
      const made = (storeJobs as StoreJobs).resolve(name);
      if ("refused" in made) {
        return { ok: false, refused: made.refused };
      }
      runs.push(
        `${name} ${at} ${made.program.kind}:${made.program.name} ${made.chatId ?? "owner"}`,
      );
      return OK;
    },
    setTimer: (ms, wake) => {
      const mine = { at: now + ms, wake };
      timer = mine;
      return () => {
        if (timer === mine) {
          timer = undefined;
        }
      };
    },
  });
  storeJobs = new StoreJobs({
    store: store.storeJobs,
    runs: store.jobs,
    configHas: (name) => configJobs.has(name),
    programOf: (program) => specs.get(`${program.kind}:${program.name}`),
    canSendTo: (chatId) => allowedChats.has(chatId),
    ownerChatId: OWNER_CHAT,
    clock: clockJobs,
    changed: () => clock.rescheduled(),
    removed: (name) => clock.forget(name),
    events,
    now: () => now,
  });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const jobs = storeJobs;
  return {
    store,
    clock,
    jobs,
    runs,
    told,
    programs: specs,
    configJobs,
    apply: (action: unknown, actor: JobActor = OPERATOR) =>
      jobs.apply(parseJobsAction(action) as JobsAction, actor),
    report: () => ({ jobs: [...clock.list(), ...jobs.idle()] }),
    events: (name: string) =>
      records.filter((record) => record.event === name).map((record) => record.attributes),
    start() {
      jobs.load();
      clock.start();
    },
    async to(time: string) {
      const target = Date.parse(time);
      while (timer !== undefined && timer.at <= target) {
        const due = timer;
        timer = undefined;
        now = due.at;
        due.wake();
        await settle();
      }
      now = target;
    },
    close() {
      clock.stop();
      store.close();
    },
  };
}

describe("jobs made at runtime", () => {
  let dir: string;
  let file: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-store-jobs-"));
    file = path.join(dir, "bot.sqlite");
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("runs a job made at runtime by the config jobs' clock, and keeps it across restarts", async () => {
    const h = harness(file, "2026-12-26T10:00:30Z");
    h.start();
    expect(
      h.apply({
        kind: "create",
        job: {
          name: "digest-chat",
          schedule: "*/15 * * * *",
          timezone: "UTC",
          program: "job:digest",
          chatId: -100,
        },
      }),
    ).toBe("Made job digest-chat: */15 * * * *, runs job:digest.");
    // Created at 10:00:30: 10:00 began before it, so its first turn is 10:15.
    await h.to("2026-12-26T10:31:00Z");
    expect(h.runs).toEqual([
      "digest-chat 10:15 job:digest -100",
      "digest-chat 10:30 job:digest -100",
    ]);
    const view = h.report().jobs.find((job) => job.name === "digest-chat");
    expect(view).toMatchObject({
      source: "store",
      program: "job:digest",
      madeBy: "session dev",
      chatId: -100,
      next: "2026-12-26T10:45:00.000Z",
      last: { outcome: "ok", scheduled: "2026-12-26T10:30:00.000Z" },
    });
    expect(h.report().jobs.find((job) => job.name === "config-job")?.source).toBeUndefined();
    expect(h.events("job.made")).toEqual([
      expect.objectContaining({ job: "digest-chat", program: "job:digest", by: "id-1" }),
    ]);
    h.close();

    // A restart: the job is read from the store, and its run for 10:45 comes.
    const again = harness(file, "2026-12-26T10:40:00Z");
    again.start();
    await again.to("2026-12-26T10:46:00Z");
    expect(again.runs).toEqual(["digest-chat 10:45 job:digest -100"]);
    again.close();
  });

  it("has no turns from before it was made: no catch-up of minutes before then", async () => {
    const h = harness(file, "2026-12-26T10:00:00Z");
    h.start();
    // The clock slept on (no jobs of the minute until 03:00): a job made now starts on its next minute.
    await h.to("2026-12-26T10:07:10Z");
    h.apply({
      kind: "create",
      job: { name: "every", schedule: "* * * * *", program: "command:remind" },
    });
    await h.to("2026-12-26T10:09:30Z");
    expect(h.runs).toEqual([
      "every 10:08 command:remind owner",
      "every 10:09 command:remind owner",
    ]);
    h.close();
  });

  it("refuses a config job's name, a program the config lacks, a chat the bot can't post in", () => {
    const h = harness(file, "2026-12-26T10:00:00Z");
    h.start();
    const create = (job: Record<string, unknown>) => () =>
      h.apply({ kind: "create", job: { schedule: "0 9 * * *", program: "job:digest", ...job } });
    expect(create({ name: "config-job" })).toThrow(/config's jobs win/);
    expect(create({ name: "x", program: "job:nope" })).toThrow(/the config has no job nope/);
    expect(create({ name: "x", program: "command:nope" })).toThrow(/no code command nope/);
    expect(create({ name: "x", chatId: -5 })).toThrow(/may not post in chat -5/);
    expect(() =>
      h.apply({
        kind: "create",
        job: { name: "x", schedule: "0 9 * * *", program: "/etc/passwd" },
      }),
    ).toThrow(/is not a command's name/);
    expect(() =>
      h.apply({ kind: "create", job: { name: "x", schedule: "0 9 * * *", program: "./run.mjs" } }),
    ).toThrow(/is not "job:<name>"/);
    create({ name: "x" })();
    expect(create({ name: "x" })).toThrow(/exists already/);
    expect(() =>
      h.apply({ kind: "update", job: { name: "config-job", schedule: "1 * * * *" } }),
    ).toThrow(/a job of the config: change it there/);
    expect(() => h.apply({ kind: "remove", name: "config-job" })).toThrow(/a job of the config/);
    h.close();
  });

  it("updates what it is given, and removes a job with its runs", async () => {
    const h = harness(file, "2026-12-26T10:00:30Z");
    h.start();
    h.apply({ kind: "create", job: { name: "d", schedule: "5 * * * *", program: "job:digest" } });
    await h.to("2026-12-26T10:06:00Z");
    expect(
      h.apply({ kind: "update", job: { name: "d", schedule: "10 * * * *", chatId: -100 } }),
    ).toBe("Changed job d: 10 * * * *, runs job:digest.");
    await h.to("2026-12-26T10:11:00Z");
    expect(h.runs).toEqual(["d 10:05 job:digest owner", "d 10:10 job:digest -100"]);
    expect(h.apply({ kind: "remove", name: "d" })).toBe("Removed job d.");
    expect(h.store.jobs.lastRun("d")).toBeUndefined();
    expect(h.store.storeJobs.get("d")).toBeUndefined();
    await h.to("2026-12-26T11:11:00Z");
    expect(h.runs).toHaveLength(2);
    expect(() => h.apply({ kind: "remove", name: "d" })).toThrow(/no job named d/);
    h.close();
  });

  it("checks the program and the chat again at each run: one gone fails, and the owner hears once", async () => {
    const allowed = new Set([-100]);
    const h = harness(file, "2026-12-26T10:00:30Z", allowed);
    h.start();
    h.apply({
      kind: "create",
      job: { name: "d", schedule: "*/5 * * * *", program: "job:digest", chatId: -100 },
    });
    allowed.delete(-100);
    await h.to("2026-12-26T10:11:00Z");
    expect(h.runs).toEqual([]);
    expect(h.told).toEqual([
      expect.stringMatching(/The job d failed: the bot may not post in chat -100/),
    ]);
    allowed.add(-100);
    h.programs.delete("job:digest");
    await h.to("2026-12-26T10:16:00Z");
    expect(h.report().jobs.find((job) => job.name === "d")?.last).toMatchObject({
      outcome: "failed",
      error: expect.stringMatching(/the config has no job digest/),
    });
    expect(h.told).toHaveLength(1);
    h.close();
  });

  it("doesn't run a kept job whose name the config took since: listed, with why", () => {
    const first = harness(file, "2026-12-26T10:00:00Z");
    first.start();
    first.apply({
      kind: "create",
      job: { name: "later", schedule: "0 9 * * *", program: "job:digest" },
    });
    first.close();

    const h = harness(file, "2026-12-26T10:00:00Z");
    h.configJobs.set("later", { schedule: parseSchedule("0 4 * * *", "UTC") });
    h.start();
    expect(h.events("job.shadowed")).toEqual([
      expect.objectContaining({ job: "later", program: "job:digest" }),
    ]);
    const views = h.report().jobs.filter((job) => job.name === "later");
    expect(views).toHaveLength(1);
    expect(views[0]).toMatchObject({
      source: "store",
      problem: expect.stringMatching(/config has a job/),
    });
    expect(formatJobsReport(h.report())).toMatch(
      /not running: the config has a job of the same name/,
    );
    expect(() =>
      h.apply({ kind: "update", job: { name: "later", schedule: "1 * * * *" } }),
    ).toThrow(/remove this one instead/);
    h.apply({ kind: "remove", name: "later" });
    expect(h.report().jobs.filter((job) => job.name === "later")).toEqual([]);
    h.close();
  });

  it("lets a program touch only the jobs that run itself, never unjailing", () => {
    const h = harness(file, "2026-12-26T10:00:00Z");
    h.start();
    const program = { kind: "job" as const, name: "digest" };
    const actor: JobActor = {
      owner: { kind: "operator" },
      operator: false,
      by: { kind: "program", program },
      program,
    };
    h.apply({
      kind: "create",
      job: { name: "other", schedule: "0 9 * * *", program: "command:remind" },
    });
    const create = (job: Record<string, unknown>) =>
      parseJobsAction({ kind: "create", job: { schedule: "0 9 * * *", ...job } });
    expect(h.jobs.apply(create({ name: "mine", program: "job:digest" }), actor)).toMatch(
      /Made job mine/,
    );
    expect(() =>
      h.jobs.apply(create({ name: "theirs", program: "command:remind" }), actor),
    ).toThrow(/only the jobs that run itself/);
    expect(() =>
      h.jobs.apply(create({ name: "free", program: "job:digest", unjailed: true }), actor),
    ).toThrow(/only the bot's owner sets unjailed/);
    expect(() => h.jobs.apply(parseJobsAction({ kind: "remove", name: "other" }), actor)).toThrow(
      /only the jobs that run itself/,
    );
    expect(() =>
      h.jobs.apply(
        parseJobsAction({ kind: "update", job: { name: "mine", program: "command:remind" } }),
        actor,
      ),
    ).toThrow(/only the jobs that run itself/);
    // Its owner is the program's, the operator's.
    const mine = h.report().jobs.find((job) => job.name === "mine");
    expect(mine).toMatchObject({ madeBy: "program job:digest", owner: "operator" });
    expect(mine?.unjailed).toBeUndefined();
    h.close();
  });

  it("keeps unjailed and shows it, and runs the job the same either way while there is no jail", async () => {
    const h = harness(file, "2026-12-26T10:00:30Z");
    h.start();
    expect(
      h.apply({
        kind: "create",
        job: { name: "boxed", schedule: "*/5 * * * *", program: "job:digest", unjailed: false },
      }),
    ).toBe("Made job boxed: */5 * * * *, runs job:digest.");
    await h.to("2026-12-26T10:06:00Z");
    expect(h.runs).toEqual(["boxed 10:05 job:digest owner"]);
    const boxed = h.report().jobs.find((job) => job.name === "boxed");
    expect(boxed).toMatchObject({ source: "store", unjailed: false });
    expect(boxed?.problem).toBeUndefined();
    expect(formatJobsReport(h.report())).toMatch(
      /• boxed: [^\n]*\n(.*\n)*\s+unjailed: false \(no effect until there is a jail\)/,
    );
    // A change by anyone but the operator clears it: the operator sets it again.
    const program = { kind: "job" as const, name: "digest" };
    h.jobs.apply(
      parseJobsAction({ kind: "update", job: { name: "boxed", schedule: "1 * * * *" } }),
      {
        owner: { kind: "operator" },
        operator: false,
        by: { kind: "program", program },
        program,
      },
    );
    expect(h.report().jobs.find((job) => job.name === "boxed")?.unjailed).toBeUndefined();
    h.close();
  });

  it("gives another user's job its owner, no unjailing, and nothing it may name yet", () => {
    const h = harness(file, "2026-12-26T10:00:00Z");
    h.start();
    const job = { name: "alices", schedule: "0 9 * * *", program: "job:digest" };
    expect(() => h.apply({ kind: "create", job: { ...job, unjailed: true } }, ALICE)).toThrow(
      /only the bot's owner sets unjailed/,
    );
    expect(() => h.apply({ kind: "create", job }, ALICE)).toThrow(
      /programs of others .* can't be named by jobs yet/,
    );
    // The operator's job is not alice's to change or remove.
    h.apply({ kind: "create", job: { ...job, name: "ops" } });
    expect(() => h.apply({ kind: "remove", name: "ops" }, ALICE)).toThrow(
      /no job named ops of yours/,
    );
    expect(() =>
      h.apply({ kind: "update", job: { name: "ops", schedule: "1 * * * *" } }, ALICE),
    ).toThrow(/no job named ops of yours/);
    h.close();
  });

  it("keeps a job's chat among the chats its program declares", () => {
    const h = harness(file, "2026-12-26T10:00:00Z");
    h.programs.set("job:digest", { ...SPEC, capabilities: { calls: ["send"], chats: [-100] } });
    h.start();
    const job = { name: "d", schedule: "0 9 * * *", program: "job:digest" };
    expect(() => h.apply({ kind: "create", job })).toThrow(
      /chat 1 is not among the chats the program declares/,
    );
    expect(h.apply({ kind: "create", job: { ...job, chatId: -100 } })).toMatch(/Made job d/);
    h.programs.set("job:digest", { ...SPEC, capabilities: { calls: ["send"], chats: ["owner"] } });
    expect(h.jobs.resolve("d")).toEqual({
      refused: expect.stringMatching(/chat -100 is not among the chats the program declares/),
    });
    h.close();
  });
});

describe("the store's jobs made at runtime", () => {
  let dir: string;
  let file: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-store-jobs-"));
    file = path.join(dir, "bot.sqlite");
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("upgrades a schema 85 store: it gains the table, empty", () => {
    MessageStore.open(file).close();
    const db = new DatabaseSync(file);
    db.exec("DROP TABLE store_jobs; PRAGMA user_version = 85;");
    db.close();

    const store = MessageStore.open(file);
    expect(store.storeJobs.all()).toEqual([]);
    const spec = { schedule: "0 9 * * *", program: { kind: "job" as const, name: "digest" } };
    store.storeJobs.put(
      "d",
      spec,
      { kind: "sandbox", profile: "kids", creator: 5 },
      { kind: "terminal" },
      100,
    );
    // A change keeps the owner it was made with.
    store.storeJobs.put("d", spec, { kind: "operator" }, { kind: "terminal" }, 200);
    expect(store.storeJobs.get("d")).toEqual({
      name: "d",
      spec,
      owner: { kind: "sandbox", profile: "kids", creator: 5 },
      madeBy: { kind: "terminal" },
      createdAt: 100,
      updatedAt: 200,
    });
    store.close();
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 86 });
    check.close();
  });
});
