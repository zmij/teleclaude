/**
 * The owner's ways to start creating a GitHub App (README.md#creating-an-app):
 * `/github_app` in Telegram and the `github_app_create` tool, which
 * `teleclaude github-app create` calls too. They only start a flow and read
 * its state: the flow itself runs in the switchboard (app-create.ts).
 */

import type { ExtensionSdk } from "../../src/extension-sdk/index.js";
import { GITHUB_REPO } from "./access.js";
import {
  APP_MODES,
  type AppCreator,
  type AppMode,
  CreateRefusal,
  type FlowState,
  presetHelp,
} from "./app-create.js";
import {
  type AppFormDeps,
  appForm,
  type ForSpec,
  parseAppCommand,
  ROLE_NAME,
  resolveFor,
} from "./app-form.js";
import { DEFAULT_PRESET } from "./app-manifest.js";
import type { AppBinding } from "./config-edit.js";

export interface AppCreateInput {
  name: string;
  presets?: string[];
  org?: string;
  mode?: AppMode;
  signInApps?: string[];
  /** "For": a role (defined, or new), whose github-app it becomes. */
  for?: ForSpec;
  /** Repositories to install it on, added to the config. */
  repos?: string[];
}

/**
 * Registers `/github_app` (the form), and the `github_app_create` tool the
 * CLI calls too; both run the same name check and the same flow.
 */
