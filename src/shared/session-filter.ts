/**
 * Session filters (docs/design/session-metadata.md#selecting-between-holders):
 * conditions on a session's facts and capabilities, `os=darwin`,
 * `capability=xcode`, `os=darwin|linux` (any of these), several together
 * (`os=darwin,capability=xcode`: all must match). Pure: parsing, matching and
 * the words for what doesn't match.
 *
 * Today a role's `require:` and `prefer:` use them: a holder that doesn't
 * match is a warning to the owner, never a routing decision ({@link roleFitIssues}).
 */
import type { SessionFacts } from "./session-facts.js";

/** What a condition looks at: a fact, or the capabilities. */
export type FilterKey = "os" | "arch" | "harness" | "mode" | "service" | "model" | "capability";

export const FILTER_KEYS: readonly FilterKey[] = [
  "os",
  "arch",
  "harness",
  "mode",
  "service",
  "model",
  "capability",
];

/** One condition: the key has one of the values (a capability: the session has one of them). */
export interface FilterCondition {
  key: FilterKey;
  values: string[];
}

/** A value: no spaces, `=`, `,` or `|`; up to 64 characters. */
const VALUE = /^[^\s=,|]{1,64}$/;

/** At most this many conditions in one filter. */
export const MAX_CONDITIONS = 16;

/**
 * Parses a filter: a string of conditions separated by commas
 * (`os=darwin,capability=xcode`), or a list of such strings, all of which must
 * match. Values are compared without regard to case. Throws with what is wrong.
 */
export function parseFilter(value: unknown, where: string): FilterCondition[] {
  const parts: string[] = [];
  const add = (text: unknown, at: string): void => {
    if (typeof text !== "string") {
      throw new Error(`${at} must be conditions such as os=darwin or capability=xcode`);
    }
    parts.push(...text.split(","));
  };
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) {
      add(item, `${where}[${index}]`);
    }
  } else {
    add(value, where);
  }
  const conditions: FilterCondition[] = [];
  for (const raw of parts) {
    const part = raw.trim();
    if (part === "") {
      continue;
    }
    const equals = part.indexOf("=");
    if (equals <= 0) {
      throw new Error(`${where}: "${part}" is not a condition (key=value, such as os=darwin)`);
    }
    const key = part.slice(0, equals).trim().toLowerCase();
    if (!(FILTER_KEYS as readonly string[]).includes(key)) {
      throw new Error(`${where}: "${key}" is not a key (${FILTER_KEYS.join(", ")})`);
    }
    const values = part
      .slice(equals + 1)
      .split("|")
      .map((item) => item.trim().toLowerCase());
    for (const item of values) {
      if (!VALUE.test(item)) {
        throw new Error(
          `${where}: "${part}" needs a value after = (no spaces; alternatives separated by |)`,
        );
      }
    }
    conditions.push({ key: key as FilterKey, values: [...new Set(values)] });
  }
  if (conditions.length === 0) {
    throw new Error(`${where} names no condition (such as os=darwin or capability=xcode)`);
  }
  if (conditions.length > MAX_CONDITIONS) {
    throw new Error(`${where}: at most ${MAX_CONDITIONS} conditions`);
  }
  return conditions;
}

/** A condition as it is written: `os=darwin|linux`. */
export function conditionText(condition: FilterCondition): string {
  return `${condition.key}=${condition.values.join("|")}`;
}

/** What the session reports for a condition's key; undefined when it reports nothing. */
function reported(key: Exclude<FilterKey, "capability">, facts: SessionFacts): string | undefined {
  return facts[key];
}

/** Whether a session's facts meet a condition. */
export function meets(condition: FilterCondition, facts: SessionFacts | undefined): boolean {
  if (facts === undefined) {
    return false;
  }
  if (condition.key === "capability") {
    const has = (facts.capabilities ?? []).map((name) => name.toLowerCase());
    return condition.values.some((value) => has.includes(value));
  }
  const value = reported(condition.key, facts)?.toLowerCase();
  if (value === undefined) {
    return false;
  }
  // The harness is reported with its version (`claude-code 2.1.347`): its name alone matches too.
  const names = condition.key === "harness" ? [value, value.split(" ")[0] ?? value] : [value];
  return condition.values.some((wanted) => names.includes(wanted));
}

/** What a session that doesn't meet a condition reports instead: `it reports os darwin`. */
export function unmetText(condition: FilterCondition, facts: SessionFacts | undefined): string {
  if (condition.key === "capability") {
    const has = facts?.capabilities ?? [];
    return has.length === 0 ? "it declares no capabilities" : `it declares ${has.join(", ")}`;
  }
  const value = facts === undefined ? undefined : reported(condition.key, facts);
  return value === undefined
    ? `it reports no ${condition.key}`
    : `it reports ${condition.key} ${value}`;
}

/** A role's conditions on its holders (`require:`, `prefer:` in the bot config). */
export interface RoleConditions {
  require?: FilterCondition[];
  prefer?: FilterCondition[];
}

/** A holder that doesn't meet one of a role's conditions. */
export interface RoleFitIssue {
  role: string;
  kind: "require" | "prefer";
  condition: FilterCondition;
  /** What it reports instead. */
  instead: string;
}

/**
 * The conditions of the roles a session holds that it doesn't meet, by its
 * latest facts and capabilities: deterministic, no model. A warning for the
 * owner; who gets the role's work is not changed by it.
 */
export function roleFitIssues(
  held: readonly string[],
  roles: ReadonlyMap<string, RoleConditions>,
  facts: SessionFacts | undefined,
): RoleFitIssue[] {
  const issues: RoleFitIssue[] = [];
  for (const role of held) {
    const definition = roles.get(role);
    for (const kind of ["require", "prefer"] as const) {
      for (const condition of definition?.[kind] ?? []) {
        if (!meets(condition, facts)) {
          issues.push({ role, kind, condition, instead: unmetText(condition, facts) });
        }
      }
    }
  }
  return issues;
}

/** The key that tells one issue from another (role, kind, condition). */
export function roleFitKey(issue: RoleFitIssue): string {
  return `${issue.role} ${issue.kind} ${conditionText(issue.condition)}`;
}

/** An issue in words: `dev requires os=linux (it reports os darwin)`. */
export function roleFitText(issue: RoleFitIssue): string {
  return `${issue.role} ${issue.kind === "require" ? "requires" : "prefers"} ${conditionText(issue.condition)} (${issue.instead})`;
}
