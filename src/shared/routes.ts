/**
 * The routing vocabulary every config path shares: where something that
 * needs an answer goes.
 *
 * - `agent`: the main session (the Claude Code session attached to the bot).
 * - `delegate`: a helper sub-agent with its own instructions.
 * - `triage`: a small, cheap model with its own instructions.
 * - `deterministic`: no model; the configured answer as written.
 *
 * Delegate and triage each carry their own definition (instructions or an
 * instructions file, and a model), so one entry can define both and switch
 * between them by changing `route` alone. The definition sits under a key
 * named after the route (`triage:` / `delegate:`); the flat keys
 * `instructions`, `instructions-file` and `model` are a shorthand for the
 * definition of the chosen route.
 *
 * Every routing setting uses it: tags, widget handlers, delegation modes,
 * welcomes, and the strangers' routes (which never allow `agent`).
 *
 * `session:` names the session the route's work goes to (#225): its name
 * with the bot (names are unique among a bot's sessions and stay with an
 * identity). Unset, it goes where it went before: the front desk, or the
 * session a watch or a made thing belongs to. `deterministic` runs on the
 * switchboard, so a session there is ignored.
 *
 * `role:` names a role instead (docs/design/roles.md): the route's work goes
 * to the sessions holding it, as the role's dispatch picks. A route names one
 * or the other, never both.
 */

import { cleanSessionName } from "./identity.js";
import { GENERIC_ROLE, ROLE_NAME } from "./roles.js";
import { checkUnknownKeys } from "./unknown-keys.js";

export type Route = "agent" | "delegate" | "triage" | "deterministic";
export const ROUTES: readonly Route[] = ["agent", "delegate", "triage", "deterministic"];

/** The routes that run a helper with a definition of its own. */
export type HelperRoute = "delegate" | "triage";
export const HELPER_ROUTES: readonly HelperRoute[] = ["delegate", "triage"];

/** How a delegate or triage helper works. */
export interface RouteDefinition {
  instructions: string;
  model?: string;
}

/** A parsed route spec: the route, and the helper definitions given. */
export interface RouteSpec<R extends Route = Route> {
  route: R;
  delegate?: RouteDefinition;
  triage?: RouteDefinition;
  /** The session the route's work goes to, by name; unset: where it goes by default. */
  session?: string;
  /** The role whose holders the route's work goes to (when no `session:` pins one). */
  role?: string;
}

/** The keys a route spec takes in a config map. */
export const ROUTE_SPEC_KEYS = [
  "route",
  "delegate",
  "triage",
  "instructions",
  "instructions-file",
  "model",
  "session",
  "role",
] as const;

/**
 * A route's `session:`: a session's name, checked as a name given on purpose
 * is (one line, 1 to 64 characters). Undefined when not given.
 */
export function parseRouteSession(value: unknown, where: string): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new RouteError(`${where}.session must be a session's name`);
  }
  try {
    return cleanSessionName(value);
  } catch (error) {
    throw new RouteError(`${where}.session: ${(error as Error).message}`);
  }
}

/**
 * A route's `role:`: a role's name (docs/design/roles.md). Whether the bot
 * defines it is checked once the bot's `roles:` is read. Undefined when not
 * given; `generic` is no role, so no route can name it. `session` is the
 * route's `session:`: a route names a session or a role, never both.
 */
export function parseRouteRole(
  value: unknown,
  where: string,
  session?: unknown,
): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (session !== undefined && session !== null) {
    throw new RouteError(
      `${where}: give session or role, not both (session pins one session; role lets the role's dispatch pick)`,
    );
  }
  if (typeof value !== "string" || !ROLE_NAME.test(value)) {
    throw new RouteError(
      `${where}.role must be a role's name (lowercase letters, digits and dashes, starting with a letter)`,
    );
  }
  if (value === GENERIC_ROLE) {
    throw new RouteError(
      `${where}.role: generic means no role, so no route can name it; name a session instead`,
    );
  }
  return value;
}

