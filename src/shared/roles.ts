/**
 * Roles (docs/design/roles.md, #255): what a session is for on a bot. The bot
 * config defines them; the owner gives them to sessions, per bot and session.
 * `generic` means no role; `front-desk` is built in.
 */

import type { CodeCommandSpec } from "./code-commands.js";
import type { FilterCondition } from "./session-filter.js";
import type { InstructionsFromEntry } from "./session-trust.js";

/** No role: a session holding no other role is generic. */
export const GENERIC_ROLE = "generic";

/** The built-in role whose active holder is the bot's front desk (the catch-all). */
export const FRONT_DESK_ROLE = "front-desk";

/** A role's name: lowercase letters, digits and dashes, starting with a letter. */
export const ROLE_NAME = /^[a-z][a-z0-9-]{0,31}$/;

/** How a message for a role picks among the sessions holding it. */
export type RoleDispatch = "one-active" | "all" | "first-available" | "round-robin" | "pick";

export const ROLE_DISPATCHES: readonly RoleDispatch[] = [
  "one-active",
  "all",
  "first-available",
  "round-robin",
  "pick",
];

/** What happens to a message for a role when no holder is online. */
export type RoleOffline = "hold" | "front-desk";

export const ROLE_OFFLINES: readonly RoleOffline[] = ["hold", "front-desk"];

/**
 * Where a `pick` role's holder is chosen (`pick:`): by the owner's code
 * (`deterministic`: a `handler:`, run as a code command's is), or by a small
 * model in an available session's plugin (`triage`, with its instructions and
 * model, as a triage route has). A deterministic pick without a handler is a
 * misconfiguration: the role is routed as `first-available`.
 */
export type RolePick =
  | { route: "deterministic"; handler?: CodeCommandSpec }
  | { route: "triage"; instructions: string; model?: string };

/** How long a deterministic pick's handler has, unless its `limits.timeout` says otherwise. */
export const PICK_DEADLINE_MS = 10_000;
/** How long a triage pick has: a model call in a session's plugin. */
export const PICK_TRIAGE_DEADLINE_MS = 30_000;

/**
 * Instructions for sessions (#255): short text in the config (`instructions`),
 * or a file (`instructions-file`), read each time they are sent so an edited
 * file reaches the sessions without a restart.
 */
export type InstructionsSource = { text: string } | { file: string };

/**
 * A role's tool rules (#255): what its holders may never call (`deny`) and
 * what they may call without being asked (`allow`), in Claude Code's
 * permission rule syntax (`Bash`, `Bash(git push:*)`, `mcp__github__*`).
 */
export interface RoleTools {
  allow: string[];
  deny: string[];
}

/** A role's response policy (docs/design/fan-out.md, "Response policies"). */
export type RoleResponse = "each" | "collect" | "one";
export const ROLE_RESPONSES: readonly RoleResponse[] = ["each", "collect", "one"];

/** One role in the bot config's `roles:`. */
export interface RoleDefinition {
  dispatch: RoleDispatch;
  /**
   * What its holders must have (`require:`) or should have (`prefer:`): conditions on their
   * facts and capabilities (docs/design/session-metadata.md). A holder without them is a
   * warning to the owner; who gets the role's work doesn't change.
   */
  require?: FilterCondition[];
  prefer?: FilterCondition[];
  /**
   * How its holders answer what reaches all of them (its `all` dispatch,
   * `@all:<role>`, a multicast to it): `each` (unset), `collect`, the
   * switchboard gathering their answers into one, or `one`, one holder
   * claiming it and answering (docs/design/fan-out.md).
   */
  response?: RoleResponse;
  /**
   * `response: one` only: how long a claim holds before its holder answers
   * (`claim-expiry:`, ms); then another holder may claim. Unset: a claim holds
   * until its holder answers.
   */
  claimExpiry?: number;
  /** Unset: the bot's `offline:`. */
  offline?: RoleOffline;
  /** `dispatch: pick` only: where the holder is chosen; unset: misconfigured (routed as first-available). */
  pick?: RolePick;
  /** What its holders are told to do as this role (#255); the front desk has built-in ones. */
  instructions?: InstructionsSource;
  /** Its holders' tool rules (#255). */
  tools?: RoleTools;
  /**
   * Its holders may edit the bot's settings through the extensions' settings
   * API and the tools built on it (`settings: true`). A sandbox session has
   * it only through a role its profile or creator gives it in the config.
   */
  settings?: boolean;
  /**
   * The GitHub App its holders act as (`github-app:`, one of the bot's
   * `extensions.github.apps`): the GitHub extension mints their tokens with it
   * (extensions/github/README.md#whom-sessions-act-as).
   */
  githubApp?: string;
  /**
   * Whose messages its holders take as instructions (`instructions-from:`,
   * docs/design/multi-session.md#trust-between-sessions): sessions holding a
   * role, working for these people or started by these triggers. Every other
   * session message is data to them.
   */
  instructionsFrom?: InstructionsFromEntry[];
}

