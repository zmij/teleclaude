import { describe, expect, it } from "vitest";
import {
  parseRouteSpec,
  type Route,
  RouteError,
  type RouteSpecOptions,
  routeDefinition,
  routeNames,
} from "./routes.js";

const files: Record<string, string> = { "/i/delegate.md": "  Be thorough.\n", "/i/empty.md": " " };

function options<R extends Route>(
  allowed: readonly R[],
  extra: Partial<RouteSpecOptions<R>> = {},
): RouteSpecOptions<R> {
  return {
    allowed,
    default: allowed[0] as R,
    readInstructions: (value) => {
      const text = files[value as string];
      if (text === undefined) {
        throw new Error(`no file ${String(value)}`);
      }
      return text;
    },
    ...extra,
  };
}

const ALL: readonly Route[] = ["agent", "delegate", "triage", "deterministic"];

describe("parseRouteSpec", () => {
  it("takes the default route when none is given", () => {
    expect(parseRouteSpec({}, "x", options(["deterministic", "triage"]))).toEqual({
      route: "deterministic",
    });
  });

  it("keeps a definition per helper route, so one entry defines both", () => {
    const spec = parseRouteSpec(
      {
        route: "triage",
        triage: { instructions: "Be brief.", model: "haiku" },
        delegate: { "instructions-file": "/i/delegate.md" },
      },
      "x",
      options(ALL),
    );
    expect(spec).toEqual({
      route: "triage",
      triage: { instructions: "Be brief.", model: "haiku" },
      delegate: { instructions: "Be thorough." },
    });
    expect(routeDefinition(spec)).toEqual({ instructions: "Be brief.", model: "haiku" });
  });

  it("reads flat instructions and model as the chosen route's definition", () => {
    expect(
      parseRouteSpec(
        { route: "delegate", instructions: " Help. ", model: "sonnet" },
        "x",
        options(ALL),
      ),
    ).toEqual({ route: "delegate", delegate: { instructions: "Help.", model: "sonnet" } });
  });

  it("refuses what doesn't fit", () => {
    const all = options(ALL);
    const cases: [Record<string, unknown>, RegExp][] = [
      [{ route: "shout" }, /route must be one of agent, delegate, triage, deterministic/],
      [{ route: "triage" }, /route triage needs instructions/],
      [{ route: "delegate", delegate: { model: "haiku" } }, /needs instructions/],
      [{ route: "triage", triage: { instructions: "a", tone: "warm" } }, /unknown key "tone"/],
      [{ route: "triage", triage: "be nice" }, /must be a map/],
      [{ route: "agent", instructions: "x" }, /apply only to route delegate or triage/],
      [{ route: "triage", instructions: "a", "instructions-file": "/i/delegate.md" }, /not both/],
      [{ route: "triage", "instructions-file": "/i/empty.md" }, /is empty/],
      [{ route: "triage", triage: { instructions: "a" }, instructions: "b" }, /leave out the flat/],
      [{ route: "triage", instructions: "a", model: "" }, /model must be a model name/],
    ];
    for (const [map, error] of cases) {
      expect(() => parseRouteSpec(map, "x", all)).toThrow(error);
    }
  });

  it("reads the target session by name (#225)", () => {
    expect(parseRouteSpec({ route: "agent", session: " design " }, "x", options(ALL))).toEqual({
      route: "agent",
      session: "design",
    });
    expect(() => parseRouteSpec({ route: "agent", session: 3 }, "x", options(ALL))).toThrow(
      /x\.session must be a session's name/,
    );
    expect(() => parseRouteSpec({ route: "agent", session: "" }, "x", options(ALL))).toThrow(
      /x\.session/,
    );
    expect(() => parseRouteSpec({ route: "agent", session: "a\nb" }, "x", options(ALL))).toThrow(
      /x\.session/,
    );
  });

  it("refuses a route the setting doesn't allow, with the reason", () => {
    const welcome = options(["deterministic", "triage", "delegate"] as const, {
      refused: { agent: "never the main session" },
    });
    expect(() => parseRouteSpec({ route: "agent" }, "w", welcome)).toThrow(
      /w\.route: agent is not allowed here \(never the main session\); use deterministic, triage, delegate/,
    );
    expect(() =>
      parseRouteSpec({ delegate: { instructions: "x" } }, "w", options(["deterministic"] as const)),
    ).toThrow(RouteError);
  });
});

describe("role:", () => {
  it("names a role beside or instead of a session", () => {
    expect(parseRouteSpec({ role: "reviewer" }, "x", options(ALL))).toEqual({
      route: "agent",
      role: "reviewer",
    });
    expect(
      parseRouteSpec({ session: "design", role: "reviewer" }, "x", options(ALL)),
    ).toMatchObject({ session: "design", role: "reviewer" });
    expect(() => parseRouteSpec({ role: "generic" }, "x", options(ALL))).toThrow(
      /x\.role: generic means no role/,
    );
    expect(() => parseRouteSpec({ role: 3 }, "x", options(ALL))).toThrow(/x\.role must be/);
  });

  it("routeNames keeps only the names given", () => {
    expect(routeNames(undefined)).toEqual({});
    expect(routeNames({ role: "a" })).toEqual({ role: "a" });
    expect(routeNames({ session: "s", role: "a" })).toEqual({ session: "s", role: "a" });
  });
});
