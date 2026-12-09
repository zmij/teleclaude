/** Values a yes/no option may be given as `--flag=value`, besides the bare `--flag`. */
const TRUE_VALUES = new Set(["true", "yes", "1"]);
const FALSE_VALUES = new Set(["false", "no", "0"]);

/**
 * Rewrites `--flag=value` for the yes/no options `flags`, which node's parseArgs
 * refuses: true/yes/1 become the bare `--flag`, false/no/0 drop it. Any other
 * value throws. Everything after a bare `--` is left alone.
 */
export function normaliseFlags(argv: readonly string[], flags: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const [index, arg] of argv.entries()) {
    if (arg === "--") {
      out.push(...argv.slice(index));
      break;
    }
    const match = /^--([^=]+)=(.*)$/s.exec(arg);
    const name = match?.[1];
    const value = match?.[2];
    if (name === undefined || value === undefined || !flags.has(name)) {
      out.push(arg);
      continue;
    }
    const lower = value.toLowerCase();
    if (TRUE_VALUES.has(lower)) {
      out.push(`--${name}`);
    } else if (!FALSE_VALUES.has(lower)) {
      throw new Error(`--${name} takes true, false, yes, no, 1 or 0, not "${value}"`);
    }
  }
  return out;
}
