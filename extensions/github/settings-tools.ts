/**
 * The GitHub settings tools (README.md#settings-tools): binding the bot's
 * Apps to roles and setting its repositories, for sessions holding a role
 * with `settings: true`. They write through the core's settings API
 * (`sdk.settings.edit`): the files that hold the keys, comments kept, a
 * backup first, checked by the config's parser and this extension's before
 * anything is written, then the config reloaded.
 *
 * No owner confirmation for now (the trust model is #255's discussion): the
 * role's `settings: true` is the owner's word.
 */

import {
  type Caller,
  type ExtensionSdk,
  type SettingEdit,
  type SettingsEditOutcome,
  SettingsRefusal,
  type ToolResult,
} from "../../src/extension-sdk/index.js";
import { canMintTokens, GITHUB_REPO, signInOnly } from "./access.js";
import { ROLE_NAME } from "./app-form.js";
import type { GithubConfig } from "./config.js";
import { NEW_ROLE_DISPATCH } from "./config-edit.js";

/** The core keys the GitHub extension may edit: a role's App, and a new role's dispatch. */
export const GITHUB_CORE_SETTINGS = ["roles.*.github-app", "roles.*.dispatch"] as const;

/** What the tools read of the running extension. */
export interface SettingsToolsDeps {
  /** The section as it runs now (after reloads). */
  config: () => GithubConfig;
}

/** The outcome of an edit in words: the files, the backups, and what the reload applied. */
export function describeEdit(outcome: SettingsEditOutcome): string {
  if (outcome.files.length === 0) {
    return "Nothing changed: the config says so already.";
  }
  const reload = outcome.reload;
  return [
    `Written to ${outcome.files.join(", ")} (backup: ${outcome.backups.join(", ")}).`,
    reload.restart.length === 0
      ? `The bot took it at once (${reload.applied.join(", ") || "nothing to apply"}).`
      : `Applied now: ${reload.applied.join(", ") || "nothing"}. Needs a restart of the switchboard (the owner's /teleclaude restart): ${reload.restart.join("; ")}.`,
  ].join(" ");
}

const refused = (text: string): ToolResult => ({ text, error: true });

/** Runs an edit, turning a refusal into the tool's error. */
async function edit(
  sdk: ExtensionSdk<GithubConfig>,
  caller: Caller,
  edits: readonly SettingEdit[],
  done: string,
): Promise<ToolResult> {
  try {
    const outcome = await sdk.settings.edit(caller, edits);
    sdk.log.info("github.settings_edited", "a session edited the GitHub settings", {
      by: caller.name ?? caller.identity,
      keys: edits.map((entry) => entry.path.join(".")).join(", "),
    });
    return {
      text: `${done} ${describeEdit(outcome)}`,
      data: {
        files: outcome.files,
        backups: outcome.backups,
        applied: outcome.reload.applied,
        restart: outcome.reload.restart,
      },
    };
  } catch (error) {
    if (error instanceof SettingsRefusal) {
      return refused(`Not written: ${error.message}`);
    }
    throw error;
  }
}

/** Checks a role's name in a tool's input; a string says what is wrong. */
function roleOf(value: unknown): string | { problem: string } {
  if (typeof value !== "string" || !ROLE_NAME.test(value)) {
    return { problem: "role must be a role's name (lower-case letters, digits and dashes)" };
  }
  if (value === "generic") {
    return { problem: "generic means no role: it can't be bound" };
  }
  return value;
}

