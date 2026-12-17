import { describe, expect, it } from "vitest";
import { DEFAULT_ROLES, type RoleDefinition, type RolesConfig } from "./roles.js";
import {
  attributionMatches,
  type InstructionsFromEntry,
  peopleAccessOf,
  treatmentOf,
  type WorkAttribution,
} from "./session-trust.js";

type Person = Extract<WorkAttribution, { kind: "person" }>;

const owner: Person = { kind: "person", id: 1, access: "owner" };
const creator: Person = { kind: "person", id: 2, access: "stranger", creator: true };
const dmUser: Person = { kind: "person", id: 3, access: "dm" };
const both: Person = { kind: "person", id: 4, access: "both" };
const stranger: Person = { kind: "person", id: 5, access: "stranger" };
const webhook: WorkAttribution = { kind: "trigger", trigger: "github-webhook" };
const poll: WorkAttribution = { kind: "trigger", trigger: "github-poll" };
const unknown: WorkAttribution = { kind: "unknown" };

function rolesWith(definitions: Record<string, RoleDefinition>): RolesConfig {
  return {
    default: "generic",
    defined: new Map([...DEFAULT_ROLES.defined, ...Object.entries(definitions)]),
  };
}

describe("trust between sessions", () => {
  it("names a person's access levels: the owner is only the owner, both is DM and group", () => {
    expect(peopleAccessOf(owner)).toEqual(["owner"]);
    expect(peopleAccessOf(creator)).toEqual(["creator", "stranger"]);
    expect(peopleAccessOf(both)).toEqual(["dm", "group"]);
    expect(peopleAccessOf({ kind: "person", id: 6, access: "group", creator: true })).toEqual([
      "creator",
      "group",
    ]);
  });

  it("matches people by access, any person without people, triggers only when listed", () => {
    const ownerOrCreator: InstructionsFromEntry = { role: "dev", people: ["owner", "creator"] };
    expect(attributionMatches(ownerOrCreator, owner)).toBe(true);
    expect(attributionMatches(ownerOrCreator, creator)).toBe(true);
    expect(attributionMatches(ownerOrCreator, dmUser)).toBe(false);
    expect(attributionMatches(ownerOrCreator, webhook)).toBe(false);

    const anyone: InstructionsFromEntry = { role: "front-desk" };
    expect(attributionMatches(anyone, stranger)).toBe(true);
    expect(attributionMatches(anyone, owner)).toBe(true);
    // Non-human triggers never match an entry that doesn't list them.
    expect(attributionMatches(anyone, webhook)).toBe(false);
    expect(attributionMatches(anyone, unknown)).toBe(false);

    const hooks: InstructionsFromEntry = { role: "dev", triggeredBy: ["github-webhook"] };
    expect(attributionMatches(hooks, webhook)).toBe(true);
    expect(attributionMatches(hooks, poll)).toBe(false);
    // Without people, any person too: triggered-by adds the triggers.
    expect(attributionMatches(hooks, owner)).toBe(true);
    expect(attributionMatches(hooks, stranger)).toBe(true);
    expect(
      attributionMatches({ role: "dev", triggeredBy: ["github-poll"], people: ["dm"] }, both),
    ).toBe(true);
  });

  it("takes a message as instructions when a role of the recipient trusts the sender's role and work", () => {
    const roles = rolesWith({
      artist: {
        dispatch: "all",
        instructionsFrom: [
          { role: "dev", people: ["owner", "creator"] },
          { role: "front-desk" },
          { role: "dev", people: ["owner"], triggeredBy: ["github-webhook"] },
        ],
      },
      dev: { dispatch: "all" },
      critic: { dispatch: "all", instructionsFrom: [{ role: "generic", people: ["owner"] }] },
    });
    expect(treatmentOf(["artist"], ["dev"], owner, roles)).toEqual({
      treatment: "instructions",
      trust: { role: "artist", senderRole: "dev" },
    });
    expect(treatmentOf(["artist"], ["dev"], dmUser, roles)).toEqual({ treatment: "data" });
    expect(treatmentOf(["artist"], ["dev"], webhook, roles).treatment).toBe("instructions");
    expect(treatmentOf(["artist"], ["dev"], poll, roles).treatment).toBe("data");
    expect(treatmentOf(["artist"], ["front-desk"], stranger, roles)).toEqual({
      treatment: "instructions",
      trust: { role: "artist", senderRole: "front-desk" },
    });
    // Unknown work, a role nobody trusts, a recipient whose roles trust nobody: data.
    expect(treatmentOf(["artist"], ["dev"], unknown, roles).treatment).toBe("data");
    expect(treatmentOf(["artist"], ["critic"], owner, roles).treatment).toBe("data");
    expect(treatmentOf(["dev"], ["dev"], owner, roles).treatment).toBe("data");
    expect(treatmentOf([], ["dev"], owner, roles).treatment).toBe("data");
    // A sender holding no role is generic.
    expect(treatmentOf(["dev", "critic"], [], owner, roles)).toEqual({
      treatment: "instructions",
      trust: { role: "critic", senderRole: "generic" },
    });
  });
});