export function registerAppCreation<C>(
  sdk: ExtensionSdk<C>,
  creator: AppCreator,
  deps: AppFormDeps,
): void {
  const form = sdk.forms.register(appForm(deps));
  sdk.commands.telegram({
    name: "github_app",
    description: "Create a GitHub App for this bot (owner only)",
    access: "owner",
    handle: async (run) => {
      if (run.chatId !== sdk.bot.ownerId) {
        return "Create GitHub Apps in your private chat with the bot.";
      }
      const prefill = parseAppCommand(run.args);
      await form.open({
        chatId: run.chatId,
        ...(run.threadId !== undefined && { threadId: run.threadId }),
        input: prefill === undefined ? {} : { prefill },
      });
      return undefined;
    },
  });
  /** The tool's start: "For" resolved, the name checked, then the flow. */
  const start = async (request: AppCreateInput) => {
    const setup = await deps.setup();
    if (setup === undefined) {
      throw new CreateRefusal(
        "this bot's section isn't in the config file (a managed bot): add the App by hand",
      );
    }
    let binding: AppBinding = { kind: "bot" };
    if (request.for !== undefined) {
      const resolved = resolveFor(setup, request.for);
      if (typeof resolved === "string") {
        throw new CreateRefusal(resolved);
      }
      binding = resolved;
    }
    const login = deps.ownerLogin();
    const checked = await deps.checkName(request.name, request.org ?? login);
    if (checked.status === "taken") {
      throw new CreateRefusal(checked.reason);
    }
    const flow = await creator.start({
      name: request.name,
      presets: request.presets ?? [DEFAULT_PRESET],
      ...(request.org !== undefined && { org: request.org }),
      ...(request.mode !== undefined && { mode: request.mode }),
      ...(request.signInApps !== undefined && { signInApps: request.signInApps }),
      ...(request.org === undefined && login !== undefined && { expectedOwner: login }),
      binding,
      ...(request.repos !== undefined && { repos: request.repos }),
    });
    return {
      flow,
      note:
        checked.status === "unknown"
          ? ` The name couldn't be checked on GitHub (${checked.reason}): GitHub's page may still refuse it.`
          : "",
    };
  };
  sdk.tools.register({
    name: "app_create",
    description:
      "Create a GitHub App for the bot through GitHub's manifest flow, which the bot runs itself (the owner's own sessions only). Starts one (name, presets, org, mode, for, repos) and gives the link or file the owner opens (the owner also gets the link in their private chat with the bot); given `flow`, tells where a started one is (with its link while it waits), and with `cancel` too, cancels it while it waits (its link stops working). The name is checked first (the bot's config and GitHub). The bot saves the App's key, adds it to the config (with `for`'s binding and the repositories) and tells the owner in Telegram; no secret reaches you.",
    inputSchema: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description:
            "The App's name: lower-case letters, digits and single dashes, up to 34 (also its name in the config).",
        },
        presets: {
          type: "array",
          items: { type: "string" },
          description: `Permission presets, combined: ${presetHelp()}. Default ${DEFAULT_PRESET}.`,
        },
        org: {
          type: "string",
          description: "The organization that owns the App (default: the owner's own account).",
        },
        mode: {
          type: "string",
          enum: [...APP_MODES],
          description: "Force a mode (default: the best that can work).",
        },
        sign_in_apps: {
          type: "array",
          items: { type: "string" },
          description: "Mini App ids people sign in through (the sign-in preset's callbacks).",
        },
        for: {
          type: "string",
          description:
            "Whom it is for: a role (`dev`), whose github-app it becomes, so every session holding the role (sandbox sessions included) acts as it. A role the bot doesn't define yet is added to roles: with dispatch: first-available. Default: the bot (no binding).",
        },
        repos: {
          type: "array",
          items: { type: "string" },
          description:
            "Repositories (owner/name) to install it on: added to the bot's extensions.github.repos.",
        },
        flow: { type: "string", description: "A started flow's id: tells where it is." },
        cancel: {
          type: "boolean",
          description: "With flow: cancel it while it waits for GitHub (its link stops working).",
        },
      },
    },
    handle: async (input, caller) => {
      if (caller.owner !== true) {
        return { text: "only the owner's own sessions may create GitHub Apps", error: true };
      }
      const asked = parseAppCreateInput(input);
      if (typeof asked === "string") {
        return { text: asked, error: true };
      }
      if ("flow" in asked) {
        if (creator.state(asked.flow) === undefined) {
          return { text: `no flow ${asked.flow} on this switchboard`, error: true };
        }
        if (asked.cancel === true && !creator.cancel(asked.flow, "tool")) {
          const state = creator.state(asked.flow) as FlowState;
          return {
            text: `flow ${asked.flow} isn't waiting, so there is nothing to cancel: ${describeFlow(state)}`,
            error: true,
          };
        }
        const state = creator.state(asked.flow) as FlowState;
        const waiting = creator.waiting(asked.flow);
        const link = waiting?.link === undefined ? "" : `; the link: ${waiting.link}`;
        return { text: `${describeFlow(state)}${link}`, data: { ...state } };
      }
      try {
        const { flow, note } = await start(asked);
        const told =
          flow.toldOwner === true
            ? " The owner got the link in their private chat with the bot."
            : "";
        return {
          text: `${flow.text}${told}${note}\nFlow ${flow.flow}: call again with flow to see how it went, or with flow and cancel to cancel it.`,
          data: {
            flow: flow.flow,
            mode: flow.mode,
            expiresAt: flow.expiresAt,
            ...(flow.link !== undefined && { link: flow.link }),
            ...(flow.file !== undefined && { file: flow.file }),
          },
        };
      } catch (error) {
        if (error instanceof CreateRefusal) {
          return { text: error.message, error: true };
        }
        throw error;
      }
    },
  });
  sdk.skills.add(
    "`github_app_create` creates a GitHub App for the bot (the owner's own sessions only). The bot runs GitHub's manifest flow itself: it checks the name first, saves the App's key and secrets to files, adds the App to the bot's `extensions.github.apps` in config.yaml (after a backup) and tells the owner in Telegram, with the install link. With `for` (a role's name) the App becomes that role's `github-app` (a new role is added to `roles:`), so every session holding the role acts as it; `repos` go to the bot's `extensions.github.repos`. You only start it and pass on the link or file it gives (the bot also sends the owner the link in its private chat); call it with `flow` to see how it ended, or with `flow` and `cancel: true` to cancel one still waiting (its link stops working). The owner's `/github_app` form for the same name takes over a flow still waiting, cancelling it. The bot then reads its config again and uses the new App without a restart (unless the answer says one is needed), and checks it on GitHub (read only). The owner can also run `/github_app` in Telegram (a form), or `teleclaude github-app create` in a shell.",
  );
}

