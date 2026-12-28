/**
 * Claude Code's own slash commands and the session's skills as `/h_<name>`
 * in a runner session's chat (docs/design/headless-runner.md#harness-commands).
 *
 * A Telegram command is `[a-z0-9_]`, at most 32 characters, and one flat
 * namespace holds the bot's commands, the runner's and Claude Code's: the
 * `h_` prefix keeps Claude Code's apart. `/h_compact` from the owner is
 * written to the session as `/compact`; `/h_teleclaude_telegram` as
 * `/teleclaude:telegram`. A menu name is resolved back through a table built
 * from the session's own list (never by reversing the mapping, which loses
 * `-` and `:`), so only what the session has resolves.
 *
 * The owner's menu offers only the ones the runner config lists
 * (`commands.menu`, or a session's own `commands.sessions.<name>`), in that
 * order; none without a list. Typed, every one works whether listed or not.
 *
 * Where the runner itself handles a Claude Code command (`/reload-plugins`,
 * `/reload-skills`, `/plugin`), its `h_` twin is left out of the menu and,
 * typed, does what the runner's command does: it never passes through.
 *
 * The list comes from Claude Code's `initialize` control request, whose
 * answer carries every command and skill with its description and aliases
 * (checked with Claude Code 2.1.341; no model call). The `system`/`init`
 * record of each turn carries the names only (`slash_commands`), which tells
 * the runner when to ask again.
 */

/** The prefix of Claude Code's commands in the chat. */
export const HARNESS_PREFIX = "h_";
/** Telegram's longest command name. */
export const MAX_MENU_NAME = 32;
/** Telegram's longest command description. */
export const MAX_MENU_DESCRIPTION = 256;
/** The longest description the menu shows of a command (one line reads best). */
const MENU_DESCRIPTION = 100;

/** A Claude Code command or skill, as the session lists it. */
export interface SessionCommand {
  name: string;
  description: string;
  aliases?: string[];
}

/** An `h_` command for the menu. */
export interface MenuEntry {
  command: string;
  description: string;
}

/**
 * `commands` in the runner config: the Claude Code commands and skills the
 * owner's menu offers, by Claude Code's names, with a session's own list by
 * its name.
 */
export interface MenuChoice {
  /** `commands.menu`: every session's, in order. */
  menu: string[];
  /** `commands.sessions`: a session's own list, by its name; it replaces `menu`. */
  sessions: Map<string, string[]>;
}

/** A session's menu list: its own, else the runner's; none without `commands`. */
export function menuFor(choice: MenuChoice | undefined, name: string): string[] {
  return choice === undefined ? [] : [...(choice.sessions.get(name) ?? choice.menu)];
}

/** A listed name the menu doesn't offer, and why. */
export interface LeftOut {
  name: string;
  why: string;
}

/**
 * The Claude Code commands the runner handles itself, by Claude Code's name:
 * the runner's command a typed `h_` twin becomes. Their twins are not listed.
 */
export const RUNNER_TWINS: Readonly<Record<string, string>> = {
  "reload-plugins": "reload_plugins",
  "reload-skills": "reload_skills",
  plugin: "plugin",
  plugins: "plugins",
};

/**
 * The menu name of a Claude Code command or skill: `h_`, then the name in
 * lowercase with every character Telegram doesn't take (`-`, `:`, ...) as
 * `_`. Undefined when that is longer than Telegram takes.
 */
export function menuName(name: string): string | undefined {
  const mapped = `${HARNESS_PREFIX}${name.toLowerCase().replace(/[^a-z0-9_]/g, "_")}`;
  return name === "" || mapped.length > MAX_MENU_NAME ? undefined : mapped;
}

/** What a typed `h_` command is. */
export type Resolved =
  /** Claude Code's command or skill: written to the session as `/<name> [args]`. */
  | { kind: "session"; name: string }
  /** One the runner handles: its own command, by the name it takes. */
  | { kind: "runner"; command: string }
  /** Several of the session's commands map to this name. */
  | { kind: "ambiguous"; names: string[] }
  | { kind: "unknown" }
  /** The session's list hasn't come yet. */
  | { kind: "pending" };

/**
 * The session's commands by menu name, and the menu: the ones `listed`
 * names (`commands.menu`), in its order. Two different commands that map to
 * one name collide: neither is in the menu, and typed, the name says which
 * they are. An alias resolves too, unless a command's own name or another
 * alias (of another command) takes the same menu name; aliases are not in
 * the menu.
 */
export class CommandTable {
  readonly #names = new Map<string, string[]>();
  readonly #menu: MenuEntry[] = [];
  readonly #leftOut: LeftOut[] = [];
  /** The session's command names, to tell whether a later list differs. */
  readonly known: ReadonlySet<string>;

