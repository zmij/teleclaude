import { describe, expect, it } from "vitest";
import { parseJobProgram, parseJobsAction } from "./store-jobs.js";

describe("jobs made at runtime: parsing", () => {
  it("reads a program by name, never a path", () => {
    expect(parseJobProgram("job:digest")).toEqual({ kind: "job", name: "digest" });
    expect(parseJobProgram("command:remind")).toEqual({ kind: "command", name: "remind" });
    expect(parseJobProgram("/remind")).toEqual({ kind: "command", name: "remind" });
    for (const bad of ["digest", "job:../x", "command:a/b", "job:", "./main.mjs", 7]) {
      expect(() => parseJobProgram(bad)).toThrow();
    }
  });

  it("reads create, update and remove, refusing unknown fields and bad schedules", () => {
    expect(parseJobsAction(undefined)).toEqual({ kind: "list" });
    expect(
      parseJobsAction({
        kind: "create",
        job: {
          name: "d",
          schedule: " 0 9 * * * ",
          program: "job:digest",
          chatId: -100,
          threadId: 4,
        },
      }),
    ).toEqual({
      kind: "create",
      name: "d",
      spec: {
        schedule: "0 9 * * *",
        program: { kind: "job", name: "digest" },
        chatId: -100,
        threadId: 4,
      },
    });
    expect(parseJobsAction({ kind: "update", job: { name: "d", timezone: "UTC" } })).toEqual({
      kind: "update",
      name: "d",
      patch: { timezone: "UTC" },
    });
    expect(parseJobsAction({ kind: "remove", name: "d" })).toEqual({ kind: "remove", name: "d" });
    const refused = [
      { kind: "create", job: { name: "d", program: "job:x" } },
      { kind: "create", job: { name: "d", schedule: "0 9 * * *" } },
      { kind: "create", job: { name: "D", schedule: "0 9 * * *", program: "job:x" } },
      { kind: "create", job: { name: "d", schedule: "0 9 * *", program: "job:x" } },
      {
        kind: "create",
        job: { name: "d", schedule: "0 9 * * *", timezone: "Mars/Base", program: "job:x" },
      },
      { kind: "create", job: { name: "d", schedule: "0 9 * * *", program: "job:x", threadId: 3 } },
      { kind: "create", job: { name: "d", schedule: "0 9 * * *", program: "job:x", handler: {} } },
      { kind: "update", job: { name: "d" } },
      { kind: "remove" },
      { kind: "rename", name: "d" },
    ];
    for (const action of refused) {
      expect(() => parseJobsAction(action)).toThrow();
    }
  });

  it("reads an action as made, as it comes over the wire", () => {
    const made = parseJobsAction({
      kind: "create",
      job: { name: "d", schedule: "0 9 * * *", timezone: "UTC", program: "command:remind" },
    });
    expect(parseJobsAction(JSON.parse(JSON.stringify(made)))).toEqual(made);
    const update = parseJobsAction({ kind: "update", job: { name: "d", program: "job:x" } });
    expect(parseJobsAction(JSON.parse(JSON.stringify(update)))).toEqual(update);
    expect(() =>
      parseJobsAction({
        kind: "create",
        name: "d",
        spec: { schedule: "0 9 * * *", program: { kind: "job", name: "../x" } },
      }),
    ).toThrow();
  });
});
