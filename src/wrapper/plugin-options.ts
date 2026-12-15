/**
 * A plugin's options (its manifest's `userConfig`), asked for in the chat.
 *
 * Claude Code keeps them itself: non-sensitive values in the user settings'
 * `pluginConfigs`, sensitive ones in its secure storage (the credentials
 * file on Linux). The wrapper never writes either: it reads the options with
 * `claude plugin configure <id> --json` (the schema, which are set, and the
 * values, sensitive ones always blank) and saves each answer with `claude
 * plugin configure <id> --values-stdin --json`, a JSON object of
 * single-line strings on stdin, which the CLI checks against the schema and
 * stores as `/plugin configure` does. A value goes through stdin, never the
 * arguments, so a secret shows in no process list.
 */
import { failure, firstLine, type PluginCli } from "./harness-commands.js";

/** One option as the plugin's manifest declares it. */
export interface PluginOption {
  key: string;
  /** string, number, boolean, directory or file. */
  type: string;
  title: string;
  description?: string;
  required: boolean;
  sensitive: boolean;
  multiple: boolean;
  /** Its default, as text. */
  default?: string;
  /** The values it takes, when it takes only some (a boolean's, or a string's `options`). */
  choices?: string[];
  min?: number;
  max?: number;
}

export interface PluginOptions {
  id: string;
  options: PluginOption[];
  /** The keys set. */
  configured: Set<string>;
  /** The values set, as text; sensitive ones are never here. */
  values: Map<string, string>;
}

/** The longest value the chat takes for an option. */
export const MAX_OPTION_VALUE = 4_000;

/** A plugin's options, from `claude plugin configure <id> --json`. */
export async function readOptions(cli: PluginCli, id: string): Promise<PluginOptions> {
  const result = await cli.run(["plugin", "configure", id, "--json"]);
  if (result.code !== 0) {
    throw new Error(failure(`Reading ${id}'s options`, result));
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(result.stdout) as Record<string, unknown>;
  } catch {
    throw new Error(`claude plugin configure ${id} gave no options`);
  }
  const schema = (parsed.schema ?? {}) as Record<string, Record<string, unknown>>;
  const inputs = (parsed.inputs ?? {}) as Record<string, unknown>;
  const choices = (parsed.choices ?? {}) as Record<string, unknown>;
  const configured = new Set(
    Array.isArray(parsed.configured)
      ? parsed.configured.filter((key): key is string => typeof key === "string")
      : [],
  );
  const options: PluginOption[] = [];
  const values = new Map<string, string>();
  for (const [key, spec] of Object.entries(schema)) {
    if (spec === null || typeof spec !== "object") {
      continue;
    }
    const sensitive = spec.sensitive === true;
    const listed = choices[key];
    options.push({
      key,
      type: typeof spec.type === "string" ? spec.type : "string",
      title: typeof spec.title === "string" && spec.title !== "" ? spec.title : key,
      ...(typeof spec.description === "string" && { description: spec.description }),
      required: spec.required === true,
      sensitive,
      multiple: spec.multiple === true,
      ...(spec.default !== undefined &&
        spec.default !== null &&
        !sensitive && { default: String(spec.default) }),
      ...(Array.isArray(listed) && {
        choices: listed.filter((choice): choice is string => typeof choice === "string"),
      }),
      ...(typeof spec.min === "number" && { min: spec.min }),
      ...(typeof spec.max === "number" && { max: spec.max }),
    });
    const value = inputs[key];
    if (!sensitive && typeof value === "string" && configured.has(key)) {
      values.set(key, value);
    }
  }
  return { id, options, configured, values };
}

/** What the chat says about an option when it asks for it. */
export function optionPrompt(option: PluginOption, step?: { at: number; of: number }): string {
  const lines = [
    `${step === undefined ? "" : `Option ${step.at} of ${step.of}: `}${option.title}${option.required ? " (required)" : ""}`,
    ...(option.description === undefined ? [] : [option.description]),
    "",
    `Takes: ${takes(option)}.`,
    ...(option.default === undefined ? [] : [`Default: ${option.default}.`]),
  ];
  if (option.sensitive) {
    lines.push(
      "",
      "🔒 A secret: send it as a message. The message is deleted from the chat at once, kept only in Claude Code's secure storage, and never shown to the session.",
    );
  } else if (option.choices === undefined) {
    lines.push("", "Send the value as a message.");
  } else {
    lines.push("", "Pick one, or send it as a message.");
  }
  return lines.join("\n");
}

function takes(option: PluginOption): string {
  if (option.choices !== undefined && option.choices.length > 0) {
    return `one of ${option.choices.join(", ")}`;
  }
  switch (option.type) {
    case "number": {
      const range =
        option.min !== undefined && option.max !== undefined
          ? ` from ${option.min} to ${option.max}`
          : option.min !== undefined
            ? ` from ${option.min}`
            : option.max !== undefined
              ? ` up to ${option.max}`
              : "";
      return `a number${range}`;
    }
    case "boolean":
      return "true or false";
    case "directory":
      return "a folder's path";
    case "file":
      return "a file's path";
    default:
      return option.multiple ? "text, several values separated by commas" : "text, one line";
  }
}

/**
 * Why a value can't be the option's, if it can't: the checks the chat can
 * make at once (one line, a number, a choice). The CLI checks it against
 * the schema again when it saves it.
 */
export function optionProblem(option: PluginOption, value: string): string | undefined {
  if (/[\r\n]/.test(value)) {
    return "It must be a single line.";
  }
  if (value.length > MAX_OPTION_VALUE) {
    return `It is too long (over ${MAX_OPTION_VALUE} characters).`;
  }
  if (value.trim() === "") {
    return option.required ? "It is required: it can't be blank." : "It is blank.";
  }
  if (option.type === "boolean") {
    return /^(true|false|1|0|yes|no|on|off)$/i.test(value.trim())
      ? undefined
      : "It must be true or false (or 1/0, yes/no, on/off).";
  }
  if (option.type === "number") {
    const number = Number(value.trim());
    if (!Number.isFinite(number)) {
      return "It must be a number.";
    }
    if (
      (option.min !== undefined && number < option.min) ||
      (option.max !== undefined && number > option.max)
    ) {
      return `It must be ${takes(option).replace(/^a number /, "")}.`;
    }
    return undefined;
  }
  if (option.choices !== undefined && option.choices.length > 0) {
    return option.choices.includes(value.trim())
      ? undefined
      : `It must be one of ${option.choices.join(", ")}.`;
  }
  return undefined;
}

/**
 * Saves one option's value through the CLI (stdin, never the arguments).
 * The CLI's refusal comes back as `refused`, its own words.
 */
export async function saveOption(
  cli: PluginCli,
  id: string,
  key: string,
  value: string,
  sensitive = false,
): Promise<{ saved: boolean; refused?: string }> {
  const result = await cli.run(
    ["plugin", "configure", id, "--values-stdin", "--json"],
    JSON.stringify({ [key]: value }),
  );
  let parsed: { saved?: unknown; refused?: { message?: unknown } } | undefined;
  try {
    parsed = JSON.parse(result.stdout) as typeof parsed;
  } catch {
    parsed = undefined;
  }
  if (result.code === 0) {
    return { saved: true };
  }
  const refused = parsed?.refused?.message;
  return {
    saved: false,
    // The CLI's words for a refusal name the option, not what was sent. Its other
    // output is shown only for a value that isn't a secret.
    refused:
      typeof refused === "string"
        ? firstLine(refused)
        : sensitive
          ? `Saving the option failed (exit ${result.code}).`
          : failure("Saving the option", result),
  };
}