/** Where a route's work goes by name: a session (`session:`), or a role's holders (`role:`). */
export interface RouteNames {
  session?: string;
  role?: string;
}

/** The `session:` and `role:` of something that has them, only those given (for spreading). */
export function routeNames(from: RouteNames | undefined): RouteNames {
  return {
    ...(from?.session !== undefined && { session: from.session }),
    ...(from?.role !== undefined && { role: from.role }),
  };
}

/** Thrown for an invalid route spec; the caller turns it into its own config error. */
export class RouteError extends Error {
  override name = "RouteError";
}

export interface RouteSpecOptions<R extends Route> {
  /** Routes this setting accepts. */
  allowed: readonly R[];
  /** The route when none is given. */
  default: R;
  /** Why a known route that is not allowed is refused, by route. */
  refused?: Partial<Record<Route, string>>;
  /** Reads an instructions file; the caller resolves the path and reports errors. */
  readInstructions(value: unknown, where: string): string;
  /** A helper route may come without a definition (the caller supplies one). */
  definitionOptional?: boolean;
}

/**
 * Parses the route keys of a config map (see {@link ROUTE_SPEC_KEYS}); other
 * keys are the caller's. The chosen helper route must have a definition.
 */
export function parseRouteSpec<R extends Route>(
  map: Record<string, unknown>,
  where: string,
  options: RouteSpecOptions<R>,
): RouteSpec<R> {
  const route = map.route ?? options.default;
  if (typeof route !== "string" || !(ROUTES as readonly string[]).includes(route)) {
    throw new RouteError(`${where}.route must be one of ${options.allowed.join(", ")}`);
  }
  if (!(options.allowed as readonly string[]).includes(route)) {
    const reason = options.refused?.[route as Route];
    throw new RouteError(
      `${where}.route: ${route} is not allowed here${reason ? ` (${reason})` : ""}; use ${options.allowed.join(", ")}`,
    );
  }
  const spec: RouteSpec<R> = { route: route as R };
  const session = parseRouteSession(map.session, where);
  if (session !== undefined) {
    spec.session = session;
  }
  const role = parseRouteRole(map.role, where, map.session);
  if (role !== undefined) {
    spec.role = role;
  }
  for (const helper of HELPER_ROUTES) {
    if (map[helper] === undefined) {
      continue;
    }
    if (!(options.allowed as readonly string[]).includes(helper)) {
      throw new RouteError(`${where}.${helper}: route ${helper} is not allowed here`);
    }
    spec[helper] = parseDefinition(map[helper], `${where}.${helper}`, options);
  }
  const flat = parseFlatDefinition(map, where, options);
  if (flat !== undefined) {
    if (!isHelperRoute(spec.route)) {
      throw new RouteError(
        `${where}: instructions and model apply only to route ${HELPER_ROUTES.filter((r) => (options.allowed as readonly string[]).includes(r)).join(" or ")}`,
      );
    }
    if (spec[spec.route] !== undefined) {
      throw new RouteError(
        `${where}: route ${spec.route} is defined under ${spec.route}:, so leave out the flat instructions and model`,
      );
    }
    spec[spec.route] = flat;
  }
  if (isHelperRoute(spec.route) && spec[spec.route] === undefined && !options.definitionOptional) {
    throw new RouteError(
      `${where}: route ${spec.route} needs instructions (under ${spec.route}:, or instructions / instructions-file)`,
    );
  }
  return spec;
}

export function isHelperRoute(route: Route): route is HelperRoute {
  return route === "delegate" || route === "triage";
}

/** The definition of the spec's route, if it is a helper route. */
export function routeDefinition(spec: RouteSpec): RouteDefinition | undefined {
  return isHelperRoute(spec.route) ? spec[spec.route] : undefined;
}

