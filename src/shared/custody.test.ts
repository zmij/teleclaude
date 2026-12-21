import { describe, expect, it } from "vitest";
import {
  CustodyError,
  custodianPaths,
  custodyPaths,
  parseCustodianReply,
  parseCustodianRequest,
  parseCustody,
  readingOut,
  setupTokenFile,
  unknownRequestOf,
} from "./custody.js";

const FILE = "/home/u/.config/teleclaude/custody.yaml";

describe("custodyPaths", () => {
  it("puts custody next to the central config", () => {
    expect(custodyPaths("/home/u", {})).toEqual({
      file: "/home/u/.config/teleclaude/custody.yaml",
      dir: "/home/u/.config/teleclaude/custody",
    });
    const paths = custodyPaths("/home/u", { XDG_CONFIG_HOME: "/cfg" });
    expect(paths.file).toBe("/cfg/teleclaude/custody.yaml");
    expect(setupTokenFile(paths, "sfp")).toBe("/cfg/teleclaude/custody/sfp/setup-token");
    expect(custodianPaths("/run/user/1/teleclaude").socket).toBe(
      "/run/user/1/teleclaude/custodian.sock",
    );
  });
});

describe("parseCustody", () => {
  it("reads the plans as the file has them, created as written", () => {
    const custody = parseCustody(
      `plans:
  sfp:
    provider: claude
    kind: setup-token        # custody/sfp/setup-token
    created: 2026-12-16
  later:
    provider: codex
    kind: proxy
`,
      FILE,
    );
    expect([...custody.plans.values()]).toEqual([
      { name: "sfp", provider: "claude", kind: "setup-token", created: "2026-12-16", allow: [] },
      { name: "later", provider: "codex", kind: "proxy", allow: [] },
    ]);
    expect(custody.warnings).toEqual([]);
  });

  it("reads the model tools a plan allows, each once, and refuses one it doesn't know", () => {
    const custody = parseCustody(
      `plans:
  images:
    provider: codex
    kind: codex-home
    allow: [images.generate, images.generate]
`,
      FILE,
    );
    expect(custody.plans.get("images")).toEqual({
      name: "images",
      provider: "codex",
      kind: "codex-home",
      allow: ["images.generate"],
    });
    expect(() =>
      parseCustody("plans:\n  a: { provider: codex, kind: codex-home, allow: [video] }", FILE),
    ).toThrow(/plans\.a\.allow: "video" is not a model tool \(images\.generate\)/);
    expect(() =>
      parseCustody("plans:\n  a: { provider: codex, kind: codex-home, allow: images }", FILE),
    ).toThrow(/plans\.a\.allow must be a list of model tools/);
  });

  it("takes an empty file, and ignores keys it doesn't know with a warning", () => {
    expect(parseCustody("", FILE).plans.size).toBe(0);
    const custody = parseCustody(
      "poll: 10m\nplans:\n  a: { provider: claude, kind: setup-token, note: x }\n",
      FILE,
    );
    expect(custody.plans.has("a")).toBe(true);
    expect(custody.warnings).toEqual([
      `${FILE}: unknown key poll, ignored`,
      `${FILE}: unknown key plans.a.note, ignored`,
    ]);
  });

  it("refuses what is wrong, naming the file and the key", () => {
    const bad = (text: string) => () => parseCustody(text, FILE);
    expect(bad("plans: [a]")).toThrow(CustodyError);
    expect(bad("plans:\n  ../x: { provider: claude, kind: setup-token }")).toThrow(
      /plans\.\.\.\/x: "\.\.\/x" is not a plan name/,
    );
    expect(bad("plans:\n  a: { provider: gemini, kind: key }")).toThrow(
      /plans\.a\.provider takes claude, codex/,
    );
    expect(bad("plans:\n  a: { provider: claude, kind: login }")).toThrow(
      /a claude plan is a setup-token/,
    );
    expect(bad("plans:\n  a: { provider: claude, kind: setup-token, created: [1] }")).toThrow(
      /plans\.a\.created must be a date/,
    );
    expect(bad("plans: {")).toThrow(/not valid YAML/);
  });
});