  constructor(commands: readonly SessionCommand[], listed: readonly string[] = []) {
    const own = new Map<string, string[]>();
    const add = (map: Map<string, string[]>, key: string, name: string) => {
      const list = map.get(key) ?? [];
      if (!list.includes(name)) {
        list.push(name);
      }
      map.set(key, list);
    };
    for (const command of commands) {
      const key = menuName(command.name);
      if (key !== undefined) {
        add(own, key, command.name);
      }
    }
    const aliases = new Map<string, string[]>();
    for (const command of commands) {
      for (const alias of command.aliases ?? []) {
        const key = menuName(alias);
        if (key !== undefined && !own.has(key)) {
          add(aliases, key, command.name);
        }
      }
    }
    for (const [key, names] of [...own, ...aliases]) {
      this.#names.set(key, names);
    }
    const twins = new Map(
      Object.entries(RUNNER_TWINS).map(([name, runner]) => [menuName(name) as string, runner]),
    );
    const byName = new Map(commands.map((command) => [command.name, command]));
    const offered = new Set<string>();
    for (const name of listed) {
      const command = byName.get(name);
      const key = menuName(name);
      const same = key === undefined ? [] : (own.get(key) ?? []);
      if (command === undefined) {
        this.#leftOut.push({ name, why: "the session has no such command or skill" });
      } else if (key === undefined) {
        this.#leftOut.push({ name, why: "its name is too long for Telegram" });
      } else if (twins.has(key)) {
        this.#leftOut.push({ name, why: `the runner's own /${twins.get(key)} stands for it` });
      } else if (same.length > 1) {
        this.#leftOut.push({
          name,
          why: `/${key} could be ${same.map((other) => `/${other}`).join(" or ")}`,
        });
      } else if (!offered.has(key)) {
        offered.add(key);
        this.#menu.push({ command: key, description: menuDescription(command) });
      }
    }
    this.known = new Set(commands.map((command) => command.name));
  }

  /** The `h_` commands for the menu, in the order the list names them. */
  get menu(): readonly MenuEntry[] {
    return this.#menu;
  }

  /** The listed names the menu doesn't offer, and why. */
  get leftOut(): readonly LeftOut[] {
    return this.#leftOut;
  }

  /** What a typed command (`h_…`) is, by the session's list (the runner's twins aside). */
  lookup(command: string): Resolved {
    const names = this.#names.get(command.toLowerCase());
    if (names === undefined) {
      return { kind: "unknown" };
    }
    if (names.length > 1) {
      return { kind: "ambiguous", names: [...names] };
    }
    return { kind: "session", name: names[0] as string };
  }
}

/**
 * What a typed `h_` command (as Telegram gives it) is: one of the runner's
 * twins whether or not the session lists it, else what the table says.
 */
export function resolveCommand(table: CommandTable | undefined, command: string): Resolved {
  const key = command.toLowerCase();
  for (const [twin, runner] of Object.entries(RUNNER_TWINS)) {
    if (menuName(twin) === key) {
      return { kind: "runner", command: runner };
    }
  }
  return table === undefined ? { kind: "pending" } : table.lookup(key);
}

/** A command's description for the menu: one line, never empty, at most {@link MENU_DESCRIPTION}. */
function menuDescription(command: SessionCommand): string {
  const line = command.description.replace(/\s+/g, " ").trim();
  const text = line === "" ? `/${command.name}` : line;
  return text.length > MENU_DESCRIPTION ? `${text.slice(0, MENU_DESCRIPTION - 1)}…` : text;
}

/** The `initialize` control request's id prefix: its answer is the runner's. */
export const COMMANDS_REQUEST = "teleclaude-commands-";

/**
 * The stdin line that asks claude for its commands (the `initialize` control request), with the
 * hooks the runner registers (each `initialize` replaces them, so every one carries them).
 */
export function commandsRequestLine(requestId: string, hooks?: Record<string, unknown>): string {
  return JSON.stringify({
    type: "control_request",
    request_id: requestId,
    request: { subtype: "initialize", ...(hooks !== undefined && { hooks }) },
  });
}

/**
 * The commands an `initialize` answer lists, validated; undefined when the
 * record isn't one or carries no list.
 */
export function commandsOf(record: Record<string, unknown>): SessionCommand[] | undefined {
  const response = record.response as Record<string, unknown> | null | undefined;
  if (response === null || typeof response !== "object" || response.subtype !== "success") {
    return undefined;
  }
  const body = response.response as Record<string, unknown> | null | undefined;
  if (body === null || typeof body !== "object" || !Array.isArray(body.commands)) {
    return undefined;
  }
  const commands: SessionCommand[] = [];
  for (const entry of body.commands) {
    const value = entry as Record<string, unknown> | null;
    if (value === null || typeof value !== "object" || typeof value.name !== "string") {
      continue;
    }
    const aliases = Array.isArray(value.aliases)
      ? value.aliases.filter((alias): alias is string => typeof alias === "string")
      : [];
    commands.push({
      name: value.name,
      description: typeof value.description === "string" ? value.description : "",
      ...(aliases.length > 0 && { aliases }),
    });
  }
  return commands;
}

/**
 * The session's command names a `system`/`init` record lists
 * (`slash_commands`), or undefined when it lists none.
 */
export function initCommandsOf(record: Record<string, unknown>): string[] | undefined {
  const list = record.slash_commands;
  return Array.isArray(list)
    ? list.filter((name): name is string => typeof name === "string")
    : undefined;
}

/** Whether a list of names differs from the ones a table knows. */
export function differs(known: ReadonlySet<string>, names: readonly string[]): boolean {
  const set = new Set(names);
  return set.size !== known.size || [...set].some((name) => !known.has(name));
}

/** The short answer to a typed `h_` command that doesn't resolve. */
export function unresolvedText(command: string, resolved: Resolved): string {
  if (resolved.kind === "ambiguous") {
    return `/${command} could be ${resolved.names.map((name) => `/${name}`).join(" or ")}: send the one you mean as it is.`;
  }
  if (resolved.kind === "pending") {
    return `The session's commands aren't known yet: try /${command} again in a moment.`;
  }
  return `The session has no command /${command}.`;
}