function parseDefinition(
  value: unknown,
  where: string,
  options: RouteSpecOptions<Route>,
): RouteDefinition {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new RouteError(
      `${where} must be a map with instructions or instructions-file, and model`,
    );
  }
  const map = value as Record<string, unknown>;
  checkUnknownKeys(
    map,
    ["instructions", "instructions-file", "model"],
    where,
    (message) => new RouteError(message),
  );
  const definition = parseFlatDefinition(map, where, options);
  if (definition === undefined) {
    throw new RouteError(`${where} needs instructions or instructions-file`);
  }
  return definition;
}

/** `instructions` / `instructions-file` and `model` directly in `map`. */
function parseFlatDefinition(
  map: Record<string, unknown>,
  where: string,
  options: RouteSpecOptions<Route>,
): RouteDefinition | undefined {
  if (map["instructions-file"] !== undefined && map.instructions !== undefined) {
    throw new RouteError(`${where}: set instructions or instructions-file, not both`);
  }
  let instructions: string | undefined;
  if (map["instructions-file"] !== undefined) {
    const text = options.readInstructions(map["instructions-file"], `${where}.instructions-file`);
    if (text.trim() === "") {
      throw new RouteError(`${where}.instructions-file is empty`);
    }
    instructions = text.trim();
  } else if (map.instructions !== undefined) {
    if (typeof map.instructions !== "string" || map.instructions.trim() === "") {
      throw new RouteError(`${where}.instructions must be a non-empty text`);
    }
    instructions = map.instructions.trim();
  }
  let model: string | undefined;
  if (map.model !== undefined) {
    if (typeof map.model !== "string" || map.model.trim() === "") {
      throw new RouteError(`${where}.model must be a model name`);
    }
    model = map.model.trim();
  }
  if (instructions === undefined) {
    if (model !== undefined) {
      throw new RouteError(`${where}.model needs instructions or instructions-file too`);
    }
    return undefined;
  }
  return { instructions, ...(model !== undefined && { model }) };
}

/** A helper's definition where the caller fills in what is missing (default instructions). */
export interface PartialRouteDefinition {
  instructions?: string;
  model?: string;
}

/** A route spec whose helper definitions may be partial or absent. */
export interface LooseRouteSpec<R extends Route = Route> {
  route: R;
  delegate?: PartialRouteDefinition;
  triage?: PartialRouteDefinition;
  /** The session the route's work goes to, by name (see {@link RouteSpec}). */
  session?: string;
  /** The role whose holders the route's work goes to (see {@link RouteSpec}). */
  role?: string;
}

/**
 * {@link parseRouteSpec} for settings whose helpers have default
 * instructions: a helper route may come without a definition, or with only a
 * flat `model`.
 */
export function parseLooseRouteSpec<R extends Route>(
  map: Record<string, unknown>,
  where: string,
  options: RouteSpecOptions<R>,
): LooseRouteSpec<R> {
  const loose = { ...options, definitionOptional: true };
  const modelOnly =
    map.model !== undefined &&
    map.instructions === undefined &&
    map["instructions-file"] === undefined;
  if (!modelOnly) {
    return parseRouteSpec(map, where, loose);
  }
  if (typeof map.model !== "string" || map.model.trim() === "") {
    throw new RouteError(`${where}.model must be a model name`);
  }
  const { model, ...rest } = map;
  const spec: LooseRouteSpec<R> = parseRouteSpec(rest, where, loose);
  if (!isHelperRoute(spec.route)) {
    throw new RouteError(`${where}: model applies only to route triage or delegate`);
  }
  if (spec[spec.route] !== undefined) {
    throw new RouteError(
      `${where}: route ${spec.route} is defined under ${spec.route}:, so leave out the flat model`,
    );
  }
  spec[spec.route] = { model: (model as string).trim() };
  return spec;
}

/** The (possibly partial) definition of a loose spec's route, if it is a helper route. */
export function looseRouteDefinition(spec: LooseRouteSpec): PartialRouteDefinition | undefined {
  return isHelperRoute(spec.route) ? spec[spec.route] : undefined;
}
