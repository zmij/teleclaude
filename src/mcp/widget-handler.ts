/**
 * `widget_handler`, moved over from the plugin's mod
 * (docs/design/harness-adapters.md#the-mcp-server) with its name, description, schema and
 * output. The choices are the session's `widgetHandlers` setting, which the switchboard keeps in
 * the bot's store (`session-setting`) and tells the session about; the harness's side (the mod)
 * runs the handlers as they are chosen there. The mod refuses the tool to helper agents.
 */

import type { PartialRouteDefinition } from "../shared/routes.js";
import {
  DEFAULT_WIDGETS_CONFIG,
  type WidgetHandlerConfig,
  type WidgetRoute,
  type WidgetsConfig,
} from "../shared/widgets.js";
import type { McpTool, ToolResult } from "./server.js";
import { failureText, type ToolContext, targetOf } from "./tools.js";

/** The key of the default handler among a session's choices (not a valid widget type). */
export const DEFAULT_WIDGET_TYPE = "*";

const WIDGET_TYPE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** Who answers one widget type's requests, as the session chose it. */
export interface WidgetHandlerChoice {
  route: WidgetRoute;
  model?: string;
  instructions?: string;
  /** The session the requests go to, by name (#225); absent: the widget's maker. */
  session?: string;
}

export type WidgetHandlerChoices = Record<string, WidgetHandlerChoice>;

/** A handler as worked out for a session: its route, and its helper's definition. */
export interface ResolvedWidgetHandler {
  route: WidgetRoute;
  model?: string;
  instructions?: string;
}

/**
 * The settings for a widget type: the session's choice for the type, the config's for the type,
 * the session's default, the config's default. The helper's missing model or instructions come,
 * in that order, from the type's config for that route, the session's default (when it has the
 * same route) and the config's default for that route. `route` asks for the definition of another
 * route (a session switching it).
 */
export function resolveWidgetHandler(
  config: WidgetsConfig,
  chosen: WidgetHandlerChoices,
  type: string,
  route?: WidgetRoute,
): { key: string; settings: ResolvedWidgetHandler; source: "session" | "config" } {
  const chosenDefault = chosen[DEFAULT_WIDGET_TYPE];
  const ownChoice = type === DEFAULT_WIDGET_TYPE ? undefined : chosen[type];
  const ownConfig = type === DEFAULT_WIDGET_TYPE ? undefined : config.types[type];
  const picked: {
    key: string;
    route: WidgetRoute;
    source: "session" | "config";
    own?: PartialRouteDefinition;
  } =
    ownChoice !== undefined
      ? { key: type, route: ownChoice.route, source: "session", own: ownChoice }
      : ownConfig !== undefined
        ? { key: type, route: ownConfig.route, source: "config" }
        : chosenDefault !== undefined
          ? {
              key: DEFAULT_WIDGET_TYPE,
              route: chosenDefault.route,
              source: "session",
              own: chosenDefault,
            }
          : { key: DEFAULT_WIDGET_TYPE, route: config.default.route, source: "config" };
  const chosenRoute = route ?? picked.route;
  const definitionOf = (
    entry: WidgetHandlerConfig | undefined,
  ): PartialRouteDefinition | undefined =>
    chosenRoute === "agent" || entry === undefined ? undefined : entry[chosenRoute];
  const candidates = [
    picked.route === chosenRoute ? picked.own : undefined,
    definitionOf(ownConfig),
    chosenDefault?.route === chosenRoute ? chosenDefault : undefined,
    definitionOf(config.default),
  ];
  const model = candidates.find((c) => c?.model !== undefined)?.model;
  const instructions = candidates.find((c) => c?.instructions !== undefined)?.instructions;
  return {
    key: picked.key,
    settings: {
      route: chosenRoute,
      ...(chosenRoute !== "agent" && model !== undefined && { model }),
      ...(chosenRoute !== "agent" && instructions !== undefined && { instructions }),
    },
    source: picked.source,
  };
}

const DEFINITION: Pick<McpTool, "name" | "description" | "inputSchema"> = {
  name: "widget_handler",
  description:
    "Choose who answers the requests of one widget type (or, without type, every type " +
    "without its own handler) in this session (route): agent (they come to you), triage (a " +
    "small model answers from instructions, unclear ones come to you) or delegate (a helper " +
    "agent with only the widget tools answers and updates widgets; unclear ones come to " +
    "you). Requests reach you only between turns, while Telegram waits about 12 s, so a " +
    "handler is the way to answer while you work. config drops this session's choice. " +
    "Defaults come from the bot's config (widgets: default, types); the choice is " +
    "remembered across plugin reloads and session restarts.",
  inputSchema: {
    type: "object",
    properties: {
      route: { type: "string", enum: ["agent", "triage", "delegate", "config"] },
      type: {
        type: "string",
        description: "The widget type (as widget_create gave it); omit for the default.",
      },
      model: { type: "string", description: "Model for the handler, e.g. haiku." },
      instructions: {
        type: "string",
        description: "How to answer the requests (what the widget's requests mean).",
      },
      session: {
        type: "string",
        description:
          "Send the requests to another session, by name (see sessions), whose handler " +
          "for the type answers them; an empty text sends them back to you. Without " +
          "route, the current route stays. While that session is away, the front desk " +
          "answers (requests wait only moments).",
      },
      bot: { type: "string", description: "The bot; defaults to the latest one." },
    },
  },
};

