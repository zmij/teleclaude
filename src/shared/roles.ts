/**
 * Roles (docs/design/roles.md, #255): what a session is for on a bot. The bot
 * config defines them; the owner gives them to sessions, per bot and session.
 * `generic` means no role; `front-desk` is built in.
 */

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
 * Where a `pick` role's holder is chosen (`pick:`): on the sidecar by its own
 * rules (`deterministic`), or by a small model (`triage`, with its
 * instructions and model, as a triage route has).
 */
export type RolePick =
  | { route: "deterministic" }
  | { route: "triage"; instructions: string; model?: string };

/** One role in the bot config's `roles:`. */
export interface RoleDefinition {
  dispatch: RoleDispatch;
  /** Unset: the bot's `offline:`. */
  offline?: RoleOffline;
  /** `dispatch: pick` only: where the holder is chosen; unset: misconfigured (routed as first-available). */
  pick?: RolePick;
}

/** The bot config's `roles:`: the default role and the defined ones (the front desk among them). */
export interface RolesConfig {
  /** The role a session holds when none is set; `generic` unless set. */
  default: string;
  /** Every role that can be given, by name; always has `front-desk`. */
  defined: ReadonlyMap<string, RoleDefinition>;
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