/** The bot config's `roles:`: the default role and the defined ones (the front desk among them). */
export interface RolesConfig {
  /** The role a session holds when none is set; `generic` unless set. */
  default: string;
  /** Every role that can be given, by name; always has `front-desk`. */
  defined: ReadonlyMap<string, RoleDefinition>;
  /** The bot-wide instructions every session on the bot gets (the bot config's `instructions:`). */
  instructions?: InstructionsSource;
}

/**
 * What the front desk is told when the bot config gives it no instructions of
 * its own (#255).
 */
export const FRONT_DESK_INSTRUCTIONS =
  "You hold the front desk: whatever no rule routes to a particular session comes to you " +
  "(General and Status in the owner's private chat, other people's private chats, " +
  "unaddressed work). Answer what you can yourself. When another attached session is meant " +
  "for the work (its role or its topic fits better), say so and pass it on with session_send " +
  "rather than doing that session's job. Keep the owner informed of anything you could not " +
  "handle.";

/**
 * What a session is told and allowed on one bot (#255): the bot-wide
 * instructions, then each held role's in order, and the tool rules of its
 * roles together. Texts are the owner's; a file that can't be read is left
 * out and named in `problems`.
 */
export interface SessionGuidance {
  /** The bot-wide instructions. */
  instructions?: string;
  /** The roles it holds, each with its instructions (absent: the role has none). */
  roles: { role: string; instructions?: string }[];
  /** Its roles' tool rules together. */
  tools: RoleTools;
  /** Instruction files that could not be read, with why. */
  problems?: string[];
  /** A sandbox session's (docs/design/sandboxes.md): whose sandbox it is, and its instructions. */
  sandbox?: SandboxGuidance;
}

/**
 * What a sandbox session is told (docs/design/sandboxes.md): its profile,
 * its creator (or the creators a `per: profile` session serves), and the
 * profile's and creator's instructions, after the bot-wide ones.
 */
export interface SandboxGuidance {
  profile: string;
  /** The creator whose messages are instructions here; none in a shared session. */
  creator?: { id: number; name: string };
  /** A `per: profile` session's creators: each one's messages are instructions here. */
  creators?: { id: number; name: string }[];
  /** It may hold the front desk. */
  frontDesk?: boolean;
  /** It has a topic in the owner's DM (`owner-terminal`). */
  ownerTerminal?: boolean;
  instructions?: string;
  creatorInstructions?: string;
}

/**
 * A session's guidance on a bot from the roles it holds (#255). `generic`
 * (none held) gets only the bot-wide instructions; the front desk gets its
 * own, or the built-in ones. `read` reads an instruction file.
 */
export function guidanceFor(
  held: readonly string[],
  roles: RolesConfig,
  read: (file: string) => string,
): SessionGuidance {
  const problems: string[] = [];
  const text = (source: InstructionsSource | undefined): string | undefined => {
    if (source === undefined) {
      return undefined;
    }
    if ("text" in source) {
      return source.text;
    }
    try {
      return read(source.file);
    } catch (error) {
      problems.push(`${source.file}: ${(error as Error).message}`);
      return undefined;
    }
  };
  const allow: string[] = [];
  const deny: string[] = [];
  const shown: SessionGuidance["roles"] = [];
  for (const role of held) {
    const definition = roles.defined.get(role);
    const own = text(definition?.instructions);
    const instructions = own ?? (role === FRONT_DESK_ROLE ? FRONT_DESK_INSTRUCTIONS : undefined);
    shown.push({ role, ...(instructions !== undefined && { instructions }) });
    for (const rule of definition?.tools?.allow ?? []) {
      if (!allow.includes(rule)) {
        allow.push(rule);
      }
    }
    for (const rule of definition?.tools?.deny ?? []) {
      if (!deny.includes(rule)) {
        deny.push(rule);
      }
    }
  }
  const instructions = text(roles.instructions);
  return {
    ...(instructions !== undefined && { instructions }),
    roles: shown,
    tools: { allow, deny },
    ...(problems.length > 0 && { problems }),
  };
}

