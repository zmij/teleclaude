import type {
  Caller,
  ExtensionLog,
  ExtensionStorage,
  SettingEdit,
  SettingsEditOutcome,
  ToolResult,
} from "../../src/extension-sdk/index.js";
import { formatKind, formatLifetime, type KindConfig, type KnowledgeConfig } from "./config.js";
import { KIND_NAME } from "./core/model.js";
import type { Registry } from "./core/registry.js";
import { renamedKinds, type WatchStore } from "./watches.js";

/**
 * Renaming or merging a project's kinds (docs/knowledge.md#renaming-and-merging-kinds):
 * the vocabulary in the bot's settings, the concerns of those kinds in the
 * registry (every state), and the watches that name them, together. A kind
 * removed or renamed by hand leaves its concerns on a kind the vocabulary no
 * longer has: no lifetime ends them. This is the way to carry them along, and
 * to rescue such orphans.
 */

/** What the tool reads and changes. */
export interface KindRenameDeps {
  config: () => KnowledgeConfig;
  /** The project's kinds: the config's and those adopted where it couldn't be written. */
  vocabulary: (project: string) => Map<string, KindConfig>;
  registry: Registry;
  watchStore?: WatchStore;
  storage: ExtensionStorage;
  /** Writes the settings (`sdk.settings.edit` for the caller): config reloaded after. */
  edit: (caller: Caller, edits: readonly SettingEdit[]) => Promise<SettingsEditOutcome>;
  log: ExtensionLog;
}

const FIELDS = ["project", "from", "to", "config_from", "dry_run"];

const refused = (text: string): ToolResult => ({ text, error: true });

/** The kinds a `from` names: one name or a list of them, each once. */
function kindList(value: unknown): string[] | string {
  const list = typeof value === "string" ? [value] : value;
  if (!Array.isArray(list) || list.length === 0) {
    return "from must name one or more kinds";
  }
  const bad = list.filter((kind) => typeof kind !== "string" || !KIND_NAME.test(kind));
  if (bad.length > 0) {
    return `from: ${bad.map((kind) => JSON.stringify(kind)).join(", ")} is not a kind's name (a-z, 0-9, - and _)`;
  }
  return [...new Set(list as string[])];
}

const kindWords = (kind: KindConfig): string =>
  `lifetime ${formatLifetime(kind.lifetime)}${kind.maxAge === undefined ? "" : `, max-age ${kind.maxAge.text}`}`;

