/**
 * The harness's (claude's) arguments the runner takes from its user: the runner config's
 * `harness.args` and what follows `--` in `teleclaude run`. The flags the runner sets
 * itself are refused there, never silently overridden.
 */

/**
 * claude's flags the runner sets itself, with their short forms: it runs claude headless,
 * talks to it in JSON over stdin and stdout, answers its permission prompts and resumes
 * its session.
 */
export const OWNED_FLAGS: ReadonlyMap<string, string> = new Map([
  ["-p", "the runner runs claude headless (-p) itself"],
  ["--print", "the runner runs claude headless (-p) itself"],
  ["--input-format", "the runner talks to claude in stream-json"],
  ["--output-format", "the runner reads claude's stream-json"],
  ["--verbose", "the runner needs claude's every event"],
  ["--replay-user-messages", "the runner reads when claude takes each message"],
  ["--include-partial-messages", "the runner sets it for the live draft"],
  ["--permission-prompt-tool", "the runner answers claude's permission prompts"],
  ["--append-system-prompt", "the runner tells the session it runs under the runner"],
  ["-r", "the runner resumes the session itself"],
  ["--resume", "the runner resumes the session itself"],
  ["-c", "the runner resumes the session itself"],
  ["--continue", "the runner resumes the session itself"],
  ["--session-id", "the runner keeps the session's id itself"],
]);

/** A flag's name: `--name=value` and `--name` both give `--name`; a value gives undefined. */
export function flagName(arg: string): string | undefined {
  // A lone dash and a negative number are values.
  if (!arg.startsWith("-") || arg === "-" || /^-\d/.test(arg)) {
    return undefined;
  }
  const eq = arg.indexOf("=");
  return eq === -1 ? arg : arg.slice(0, eq);
}

/** The first flag the runner owns among `args`, with why; undefined when there is none. */
export function ownedFlag(args: readonly string[]): { flag: string; reason: string } | undefined {
  for (const arg of args) {
    const name = flagName(arg);
    const reason = name === undefined ? undefined : OWNED_FLAGS.get(name);
    if (name !== undefined && reason !== undefined) {
      return { flag: name, reason };
    }
  }
  return undefined;
}

/**
 * `args` split into flags with their values: a flag and the arguments after it up to the
 * next flag (some of claude's flags take several values). Arguments ahead of the first flag
 * are a group of their own.
 */
export function flagGroups(args: readonly string[]): string[][] {
  const groups: string[][] = [];
  for (const arg of args) {
    const last = groups.at(-1);
    if (flagName(arg) !== undefined || last === undefined) {
      groups.push([arg]);
    } else {
      last.push(arg);
    }
  }
  return groups;
}

/** The names of the flags among `args`. */
export function flagNames(args: readonly string[]): Set<string> {
  const names = new Set<string>();
  for (const arg of args) {
    const name = flagName(arg);
    if (name !== undefined) {
      names.add(name);
    }
  }
  return names;
}

/** `args` without the flags (and their values) named in `drop`. */
export function withoutFlags(args: readonly string[], drop: ReadonlySet<string>): string[] {
  return flagGroups(args)
    .filter((group) => {
      const name = flagName(group[0] as string);
      return name === undefined || !drop.has(name);
    })
    .flat();
}