/**
 * One role's instructions (#255): its own, or for the front desk the built-in
 * ones; undefined when it has none, or its file can't be read (`problem` is
 * told why). Sent with a role's work to a session that does not hold the role.
 */
export function roleInstructions(
  role: string,
  roles: RolesConfig,
  read: (file: string) => string,
  problem?: (text: string) => void,
): string | undefined {
  const source = roles.defined.get(role)?.instructions;
  if (source !== undefined) {
    if ("text" in source) {
      return source.text;
    }
    try {
      return read(source.file);
    } catch (error) {
      problem?.(`${source.file}: ${(error as Error).message}`);
      return undefined;
    }
  }
  return role === FRONT_DESK_ROLE ? FRONT_DESK_INSTRUCTIONS : undefined;
}

/** The instruction files a bot's roles name (to notice when one is edited). */
export function instructionFiles(roles: RolesConfig): string[] {
  const files = new Set<string>();
  const add = (source: InstructionsSource | undefined): void => {
    if (source !== undefined && "file" in source) {
      files.add(source.file);
    }
  };
  add(roles.instructions);
  for (const definition of roles.defined.values()) {
    add(definition.instructions);
  }
  return [...files];
}

/** The front desk as built in, unless the bot config tunes it. */
export const FRONT_DESK_DEFINITION: RoleDefinition = { dispatch: "one-active" };

/** A bot's roles when its config has no `roles:`: only the front desk, default generic. */
export const DEFAULT_ROLES: RolesConfig = {
  default: GENERIC_ROLE,
  defined: new Map([[FRONT_DESK_ROLE, FRONT_DESK_DEFINITION]]),
};

/**
 * The roles a session holds: the ones set for it (by a command or at launch),
 * else, with none set (or all cleared), the bot's default (none when that is
 * generic). Never contains `generic`.
 */
export function effectiveRoles(
  set: readonly string[] | undefined,
  roles: RolesConfig = DEFAULT_ROLES,
): string[] {
  if (set !== undefined && set.length > 0) {
    return [...set];
  }
  return roles.default === GENERIC_ROLE ? [] : [roles.default];
}

/** Roles as shown to people: `generic` for none. */
export function rolesText(held: readonly string[]): string {
  return held.length === 0 ? GENERIC_ROLE : held.join(", ");
}

/**
 * A set of roles as given (a command, an attach), checked against the bot's
 * defined roles: duplicates and `generic` dropped (it means none), the rest
 * split into those the bot defines and those it does not.
 */
export function checkRoles(
  given: readonly string[],
  roles: RolesConfig = DEFAULT_ROLES,
): { kept: string[]; undefinedRoles: string[] } {
  const kept: string[] = [];
  const undefinedRoles: string[] = [];
  for (const role of given) {
    if (role === GENERIC_ROLE || kept.includes(role) || undefinedRoles.includes(role)) {
      continue;
    }
    if (roles.defined.has(role)) {
      kept.push(role);
    } else {
      undefinedRoles.push(role);
    }
  }
  return { kept, undefinedRoles };
}

/** Parses a comma-separated list of role names (`--roles=a,b`); empty: none. */
export function parseRoleList(value: string): string[] {
  const roles = value
    .split(",")
    .map((role) => role.trim())
    .filter((role) => role !== "");
  for (const role of roles) {
    if (!ROLE_NAME.test(role)) {
      throw new Error(
        `${role} is not a role name (lowercase letters, digits and dashes, starting with a letter)`,
      );
    }
  }
  return roles;
}
