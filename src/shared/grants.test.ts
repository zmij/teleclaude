import { describe, expect, it } from "vitest";
import { parseConfig } from "./config.js";
import { configGrantFor, type GrantEntry, grantForOf, subjectKey, subjectOfKey } from "./grants.js";
import { parseWorkAttribution } from "./session-trust.js";

const TOKEN = "111111:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const OWNER = 1;

const bot = (extra: string) =>
  parseConfig(
    `telegram:\n  a:\n    api-key: "${TOKEN}"\n    owner-id: ${OWNER}\n${extra}`,
  ).bots.get("a");

describe("grants: in the bot config", () => {
  it("reads the grants given in advance, by capability", () => {
    const config = bot(
      [
        "    roles:",
        "      artist: { dispatch: all }",
        "    sandboxes:",
        "      helpers: {}",
        "    grants:",
        "      images.generate:",
        "        - { people: [creator, dm] }",
        "        - { role: artist }",
        "        - { sandbox: helpers }",
        "        - { person: 123456789 }",
      ].join("\n"),
    );
    expect(config?.grants?.get("images.generate")).toEqual([
      { people: ["creator", "dm"] },
      { role: "artist" },
      { sandbox: "helpers" },
      { person: 123456789 },
    ]);
    expect(bot("")?.grants).toBeUndefined();
    expect(bot("    grants:\n      images.generate: []\n")?.grants).toBeUndefined();
    // The front desk is always a role.
    expect(
      bot("    grants:\n      images.generate: [{ role: front-desk }]\n")?.grants,
    ).toBeDefined();
  });

  it("refuses an unknown capability, role, profile or access level, and mixed entries", () => {
    expect(() => bot("    grants:\n      video.make: [{ person: 5 }]\n")).toThrow(
      /grants\.video\.make: video\.make is not a capability \(images\.generate\)/,
    );
    expect(() => bot("    grants:\n      images.generate: [{ role: artist }]\n")).toThrow(
      /grants\.images\.generate\[0\]\.role: artist is not a role the bot defines \(front-desk\)/,
    );
    expect(() => bot("    grants:\n      images.generate: [{ sandbox: helpers }]\n")).toThrow(
      /grants\.images\.generate\[0\]\.sandbox: helpers is not a sandbox profile of the bot \(.*defines none\)/,
    );
    expect(() => bot("    grants:\n      images.generate: [{ people: [admin] }]\n")).toThrow(
      /people: admin is not one of owner, creator, dm, group, stranger/,
    );
    expect(() => bot("    grants:\n      images.generate: [{ people: [] }]\n")).toThrow(
      /people must be a list/,
    );
    expect(() =>
      bot("    grants:\n      images.generate: [{ person: 5, people: [dm] }]\n"),
    ).toThrow(/must have exactly one of people, role, sandbox, person/);
    expect(() => bot("    grants:\n      images.generate: [{ person: -5 }]\n")).toThrow(
      /person must be a person's numeric Telegram user ID/,
    );
    expect(() => bot("    grants:\n      images.generate: { person: 5 }\n")).toThrow(
      /must be a list of entries/,
    );
    expect(() => bot("    grants: [images.generate]\n")).toThrow(/grants must be a map/);
  });
});

describe("whom a call is for", () => {
  it("keys a person, a timer and a watch; denies a peer bot; the terminal is the owner", () => {
    expect(grantForOf({ kind: "person", id: 5, access: "dm" }, OWNER)).toEqual({
      kind: "subject",
      subject: { kind: "person", id: 5 },
      person: { kind: "person", id: 5, access: "dm" },
    });
    expect(grantForOf({ kind: "unknown" }, OWNER)).toEqual({
      kind: "subject",
      subject: { kind: "person", id: OWNER },
      person: { kind: "person", id: OWNER, access: "owner" },
    });
    expect(grantForOf({ kind: "person", id: 5, access: "dm", timer: "tm-1" }, OWNER)).toEqual({
      kind: "subject",
      subject: { kind: "timer", timer: "tm-1", person: 5 },
      person: { kind: "person", id: 5, access: "dm", timer: "tm-1" },
    });
    expect(
      grantForOf({ kind: "trigger", trigger: "github-webhook", watch: "github:o/r" }, OWNER),
    ).toEqual({ kind: "subject", subject: { kind: "watch", watch: "github:o/r" } });
    expect(grantForOf({ kind: "trigger", trigger: "peer-bot", timer: "tm-1" }, OWNER)).toEqual({
      kind: "peer-bot",
    });
    expect(grantForOf({ kind: "trigger", trigger: "telegram-event" }, OWNER)).toEqual({
      kind: "none",
      trigger: "telegram-event",
    });
  });

  it("keeps subjects under keys that read back", () => {
    for (const subject of [
      { kind: "person", id: 5 },
      { kind: "timer", timer: "tm-ab", person: 5 },
      { kind: "watch", watch: "github:o/r" },
    ] as const) {
      const person = subject.kind === "person" ? undefined : subject.person;
      expect(subjectOfKey(subjectKey(subject), person)).toEqual(subject);
    }
    expect(subjectOfKey("person:x")).toBeUndefined();
    expect(subjectOfKey("nobody")).toBeUndefined();
  });

  it("reads a stored attribution's timer and watch, and drops a bad one", () => {
    expect(
      parseWorkAttribution({ kind: "trigger", trigger: "github-poll", watch: "github:o/r" }),
    ).toEqual({ kind: "trigger", trigger: "github-poll", watch: "github:o/r" });
    expect(parseWorkAttribution({ kind: "person", id: 5, access: "dm", timer: "tm-1" })).toEqual({
      kind: "person",
      id: 5,
      access: "dm",
      timer: "tm-1",
    });
    expect(
      parseWorkAttribution({ kind: "trigger", trigger: "github-poll", watch: "has space" }),
    ).toEqual({ kind: "trigger", trigger: "github-poll" });
  });
});

describe("the config's grants matching a call", () => {
  const entries: GrantEntry[] = [{ people: ["creator"] }, { role: "artist" }];
  it("matches people and person on a person's call only, role and sandbox on any", () => {
    const creator = grantForOf({ kind: "person", id: 5, access: "dm", creator: true }, OWNER);
    expect(configGrantFor(entries, { for: creator })).toEqual({ people: ["creator"] });
    const dm = grantForOf({ kind: "person", id: 6, access: "dm" }, OWNER);
    expect(configGrantFor(entries, { for: dm })).toBeUndefined();
    expect(configGrantFor(entries, { for: dm, role: "artist" })).toEqual({ role: "artist" });
    expect(configGrantFor([{ person: 6 }], { for: dm })).toEqual({ person: 6 });
    // A timer set for the creator is keyed on the timer: people don't match it.
    const timer = grantForOf(
      { kind: "person", id: 5, access: "dm", creator: true, timer: "tm-1" },
      OWNER,
    );
    expect(configGrantFor(entries, { for: timer })).toBeUndefined();
    expect(configGrantFor([{ sandbox: "helpers" }], { for: timer, sandbox: "helpers" })).toEqual({
      sandbox: "helpers",
    });
    const owner = grantForOf({ kind: "unknown" }, OWNER);
    expect(configGrantFor([{ people: ["owner"] }], { for: owner })).toEqual({
      people: ["owner"],
    });
  });
});