/** Registers `github_app_bind`, `github_app_unbind`, `github_repos` and `github_app_bindings`. */
export function registerSettingsTools(
  sdk: ExtensionSdk<GithubConfig>,
  deps: SettingsToolsDeps,
): void {
  const defined = (role: string) =>
    sdk.bot.roles().find((entry) => entry.name === role) !== undefined;
  sdk.tools.register({
    name: "app_bind",
    settings: true,
    description:
      "Bind one of the bot's GitHub Apps to a role (roles.<role>.github-app), so every session holding the role acts as that App on GitHub. Only for sessions holding a role with settings: true. Writes the config (comments kept, a backup first, checked before writing) and reloads it. A role the bot doesn't define is refused unless `create` is true (it is added with dispatch: first-available).",
    inputSchema: {
      type: "object",
      properties: {
        role: { type: "string", description: "The role's name." },
        app: { type: "string", description: "The App's name, one of extensions.github.apps." },
        create: {
          type: "boolean",
          description: "Add the role to roles: when the bot doesn't define it yet.",
        },
      },
      required: ["role", "app"],
    },
    handle: async (input, caller) => {
      const value = (input ?? {}) as Record<string, unknown>;
      const unknown = Object.keys(value).filter((key) => !["role", "app", "create"].includes(key));
      if (unknown.length > 0) {
        return refused(`unknown field(s) ${unknown.join(", ")}`);
      }
      const role = roleOf(value.role);
      if (typeof role !== "string") {
        return refused(role.problem);
      }
      const all = deps.config().apps;
      const apps = all.map((app) => app.name);
      if (typeof value.app !== "string" || !apps.includes(value.app)) {
        return refused(
          apps.length === 0
            ? "the bot has no GitHub App (extensions.github.apps): create one with /github_app first"
            : `app must be one of the bot's GitHub Apps: ${apps.join(", ")}`,
        );
      }
      const chosen = all.find((app) => app.name === value.app);
      if (chosen !== undefined && !canMintTokens(chosen)) {
        return refused(`${signInOnly(chosen.name)}: a role acts as an App with a key`);
      }
      if (value.create !== undefined && typeof value.create !== "boolean") {
        return refused("create must be true or false");
      }
      const isNew = !defined(role);
      if (isNew && value.create !== true) {
        return refused(
          `the bot defines no role ${role} (${sdk.bot
            .roles()
            .map((entry) => entry.name)
            .join(", ")}): give create: true to add it`,
        );
      }
      return edit(
        sdk,
        caller,
        [
          ...(isNew
            ? [
                {
                  scope: "core" as const,
                  path: ["roles", role, "dispatch"],
                  value: NEW_ROLE_DISPATCH,
                  ifAbsent: true,
                },
              ]
            : []),
          { scope: "core", path: ["roles", role, "github-app"], value: value.app },
        ],
        `Bound the GitHub App ${value.app} to the role ${role}${isNew ? " (a new role, dispatch first-available)" : ""}.`,
      );
    },
  });
  sdk.tools.register({
    name: "app_unbind",
    settings: true,
    description:
      "Unbind a role's GitHub App (removes roles.<role>.github-app): its holders then get the bot's default App for each repository. Only for sessions holding a role with settings: true. Writes the config carefully and reloads it.",
    inputSchema: {
      type: "object",
      properties: { role: { type: "string", description: "The role's name." } },
      required: ["role"],
    },
    handle: async (input, caller) => {
      const value = (input ?? {}) as Record<string, unknown>;
      const unknown = Object.keys(value).filter((key) => key !== "role");
      if (unknown.length > 0) {
        return refused(`unknown field(s) ${unknown.join(", ")}`);
      }
      const role = roleOf(value.role);
      if (typeof role !== "string") {
        return refused(role.problem);
      }
      const bound = sdk.bot.roles().find((entry) => entry.name === role);
      if (bound === undefined) {
        return refused(`the bot defines no role ${role}`);
      }
      if (bound.githubApp === undefined) {
        return refused(`the role ${role} has no GitHub App bound`);
      }
      return edit(
        sdk,
        caller,
        [{ scope: "core", path: ["roles", role, "github-app"] }],
        `Unbound the GitHub App ${bound.githubApp} from the role ${role}.`,
      );
    },
  });
  sdk.tools.register({
    name: "repos",
    settings: true,
    description:
      "Set the repositories the bot's sessions get GitHub tokens for (extensions.github.repos): `set` replaces the list, `add` and `remove` change it. Only for sessions holding a role with settings: true. Writes the config carefully and reloads it.",
    inputSchema: {
      type: "object",
      properties: {
        set: { type: "array", items: { type: "string" }, description: "The whole list." },
        add: { type: "array", items: { type: "string" }, description: "owner/name to add." },
        remove: {
          type: "array",
          items: { type: "string" },
          description: "owner/name to take out.",
        },
      },
    },
    handle: async (input, caller) => {
      const value = (input ?? {}) as Record<string, unknown>;
      const unknown = Object.keys(value).filter((key) => !["set", "add", "remove"].includes(key));
      if (unknown.length > 0) {
        return refused(`unknown field(s) ${unknown.join(", ")}`);
      }
      const lists: Record<"set" | "add" | "remove", string[] | undefined> = {
        set: undefined,
        add: undefined,
        remove: undefined,
      };
      for (const key of ["set", "add", "remove"] as const) {
        const list = value[key];
        if (list === undefined) {
          continue;
        }
        if (!Array.isArray(list) || !list.every((repo) => typeof repo === "string")) {
          return refused(`${key} must be a list of owner/name`);
        }
        const bad = (list as string[]).find((repo) => !GITHUB_REPO.test(repo));
        if (bad !== undefined) {
          return refused(`${key}: ${bad.slice(0, 60)} isn't owner/name`);
        }
        lists[key] = (list as string[]).map((repo) => repo.toLowerCase());
      }
      if (lists.set === undefined && lists.add === undefined && lists.remove === undefined) {
        return refused("give set, add or remove");
      }
      if (lists.set !== undefined && (lists.add !== undefined || lists.remove !== undefined)) {
        return refused("give set alone, or add and remove");
      }
      const current = deps.config().access?.repos ?? [];
      const drop = new Set(lists.remove ?? []);
      const next = [
        ...new Set([...(lists.set ?? current), ...(lists.add ?? [])].filter((r) => !drop.has(r))),
      ];
      return edit(
        sdk,
        caller,
        [{ path: ["repos"], value: next }],
        next.length === 0
          ? "The bot's extensions.github.repos is empty now: no session gets a token."
          : `The bot's extensions.github.repos: ${next.join(", ")}.`,
      );
    },
  });
  sdk.tools.register({
    name: "app_bindings",
    settings: true,
    description:
      "List the bot's GitHub Apps, which role each is bound to (roles.<role>.github-app), and the repositories sessions get tokens for. Only for sessions holding a role with settings: true.",
    inputSchema: { type: "object", properties: {} },
    handle: async () => {
      const config = deps.config();
      const apps = config.apps.map((app) => app.name);
      const keyless = config.apps.filter((app) => !canMintTokens(app)).map((app) => app.name);
      const roles = sdk.bot.roles();
      const bound = roles.filter((role) => role.githubApp !== undefined);
      const repos = config.access?.repos ?? [];
      const lines = [
        `The bot's GitHub Apps: ${apps.join(", ") || "none"}.`,
        ...(keyless.length === 0
          ? []
          : [
              `Sign-in only (no key: people sign in through them; never a session's token): ${keyless.join(", ")}.`,
            ]),
        bound.length === 0
          ? "No role is bound to an App: every session gets the bot's default App for each repository (the first of its Apps installed there)."
          : `Bound: ${bound
              .map(
                (role) =>
                  `${role.name} → ${role.githubApp}${
                    keyless.includes(role.githubApp as string)
                      ? " (sign-in only: its sessions get no token from it!)"
                      : apps.includes(role.githubApp as string)
                        ? ""
                        : " (not one of the bot's Apps!)"
                  }`,
              )
              .join("; ")}.`,
        `Roles that may edit settings: ${
          roles
            .filter((role) => role.settings)
            .map((role) => role.name)
            .join(", ") || "none"
        }.`,
        `Repositories (extensions.github.repos): ${repos.join(", ") || "none"}.`,
      ];
      return {
        text: lines.join("\n"),
        data: {
          apps,
          bindings: Object.fromEntries(bound.map((role) => [role.name, role.githubApp])),
          settingsRoles: roles.filter((role) => role.settings).map((role) => role.name),
          repos,
        },
      };
    },
  });
  sdk.skills.add(
    "The GitHub settings tools, for sessions holding a role with `settings: true` (others are refused): `github_app_bindings` lists the bot's Apps, the roles they are bound to and the repositories; `github_app_bind` binds an App to a role (`create: true` adds a new role), so every session holding the role acts as that App; `github_app_unbind` takes a role's App away (its holders get the bot's default App); `github_repos` sets the repositories sessions get tokens for (`set`, or `add` and `remove`). Each writes the config file that holds the key (comments kept, a backup first, checked before writing) and reloads it; the answer says what was applied and what needs a restart. Only do it when the person whose word counts here asks.",
  );
}
