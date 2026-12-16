/**
 * The owner's ways to start creating a GitHub App (README.md#creating-an-app):
 * `/github_app` in Telegram and the `github_app_create` tool, which
 * `teleclaude github-app create` calls too. They only start a flow and read
 * its state: the flow itself runs in the switchboard (app-create.ts).
 */

import type { ExtensionSdk } from "../../src/extension-sdk/index.js";
import {
  APP_MODES,
  type AppCreator,
  type AppMode,
  CreateRefusal,
  type FlowState,
  presetHelp,
} from "./app-create.js";
import { DEFAULT_PRESET } from "./app-manifest.js";

/** How a flow is started: the help the command, the tool and the CLI share. */
const CREATE_HELP = `Presets: ${presetHelp()}; default ${DEFAULT_PRESET}. Modes: exposed (the bot's public URL), local (a form file and a 127.0.0.1 listener on the bot's machine), manual (you send the App's key to the bot); the best that can work by default.`;

const COMMAND_USAGE =
  "Usage: /github_app <name> [preset ...] [org:<org>] [mode:exposed|local|manual] [apps:<id>,...]";

export interface AppCreateInput {
  name: string;
  presets?: string[];
  org?: string;
  mode?: AppMode;
  signInApps?: string[];
}

export function registerAppCreation<C>(sdk: ExtensionSdk<C>, creator: AppCreator): void {
  const start = (request: AppCreateInput) =>
    creator.start({
      name: request.name,
      presets: request.presets ?? [DEFAULT_PRESET],
      ...(request.org !== undefined && { org: request.org }),
      ...(request.mode !== undefined && { mode: request.mode }),
      ...(request.signInApps !== undefined && { signInApps: request.signInApps }),
    });
  sdk.commands.telegram({
    name: "github_app",
    description: "Create a GitHub App for this bot (owner only)",
    access: "owner",
    handle: async (run) => {
      if (run.chatId !== sdk.bot.ownerId) {
        return "Create GitHub Apps in your private chat with the bot.";
      }
      const asked = parseAppCommand(run.args);
      if (typeof asked === "string") {
        return `${asked}\n${COMMAND_USAGE}\n${CREATE_HELP}`;
      }
      try {
        const flow = await start(asked);
        if (flow.mode === "exposed" && flow.link !== undefined) {
          await sdk.telegram.send(run.chatId, flow.text, {
            buttons: [[sdk.buttons.url(`Create ${asked.name} on GitHub`, flow.link)]],
          });
          return undefined;
        }
        // The manual mode tells the owner its steps itself.
        return flow.mode === "manual" ? undefined : flow.text;
      } catch (error) {
        if (error instanceof CreateRefusal) {
          return error.message;
        }
        throw error;
      }
    },
  });
  sdk.tools.register({
    name: "app_create",
    description:
      "Create a GitHub App for the bot through GitHub's manifest flow, which the bot runs itself (the owner's own sessions only). Starts one (name, presets, org, mode) and gives the link or file the owner opens; given `flow`, tells where a started one is. The bot saves the App's key, adds it to the config and tells the owner in Telegram; no secret reaches you.",
    inputSchema: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description:
            "The App's name: lower-case letters, digits and - (also its name in the config).",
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
        flow: { type: "string", description: "A started flow's id: tells where it is." },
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
        const state = creator.state(asked.flow);
        if (state === undefined) {
          return { text: `no flow ${asked.flow} on this switchboard`, error: true };
        }
        return { text: describeFlow(state), data: { ...state } };
      }
      try {
        const flow = await start(asked);
        return {
          text: `${flow.text}\nFlow ${flow.flow}: call again with flow to see how it went.`,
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
    "`github_app_create` creates a GitHub App for the bot (the owner's own sessions only). The bot runs GitHub's manifest flow itself: it saves the App's key and secrets to files, adds the App to the bot's `extensions.github.apps` in config.yaml (after a backup) and tells the owner in Telegram, with the install link. You only start it and pass on the link or file it gives; call it with `flow` to see how it ended. The bot's switchboard must restart to load the new App. The owner can also run `/github_app` in Telegram, or `teleclaude github-app create` in a shell.",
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
      return `created the GitHub App ${state.app.name} (id ${state.app.id}); its key: ${state.app.keyFile}; install it: ${state.app.installLink}. Restart the bot's switchboard to load it.`;
    case "failed":
      return `failed: ${state.error}`;
    case "expired":
      return "timed out: start again";
  }
}

/** `github_app_create`'s input; a string says what is wrong. */
export function parseAppCreateInput(input: unknown): AppCreateInput | { flow: string } | string {
  const value = (input ?? {}) as Record<string, unknown>;
  const known = ["name", "presets", "org", "mode", "sign_in_apps", "flow"];
  const unknown = Object.keys(value).filter((key) => !known.includes(key));
  if (unknown.length > 0) {
    return `unknown field(s) ${unknown.join(", ")}`;
  }
  if (value.flow !== undefined) {
    return typeof value.flow === "string" && /^[A-Za-z0-9_-]{1,32}$/.test(value.flow)
      ? { flow: value.flow }
      : "flow must be a flow's id";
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
  return {
    name: value.name,
    ...(presets !== undefined && { presets }),
    ...(typeof value.org === "string" && { org: value.org }),
    ...(value.mode !== undefined && { mode: value.mode as AppMode }),
    ...(signInApps !== undefined && { signInApps }),
  };
}

/** `/github_app <name> [preset ...] [org:<org>] [mode:<mode>] [apps:<id>,...]` (untrusted text). */
export function parseAppCommand(args: string): AppCreateInput | string {
  const [name, ...rest] = args
    .trim()
    .split(/\s+/)
    .filter((word) => word !== "");
  if (name === undefined) {
    return "Name the App.";
  }
  const request: AppCreateInput = { name };
  const presets: string[] = [];
  for (const word of rest) {
    const colon = word.indexOf(":");
    const key = colon === -1 ? "" : word.slice(0, colon);
    const value = word.slice(colon + 1);
    if (colon === -1) {
      presets.push(word);
    } else if (key === "org") {
      request.org = value;
    } else if (key === "mode") {
      if (!(APP_MODES as readonly string[]).includes(value)) {
        return `mode is one of ${APP_MODES.join(", ")}.`;
      }
      request.mode = value as AppMode;
    } else if (key === "apps") {
      request.signInApps = value.split(",").filter((id) => id !== "");
    } else {
      return `Unknown ${key}:.`;
    }
  }
  if (presets.length > 0) {
    request.presets = presets;
  }
  return request;
}
