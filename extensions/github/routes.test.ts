import { describe, expect, it } from "vitest";
import type { ApproveButtons } from "./approve.js";
import { githubReadRoute, githubUserRoute, routeRepo } from "./routes.js";

const deps = {
  proxy: () => undefined,
  users: () => undefined,
  approve: {} as ApproveButtons,
  push: () => {},
};

describe("GitHub route types", () => {
  it("read with GET only, for a well-formed repository and nothing else", () => {
    const read = githubReadRoute(deps);
    expect(read.methods).toEqual(["GET"]);
    expect(read.check({ repo: "Zmij/TeleClaude" })).toEqual([]);
    expect(read.check({ repo: "../evil" }).join()).toMatch(/repo must be/);
    expect(read.check({ repo: "zmij/teleclaude", token: "x" }).join()).toMatch(/token/);
    expect(routeRepo({ repo: "Zmij/TeleClaude" })).toBe("zmij/teleclaude");
  });

  it("sign people in with GET and POST, telling the owner or a chat", () => {
    const user = githubUserRoute(deps);
    expect(user.methods).toEqual(["GET", "POST"]);
    expect(user.check({ repo: "o/r", notify: "owner" })).toEqual([]);
    expect(user.check({ repo: "o/r", notify: -100 })).toEqual([]);
    expect(user.check({ repo: "o/r", notify: "session" }).join()).toMatch(
      /notify must be "owner" or a chat id/,
    );
  });
});
