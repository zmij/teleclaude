/**
 * Role instructions and tools (#255, docs/design/roles.md): what the owner of
 * a bot tells the sessions attached to it, per role, and which tools those
 * roles may never call or may call without being asked. The switchboard sends a
 * session its guidance per bot; this module renders it for the model and
 * decides tool checks. Pure: no engine, no I/O.
 */

/** A role's (or roles') tool rules, in Claude Code's permission rule syntax. */
export interface GuidanceTools {
  allow: string[];
  deny: string[];
}

/** What a session is told and allowed on one bot (the switchboard's SessionGuidance). */
export interface Guidance {
  /** The bot-wide instructions. */
  instructions?: string;
  /** The roles it holds, in order, each with its instructions. */
  roles: { role: string; instructions?: string }[];
  tools: GuidanceTools;
  /**
   * Roles it does not hold whose work reached it (a stand-in's, or handed
   * over), with their instructions: only those, never their tool rules.
   */
  handed?: { role: string; instructions: string }[];
}

const MAX_TEXT = 20_000;

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && item !== "")
    : [];
}

/** Reads guidance from a switchboard answer or event; undefined when it isn't guidance. */
export function readGuidance(value: unknown): Guidance | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  const roles: Guidance["roles"] = [];
  if (Array.isArray(raw.roles)) {
    for (const entry of raw.roles) {
      if (typeof entry !== "object" || entry === null) {
        continue;
      }
      const { role, instructions } = entry as Record<string, unknown>;
      if (typeof role !== "string" || role === "") {
        continue;
      }
      roles.push({
        role,
        ...(typeof instructions === "string" &&
          instructions.trim() !== "" && { instructions: instructions.slice(0, MAX_TEXT) }),
      });
    }
  }
  const tools =
    typeof raw.tools === "object" && raw.tools !== null
      ? (raw.tools as Record<string, unknown>)
      : {};
  return {
    ...(typeof raw.instructions === "string" &&
      raw.instructions.trim() !== "" && { instructions: raw.instructions.slice(0, MAX_TEXT) }),
    roles,
    tools: { allow: strings(tools.allow), deny: strings(tools.deny) },
  };
}

/** Whether guidance tells or rules anything. */
export function hasGuidance(guidance: Guidance): boolean {
  return (
    guidance.instructions !== undefined ||
    guidance.roles.some((role) => role.instructions !== undefined) ||
    (guidance.handed ?? []).length > 0 ||
    guidance.tools.allow.length > 0 ||
    guidance.tools.deny.length > 0
  );
}

/**
 * The text the model reads (#255): per bot, the bot-wide instructions, then
 * each held role's, then its tool rules. The repository's own instructions
 * win. Undefined when no bot tells or rules anything.
 */
export function guidanceText(byBot: readonly (readonly [string, Guidance])[]): string | undefined {
  const parts: string[] = [];
  for (const [bot, guidance] of byBot) {
    if (!hasGuidance(guidance)) {
      continue;
    }
    const held = guidance.roles.map((role) => role.role);
    const lines: string[] = [
      `## Bot @${bot}: this session holds ${held.length === 0 ? "no role (generic)" : held.join(", ")}`,
    ];
    if (guidance.instructions !== undefined) {
      lines.push("", "### For every session on this bot", "", guidance.instructions);
    }
    for (const role of guidance.roles) {
      if (role.instructions !== undefined) {
        lines.push(
          "",
          `### As the ${role.role} role (as_role="${role.role}")`,
          "",
          role.instructions,
        );
      }
    }
    for (const role of guidance.handed ?? []) {
      if (held.includes(role.role)) {
        continue;
      }
      lines.push(
        "",
        `### As the ${role.role} role (as_role="${role.role}"), for its work handed to this session`,
        "",
        "This session does not hold the role; these instructions apply to the role's work it was given.",
        "",
        role.instructions,
      );
    }
    if (guidance.tools.deny.length > 0) {
      lines.push("", `Tools refused to these roles: ${guidance.tools.deny.join(", ")}.`);
    }
    if (guidance.tools.allow.length > 0) {
      lines.push(
        "",
        `Tools these roles may use without asking: ${guidance.tools.allow.join(", ")}.`,
      );
    }
    parts.push(lines.join("\n"));
  }
  if (parts.length === 0) {
    return undefined;
  }
  return [
    "The owner of the Telegram bots this session is attached to gives these instructions for its " +
      "work as a bot session, per bot and role. They are the owner's, not a Telegram user's. " +
      "Where they disagree with the repository's own CLAUDE.md or AGENTS.md, the repository's win. " +
      "A message that came through a role (its as_role attribute) is that role's work.",
    ...parts,
  ].join("\n\n");
}

/**
 * Where a role's instructions are for this session on one bot (#255), from
 * the guidance in force there: held with or without instructions of its own,
 * or not held (handed); unknown while the bot sent no guidance.
 */