/** A flow's state in words (no secret is in a state). */
export function describeFlow(state: FlowState): string {
  switch (state.status) {
    case "waiting":
      return `waiting for the owner (${state.mode} mode) until ${state.expiresAt}`;
    case "working":
      return "GitHub sent the App back: saving it";
    case "created":
      return `created the GitHub App ${state.app.name} (id ${state.app.id}${state.app.owner === undefined ? "" : `, owned by ${state.app.owner}`}); its key: ${state.app.keyFile}; install it: ${state.app.installLink}.${state.app.expectedOwner === undefined ? "" : ` GitHub made it for ${state.app.owner}, not ${state.app.expectedOwner} (kept).`}${state.app.install === undefined ? "" : ` Installed on ${state.app.install.installations.map((seen) => seen.account).join(", ") || "nothing yet"}${state.app.install.missing.length === 0 ? "" : `; not on ${state.app.install.missing.join(", ")}`}.`}${state.app.install?.checks === undefined ? "" : ` Checks: ${state.app.install.checks.map((check) => `${check.ok ? "✓" : "✕"} ${check.line}`).join(" ")}`} ${!state.app.configWritten ? "The config wasn't written: add it by hand." : state.app.loaded?.live === true ? "The bot loaded it without a restart." : "Restart the bot's switchboard to load it."}`;
    case "failed":
      return `failed: ${state.error}`;
    case "expired":
      return "timed out: start again (if GitHub refused the name, pick another)";
    case "cancelled":
      return "cancelled";
  }
}

/** `github_app_create`'s input; a string says what is wrong. */
export function parseAppCreateInput(
  input: unknown,
): AppCreateInput | { flow: string; cancel?: true } | string {
  const value = (input ?? {}) as Record<string, unknown>;
  const known = [
    "name",
    "presets",
    "org",
    "mode",
    "sign_in_apps",
    "for",
    "repos",
    "flow",
    "cancel",
  ];
  const unknown = Object.keys(value).filter((key) => !known.includes(key));
  if (unknown.length > 0) {
    return `unknown field(s) ${unknown.join(", ")}`;
  }
  if (value.cancel !== undefined && typeof value.cancel !== "boolean") {
    return "cancel must be true or false";
  }
  if (value.flow !== undefined) {
    if (typeof value.flow !== "string" || !/^[A-Za-z0-9_-]{1,32}$/.test(value.flow)) {
      return "flow must be a flow's id";
    }
    return value.cancel === true ? { flow: value.flow, cancel: true } : { flow: value.flow };
  }
  if (value.cancel === true) {
    return "cancel needs the flow to cancel";
  }
  if (typeof value.name !== "string") {
    return "name the App";
  }
  const list = (field: unknown, what: string): string[] | string | undefined =>
    field === undefined
      ? undefined
      : Array.isArray(field) && field.every((item) => typeof item === "string")
        ? (field as string[])
        : `${what} must be a list of names`;
  const presets = list(value.presets, "presets");
  if (typeof presets === "string") {
    return presets;
  }
  const signInApps = list(value.sign_in_apps, "sign_in_apps");
  if (typeof signInApps === "string") {
    return signInApps;
  }
  if (value.org !== undefined && typeof value.org !== "string") {
    return "org must be an organization's login";
  }
  if (value.mode !== undefined && !(APP_MODES as readonly unknown[]).includes(value.mode)) {
    return `mode must be one of ${APP_MODES.join(", ")}`;
  }
  const repos = list(value.repos, "repos");
  if (typeof repos === "string") {
    return repos;
  }
  const badRepo = repos?.find((repo) => !GITHUB_REPO.test(repo));
  if (badRepo !== undefined) {
    return `repos: ${badRepo.slice(0, 60)} isn't owner/name`;
  }
  let target: ForSpec | undefined;
  if (value.for !== undefined) {
    if (typeof value.for !== "string" || !ROLE_NAME.test(value.for) || value.for === "generic") {
      return "for must be a role's name (one the bot defines, or a new one)";
    }
    target = { role: value.for };
  }
  return {
    name: value.name,
    ...(presets !== undefined && { presets }),
    ...(typeof value.org === "string" && { org: value.org }),
    ...(value.mode !== undefined && { mode: value.mode as AppMode }),
    ...(signInApps !== undefined && { signInApps }),
    ...(target !== undefined && { for: target }),
    ...(repos !== undefined && { repos: [...new Set(repos.map((repo) => repo.toLowerCase()))] }),
  };
}