/** The `knowledge_kinds_rename` tool: renames or merges kinds, carrying their concerns. */
export async function renameKinds(
  deps: KindRenameDeps,
  input: unknown,
  caller: Caller,
): Promise<ToolResult> {
  const value = (input ?? {}) as Record<string, unknown>;
  const unknown = Object.keys(value).filter((key) => !FIELDS.includes(key));
  if (unknown.length > 0) {
    return refused(`unknown field(s) ${unknown.join(", ")}`);
  }
  const config = deps.config();
  const project =
    typeof value.project === "string" ? config.projects.get(value.project) : undefined;
  if (project === undefined) {
    return refused(
      `project must be one of the bot's knowledge projects: ${[...config.projects.keys()].join(", ")}`,
    );
  }
  const from = kindList(value.from);
  if (typeof from === "string") {
    return refused(from);
  }
  if (typeof value.to !== "string" || !KIND_NAME.test(value.to)) {
    return refused("to must be a kind's name (a-z, 0-9, - and _)");
  }
  const to = value.to;
  if (from.includes(to)) {
    return refused(`from names ${to}, the kind it goes to: leave it out`);
  }
  if (value.dry_run !== undefined && typeof value.dry_run !== "boolean") {
    return refused("dry_run must be true or false");
  }
  if (value.config_from !== undefined && typeof value.config_from !== "string") {
    return refused("config_from must be one of the from kinds");
  }
  const dryRun = value.dry_run === true;
  const vocabulary = deps.vocabulary(project.name);
  const inConfig = project.kinds;
  const counts = deps.registry.kindCounts(project.name, from);
  const sessionWatches = deps.watchStore?.withKinds(project.name, from) ?? [];
  const configWatches = [...project.watches.values()].filter((watch) =>
    watch.query.kinds?.some((kind) => from.includes(kind)),
  );

  // A kind nothing knows of is a slip of the pen, not an orphan to rescue.
  const unheard = from.filter((kind) => {
    const n = counts.get(kind);
    return (
      !vocabulary.has(kind) &&
      (n === undefined || n.live + n.ended + n.superseded === 0) &&
      !sessionWatches.some((watch) => watch.query.kinds?.includes(kind)) &&
      !configWatches.some((watch) => watch.query.kinds?.includes(kind))
    );
  });
  if (unheard.length > 0) {
    return refused(
      `project ${project.name} has no kind ${unheard.join(", ")}: not in its vocabulary, on no concern and in no watch`,
    );
  }

  // The vocabulary: `to` keeps its config if it has one; else it takes the config of the one
  // `from` kind the vocabulary has, or the one config_from picks.
  const present = from.filter((kind) => vocabulary.has(kind));
  let source: string | undefined;
  if (vocabulary.has(to)) {
    if (value.config_from !== undefined) {
      return refused(
        `${to} is in the vocabulary already and keeps its config: leave config_from out`,
      );
    }
  } else if (value.config_from !== undefined) {
    if (!present.includes(value.config_from)) {
      return refused(
        `config_from must be one of the from kinds in the vocabulary: ${present.join(", ") || "(none)"}`,
      );
    }
    source = value.config_from;
  } else if (present.length === 1) {
    source = present[0];
  } else if (present.length === 0) {
    return refused(
      `${to} is not in project ${project.name}'s vocabulary, and none of ${from.join(", ")} is: define ${to} first (or adopt it), then move the concerns to it`,
    );
  } else {
    return refused(
      `${to} is not in project ${project.name}'s vocabulary and ${present.join(", ")} each have a config: define ${to} first, or name the one whose config it takes with config_from`,
    );
  }
  const sourceConfig = source === undefined ? undefined : vocabulary.get(source);

  const edits: SettingEdit[] = [];
  const removedFromConfig = from.filter((kind) => inConfig.has(kind));
  for (const kind of removedFromConfig) {
    edits.push({ path: ["projects", project.name, "kinds", kind] });
  }
  if (sourceConfig !== undefined) {
    edits.push({ path: ["projects", project.name, "kinds", to], value: formatKind(sourceConfig) });
  }
  for (const watch of configWatches) {
    edits.push({
      path: ["projects", project.name, "watches", watch.name, "kinds"],
      value: renamedKinds(watch.query.kinds ?? [], from, to),
    });
  }
  const adoptedFrom = from.filter((kind) => vocabulary.has(kind) && !inConfig.has(kind));

  // What it is (or would be), in words.
  const lines: string[] = [];
  lines.push(
    `${dryRun ? "Would move" : "Moved"} ${from.join(", ")} to ${to} in project ${project.name}${dryRun ? " (dry run: nothing changed)" : ""}.`,
  );
  let total = 0;
  const concernLines = from.map((kind) => {
    const n = counts.get(kind) ?? { live: 0, ended: 0, superseded: 0 };
    const all = n.live + n.ended + n.superseded;
    total += all;
    const orphan = vocabulary.has(kind) ? "" : " (not in the vocabulary: orphaned)";
    return `- ${kind}${orphan}: ${n.live} live, ${n.ended + n.superseded} ended, ${all} in all`;
  });
  lines.push(`Concerns (${total} in all):`, ...concernLines);
  const removed = from.filter((kind) => vocabulary.has(kind));
  const vocabularyWords = [
    removed.length === 0 ? undefined : `${removed.join(", ")} removed`,
    sourceConfig === undefined
      ? `${to} kept as it is`
      : `${to} added with ${source}'s config (${kindWords(sourceConfig)})`,
  ].filter((part) => part !== undefined);
  lines.push(`Vocabulary: ${vocabularyWords.join("; ")}.`);
  if (sessionWatches.length > 0) {
    lines.push(
      `Session watches ${dryRun ? "to update" : "updated"}: ${sessionWatches.map((watch) => `${watch.name} (${watch.identity})`).join(", ")}.`,
    );
  }
  const data: Record<string, unknown> = {
    project: project.name,
    from,
    to,
    dryRun,
    concerns: Object.fromEntries(counts),
    vocabulary: {
      removed,
      ...(source !== undefined && { configFrom: source }),
    },
    sessionWatches: sessionWatches.map((watch) => ({ identity: watch.identity, name: watch.name })),
    configWatches: configWatches.map((watch) => watch.name),
  };
  if (dryRun) {
    if (configWatches.length > 0) {
      lines.push(
        `Config watches to update in the same edit: ${configWatches.map((watch) => watch.name).join(", ")}.`,
      );
    }
    return { text: lines.join("\n"), data };
  }

  // The settings first: a refusal there leaves everything as it was.
  let written: SettingsEditOutcome | undefined;
  let keptByExtension = false;
  let configWatchesByHand = false;
  if (edits.length > 0) {
    try {
      written = await deps.edit(caller, edits);
    } catch (error) {
      if (removedFromConfig.length > 0) {
        return refused(
          `Not changed: the settings could not be written: ${(error as Error).message}`,
        );
      }
      // Only a kind adopted by the extension and watches were to be written: the new kind is
      // kept by the extension like the old one, and the owner edits the watches by hand.
      keptByExtension = sourceConfig !== undefined;
      configWatchesByHand = configWatches.length > 0;
      deps.log.warn("knowledge.rename_unwritten", "a kind rename could not write the settings", {
        project: project.name,
        error: (error as Error).message,
      });
    }
  }
  for (const kind of adoptedFrom) {
    deps.storage.delete(`adopted:${project.name}:${kind}`);
  }
  if (keptByExtension && sourceConfig !== undefined) {
    deps.storage.set(`adopted:${project.name}:${to}`, {
      description: sourceConfig.description,
      lifetime: formatLifetime(sourceConfig.lifetime),
      ...(sourceConfig.maxAge !== undefined && { "max-age": sourceConfig.maxAge.text }),
    });
  }
  const moved = deps.registry.transaction(() => {
    const n = deps.registry.renameKinds(project.name, from, to);
    deps.watchStore?.renameKinds(project.name, from, to);
    return n;
  });
  deps.log.info("knowledge.kinds_renamed", "kinds were renamed", {
    project: project.name,
    from: from.join(", "),
    to,
    concerns: moved,
    by: caller.name ?? caller.identity,
  });
  if (configWatches.length > 0) {
    const names = configWatches.map((watch) => watch.name).join(", ");
    lines.push(
      configWatchesByHand
        ? `Config watches naming the old kinds (edit their kinds: by hand): ${names}.`
        : `Config watches updated: ${names}.`,
    );
  }
  if (keptByExtension) {
    lines.push(`${to} is kept by the extension: the settings could not be written.`);
  }
  if (written !== undefined) {
    lines.push(
      written.files.length === 0
        ? "The settings said so already."
        : `Written to ${written.files.join(", ")} (backup: ${written.backups.join(", ")}).`,
    );
  }
  return {
    text: lines.join("\n"),
    data: {
      ...data,
      moved,
      ...(configWatchesByHand && { configWatchesByHand: true }),
      ...(written !== undefined && { files: written.files, backups: written.backups }),
    },
  };
}