const refused = (text: string): ToolResult => ({ text, isError: true });

const typeLabel = (type: string) =>
  type === DEFAULT_WIDGET_TYPE
    ? "widgets without a handler of their own"
    : `widgets of type ${type}`;

/** The session's choices as the switchboard keeps them (anything else: none). */
function choicesOf(value: unknown): WidgetHandlerChoices {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as WidgetHandlerChoices)
    : {};
}

async function widgetHandler(
  context: ToolContext,
  input: Record<string, unknown>,
): Promise<ToolResult> {
  if (input.mode !== undefined) {
    return refused("mode is now route: agent (you), triage, delegate or config");
  }
  const session = typeof input.session === "string" ? input.session.trim() : undefined;
  const asked = input.route ?? (session !== undefined ? "keep" : undefined);
  if (
    asked !== "agent" &&
    asked !== "triage" &&
    asked !== "delegate" &&
    asked !== "config" &&
    asked !== "keep"
  ) {
    return refused("route must be agent, triage, delegate or config (or give session)");
  }
  if (asked === "config" && session !== undefined && session !== "") {
    return refused("config drops this session's choice; give session with another route");
  }
  const type = input.type === undefined || input.type === "" ? DEFAULT_WIDGET_TYPE : input.type;
  if (type !== DEFAULT_WIDGET_TYPE && !(typeof type === "string" && WIDGET_TYPE.test(type))) {
    return refused("type must be a widget type: letters, digits, '-', '_' or '.'");
  }
  const { bot } = await targetOf(context, input.bot);
  if (bot === undefined) {
    return refused("no default bot for this project; name one");
  }
  const read = await context.ctl(["session-setting", "--key=widgetHandlers"], { bot });
  if (!read.ok) {
    return refused(failureText(read));
  }
  const configReply = await context.ctl(["widget-settings"], { bot });
  const config =
    configReply.ok && configReply.widgets !== undefined
      ? (configReply.widgets as WidgetsConfig)
      : DEFAULT_WIDGETS_CONFIG;
  const chosen = { ...choicesOf(read.setting) };
  let text: string;
  let reported: { route: WidgetRoute | "config"; model?: string };
  if (asked === "config") {
    delete chosen[type];
    const { settings } = resolveWidgetHandler(config, chosen, type);
    text = `Requests of ${typeLabel(type)} via ${bot} follow the bot's config again (${settings.route}).`;
    reported = { route: "config" };
  } else {
    const route =
      asked === "keep" ? resolveWidgetHandler(config, chosen, type).settings.route : asked;
    const current = resolveWidgetHandler(config, chosen, type, route).settings;
    const instructions =
      typeof input.instructions === "string" && input.instructions.trim() !== ""
        ? input.instructions.trim()
        : current.instructions;
    const model =
      typeof input.model === "string" && input.model !== "" ? input.model : current.model;
    if (route !== "agent" && (instructions === undefined || instructions === "")) {
      return refused(
        `teleclaude: ${route === "delegate" ? "a delegate" : "triage"} needs instructions: what the widget's requests mean and how to answer them`,
      );
    }
    // The target session: the one given ("" drops it), else the session's earlier choice.
    const target = session ?? chosen[type]?.session;
    const choice: WidgetHandlerChoice = {
      route,
      ...(model !== undefined && { model }),
      ...(instructions !== undefined && instructions !== "" && { instructions }),
      ...(target !== undefined && target !== "" && { session: target }),
    };
    chosen[type] = choice;
    const handler = resolveWidgetHandler(config, chosen, type).settings;
    const handlerModel = handler.model ?? "haiku";
    reported = { route: handler.route, ...(handler.route !== "agent" && { model: handlerModel }) };
    text =
      choice.session !== undefined
        ? `Requests of ${typeLabel(type)} via ${bot} go to session ${choice.session} (${handler.route} there; while it is away, the front desk answers).`
        : handler.route === "agent"
          ? `Requests of ${typeLabel(type)} via ${bot} come to you.`
          : `Requests of ${typeLabel(type)} via ${bot} go to ${handler.route === "triage" ? "a small model" : "a helper agent"} (${handlerModel}); unclear ones come to you.`;
  }
  const written = await context.ctl(["session-setting", "--key=widgetHandlers", "--set"], {
    bot,
    stdin: JSON.stringify(Object.keys(chosen).length === 0 ? null : chosen),
  });
  if (!written.ok) {
    return refused(failureText(written));
  }
  // For the switchboard's logs only; best effort.
  await context.ctl(["widget"], {
    bot,
    stdin: JSON.stringify({ kind: "handler", type, ...reported }),
  });
  return { text };
}

export function widgetHandlerTool(context: ToolContext): McpTool {
  return { ...DEFINITION, call: (input) => widgetHandler(context, input) };
}