describe("the protocol", () => {
  it("takes only well-formed requests", () => {
    expect(parseCustodianRequest({ id: 1, type: "credentials", plan: "sfp" })).toEqual({
      id: 1,
      type: "credentials",
      plan: "sfp",
    });
    expect(parseCustodianRequest({ id: 2, type: "plans" })).toEqual({ id: 2, type: "plans" });
    expect(parseCustodianRequest({ id: 1, type: "credentials", plan: "../x" })).toBeUndefined();
    expect(parseCustodianRequest({ type: "plans" })).toBeUndefined();
    expect(parseCustodianRequest({ id: 1, type: "delete" })).toBeUndefined();
    expect(parseCustodianRequest("plans")).toBeUndefined();
  });

  it("takes a reading of a plan's limits, and a plan listed with one", () => {
    expect(
      parseCustodianRequest({
        id: 4,
        type: "reading",
        plan: "sfp",
        reading: { limited: true, resetsAt: 9, at: 1 },
      }),
    ).toEqual({
      id: 4,
      type: "reading",
      plan: "sfp",
      reading: { limited: true, resetsAt: 9, at: 1 },
    });
    expect(
      parseCustodianRequest({
        id: 4,
        type: "reading",
        plan: "sfp",
        reading: { limited: "yes", at: 1 },
      }),
    ).toBeUndefined();
    expect(parseCustodianReply({ id: 4, ok: true, type: "reading" })).toEqual({
      id: 4,
      ok: true,
      type: "reading",
    });
    expect(readingOut({ limited: true, resetsAt: 10, at: 1 }, 5)).toBe(true);
    expect(readingOut({ limited: true, resetsAt: 10, at: 1 }, 10)).toBe(false);
    expect(readingOut({ limited: false, at: 1 }, 5)).toBe(false);
  });

  it("takes a request to read a plan's limits, and the limits read", () => {
    expect(parseCustodianRequest({ id: 5, type: "read-limits", plan: "images" })).toEqual({
      id: 5,
      type: "read-limits",
      plan: "images",
    });
    expect(parseCustodianRequest({ id: 5, type: "read-limits", plan: "../x" })).toBeUndefined();
    const limits = {
      windows: [{ kind: "five_hour", percentUsed: 42, resetsAt: 1_800_000_000_000 }],
      limited: true,
      resetsAt: 1_800_000_000_000,
      at: 1,
    };
    expect(
      parseCustodianReply({ id: 5, ok: true, type: "limits", plan: "images", limits }),
    ).toEqual({ id: 5, ok: true, type: "limits", plan: "images", limits });
    // None read: no limits.
    expect(parseCustodianReply({ id: 5, ok: true, type: "limits", plan: "images" })).toEqual({
      id: 5,
      ok: true,
      type: "limits",
      plan: "images",
    });
    for (const bad of [
      { ...limits, windows: undefined },
      { ...limits, windows: [{ kind: "", percentUsed: 1 }] },
      { ...limits, windows: [{ kind: "five_hour", percentUsed: -1 }] },
      { ...limits, windows: Array.from({ length: 9 }, () => ({ kind: "w", percentUsed: 1 })) },
      { ...limits, at: undefined },
    ]) {
      expect(
        parseCustodianReply({ id: 5, ok: true, type: "limits", plan: "images", limits: bad }),
      ).toBeUndefined();
    }
  });

  it("names a request of a type it doesn't know, to answer it", () => {
    expect(unknownRequestOf({ id: 6, type: "read-the-future" })).toEqual({
      id: 6,
      type: "read-the-future",
    });
    // A known type with bad fields, or no request at all, is not answered.
    expect(unknownRequestOf({ id: 6, type: "read-limits" })).toBeUndefined();
    expect(unknownRequestOf({ type: "read-the-future" })).toBeUndefined();
    expect(unknownRequestOf("plans")).toBeUndefined();
  });

  it("takes only well-formed replies", () => {
    expect(
      parseCustodianReply({
        id: 1,
        ok: true,
        type: "credentials",
        plan: "sfp",
        provider: "claude",
        token: "fake-token",
      }),
    ).toMatchObject({ ok: true, kind: "setup-token", token: "fake-token" });
    expect(
      parseCustodianReply({
        id: 2,
        ok: true,
        type: "credentials",
        plan: "work",
        provider: "codex",
        kind: "access-token",
        token: "fake-token",
      }),
    ).toMatchObject({ provider: "codex", kind: "access-token" });
    expect(
      parseCustodianReply({
        id: 1,
        ok: true,
        type: "credentials",
        plan: "sfp",
        provider: "claude",
      }),
    ).toBeUndefined();
    expect(
      parseCustodianReply({
        id: 2,
        ok: true,
        type: "credentials",
        plan: "images",
        provider: "codex",
        codexHome: "/home/u/.config/teleclaude/custody/images",
      }),
    ).toMatchObject({ provider: "codex", codexHome: "/home/u/.config/teleclaude/custody/images" });
    expect(
      parseCustodianReply({
        id: 2,
        ok: true,
        type: "credentials",
        plan: "images",
        provider: "codex",
        codexHome: "relative/folder",
      }),
    ).toBeUndefined();
    expect(parseCustodianReply({ id: 1, ok: false, error: "no" })).toEqual({
      id: 1,
      ok: false,
      error: "no",
    });
    expect(
      parseCustodianReply({
        id: 3,
        ok: true,
        type: "plans",
        plans: [{ name: "a", provider: "claude", kind: "setup-token" }, { name: 1 }],
      }),
    ).toEqual({
      id: 3,
      ok: true,
      type: "plans",
      plans: [{ name: "a", provider: "claude", kind: "setup-token" }],
      warnings: [],
    });
  });
});