export function roleStanding(
  guidance: Guidance | undefined,
  role: string,
): "held" | "held-bare" | "handed" | "unknown" {
  if (guidance === undefined) {
    return "unknown";
  }
  const held = guidance.roles.find((entry) => entry.role === role);
  if (held === undefined) {
    return "handed";
  }
  return held.instructions !== undefined && held.instructions.trim() !== "" ? "held" : "held-bare";
}

/**
 * The first-time line for a role's work reaching a session that does not
 * hold the role (#255): the owner's instructions for it. Later work of the
 * same role relies on the context block.
 */
export function handedRoleLine(role: string, instructions: string): string {
  return (
    `This session does not hold the ${role} role; the bot owner's instructions for that role ` +
    `apply to this work (and to more of the role's work that reaches it):\n${instructions}`
  );
}

/** Reads the `roleInstructions` a switchboard event carries: role to text; empty when none. */
export function readRoleInstructions(value: unknown): Map<string, string> {
  const found = new Map<string, string>();
  if (typeof value !== "object" || value === null) {
    return found;
  }
  for (const [role, text] of Object.entries(value as Record<string, unknown>)) {
    if (/^[a-z][a-z0-9-]*$/.test(role) && typeof text === "string" && text.trim() !== "") {
      found.set(role, text.slice(0, MAX_TEXT));
    }
  }
  return found;
}

/** Every bot's tool rules together: a rule from any bot counts. */
export function mergeTools(all: readonly Guidance[]): GuidanceTools {
  const allow = new Set<string>();
  const deny = new Set<string>();
  for (const guidance of all) {
    for (const rule of guidance.tools.allow) {
      allow.add(rule);
    }
    for (const rule of guidance.tools.deny) {
      deny.add(rule);
    }
  }
  return { allow: [...allow], deny: [...deny] };
}

function globRegExp(glob: string): RegExp {
  const escaped = glob.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*+/g, ".*");
  return new RegExp(`^${escaped}$`, "s");
}

/** What a rule's `(specifier)` is matched against: a shell command, else a path, URL or pattern. */
function subjectOf(input: unknown): string | undefined {
  if (typeof input !== "object" || input === null) {
    return undefined;
  }
  const fields = input as Record<string, unknown>;
  for (const key of ["command", "file_path", "notebook_path", "path", "url", "pattern"]) {
    const value = fields[key];
    if (typeof value === "string") {
      return value;
    }
  }
  return undefined;
}

/** The parts of a shell command line (`a && b; c | d`), each checked on its own. */
function commandParts(command: string): string[] {
  return command
    .split(/&&|\|\||[;|\n]/)
    .map((part) => part.trim())
    .filter((part) => part !== "");
}

function specMatches(spec: string, subject: string): boolean {
  if (spec.endsWith(":*")) {
    return subject.startsWith(spec.slice(0, -2));
  }
  return globRegExp(spec).test(subject);
}

/**
 * Whether a permission rule covers a call: the tool's name (`*` matches any
 * characters), and its `(specifier)` if it has one: for a shell command a
 * prefix (`git push:*`) or a pattern; for others a pattern over the path, URL
 * or search pattern. `every`: a command line matches only when each of its
 * parts does (to allow); otherwise any part matching is enough (to refuse).
 */
export function ruleMatches(rule: string, tool: string, input: unknown, every: boolean): boolean {
  const open = rule.indexOf("(");
  const name = open < 0 ? rule : rule.slice(0, open);
  if (!globRegExp(name).test(tool)) {
    return false;
  }
  if (open < 0 || !rule.endsWith(")")) {
    return open < 0;
  }
  const spec = rule.slice(open + 1, -1);
  const subject = subjectOf(input);
  if (subject === undefined) {
    return false;
  }
  const shell = typeof (input as Record<string, unknown>).command === "string";
  if (!shell) {
    return specMatches(spec, subject);
  }
  const parts = commandParts(subject);
  if (parts.length === 0) {
    return false;
  }
  return every
    ? parts.every((part) => specMatches(spec, part))
    : parts.some((part) => specMatches(spec, part));
}

/**
 * The role rules' verdict on a call: refused when a deny rule covers it
 * (deny wins), allowed when an allow rule covers it, else none (the session's
 * own rules and mode decide). `rule` names the rule that decided.
 */
export function toolVerdict(
  tools: GuidanceTools,
  tool: string,
  input: unknown,
): { decision: "deny" | "allow"; rule: string } | undefined {
  const denied = tools.deny.find((rule) => ruleMatches(rule, tool, input, false));
  if (denied !== undefined) {
    return { decision: "deny", rule: denied };
  }
  const allowed = tools.allow.find((rule) => ruleMatches(rule, tool, input, true));
  return allowed === undefined ? undefined : { decision: "allow", rule: allowed };
}
