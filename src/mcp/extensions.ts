/**
 * The bots' extension tools (docs/design/extensions.md#session-tools), served by the MCP server:
 * each attached bot lists the tools its extensions offer this session (the switchboard leaves out
 * what the session's policy refuses), and a call goes to the bot that offers it, which hands it
 * to the extension. The list depends on the attached bots, so it is asked again
 * (`ExtensionToolSet`). In Claude Code the plugin's mod registers the same definitions
 * (`teleclaude mcp extensions`) and passes each call on (`teleclaude mcp call`).
 *
 * What an extension answers is its own text; the switchboard checks every call (only the attached
 * session, its policy), so nothing here widens access.
 */

import type { ExtensionAnswer, ExtensionsResult } from "../shared/protocol.js";
import type { DynamicTools, McpTool, ToolResult, ToolSchema } from "./server.js";
import type { CtlReply, CtlRunner } from "./session.js";

/** Tools only the plugin's mod defines: an extension tool never takes their names either. */
export const PLUGIN_TOOL_NAMES: readonly string[] = ["connect", "disconnect", "restart"];

/** What one attached bot's extensions offer this session. */
export interface BotOffer {
  bot: string;
  /** The extensions on (for `/teleclaude <extension>`). */
  extensions: string[];
  /** Their skill text ("" when none brings one). */
  skill: string;
  tools: ExtensionsResult["tools"];
}

/** An extension tool's definition, as the session sees it. */
export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: ToolSchema;
}

const BOT_PROPERTY = {
  type: "string",
  description: "The bot to ask, when several attached bots have this tool.",
};

/** The definition of an extension's tool: its schema with `bot`, and where it comes from. */
export function extensionToolDefinition(tool: ExtensionsResult["tools"][number]): ToolDefinition {
  const schema = tool.inputSchema;
  const properties =
    typeof schema.properties === "object" && schema.properties !== null
      ? (schema.properties as Record<string, unknown>)
      : {};
  return {
    name: tool.name,
    description:
      `${tool.description} (From the ${tool.extension} extension of the teleclaude bot; ` +
      "load the teleclaude:extensions skill for how to use it.)",
    inputSchema: {
      ...schema,
      type: "object",
      properties: { ...properties, bot: BOT_PROPERTY },
    } as ToolSchema,
  };
}

/**
 * What a bot's extensions offer this session; undefined when it offers nothing: the session is
 * not attached to it, its switchboard is not running, or predates extensions.
 */
export async function botOffer(ctl: CtlRunner, bot: string): Promise<BotOffer | undefined> {
  const reply = await ctl(["extensions"], { bot });
  const listed = reply.ok ? (reply.extensions as ExtensionsResult | undefined) : undefined;
  if (listed === undefined || !Array.isArray(listed.tools)) {
    return undefined;
  }
  return {
    bot,
    extensions: Array.isArray(listed.extensions) ? listed.extensions : [],
    skill: typeof listed.skill === "string" ? listed.skill : "",
    tools: listed.tools,
  };
}

/** The bots to ask: the ones named, else every configured bot (ctl never starts a switchboard). */
async function botsToAsk(ctl: CtlRunner, named?: readonly string[]): Promise<string[]> {
  if (named !== undefined) {
    return [...named];
  }
  const reply = await ctl(["bots"]);
  return reply.ok && Array.isArray(reply.bots)
    ? reply.bots.filter((bot): bot is string => typeof bot === "string")
    : [];
}

/** What the bots this session is attached to offer, in the order asked. */
export async function attachedOffers(
  ctl: CtlRunner,
  bots?: readonly string[],
): Promise<BotOffer[]> {
  const asked = await botsToAsk(ctl, bots);
  const offers = await Promise.all(asked.map((bot) => botOffer(ctl, bot)));
  return offers.filter((offer): offer is BotOffer => offer !== undefined);
}

/**
 * The bot a call goes to among those offering the tool: the one named (`bot`), else the only one;
 * a string: why there is none.
 */
export function pickBot(
  tool: string,
  offering: readonly string[],
  named: unknown,
): { bot: string } | { refused: string } {
  if (offering.length === 0) {
    return { refused: `teleclaude: no bot this session is attached to has ${tool} now` };
  }
  if (typeof named === "string" && named !== "") {
    return offering.includes(named)
      ? { bot: named }
      : {
          refused: `teleclaude: ${named} has no ${tool} (the bots with it: ${offering.join(", ")})`,
        };
  }
  if (offering.length === 1) {
    return { bot: offering[0] as string };
  }
  return {
    refused: `teleclaude: several bots have ${tool}; name one with bot (${offering.join(", ")})`,
  };
}

/** Calls an extension tool on a bot: the input without `bot`, as the switchboard takes it. */
export async function callExtensionTool(
  ctl: CtlRunner,
  tool: string,
  offering: readonly string[],
  args: Record<string, unknown>,
): Promise<ToolResult> {
  const { bot: named, ...input } = args;
  const picked = pickBot(tool, offering, named);
  if ("refused" in picked) {
    return { text: picked.refused, isError: true };
  }
  const reply: CtlReply = await ctl(["extension-call", `--tool=${tool}`], {
    bot: picked.bot,
    stdin: JSON.stringify(input),
  });
  const answer = reply.extensionAnswer as ExtensionAnswer | undefined;
  if (!reply.ok || answer === undefined) {
    const message = reply.message ?? reply.error ?? `${tool} failed`;
    return { text: `teleclaude: ${message.replace(/^(teleclaude: )+/, "")}`, isError: true };
  }
  return answer.error === true ? { text: answer.text, isError: true } : { text: answer.text };
}

/**
 * The tools the offers make: one per name (several bots may offer it; the call picks one), none
 * that takes a name in `reserved` (teleclaude's own tools). `skipped`: the names left out.
 */
export function extensionTools(
  offers: readonly BotOffer[],
  ctl: CtlRunner,
  reserved: ReadonlySet<string>,
): { tools: McpTool[]; skipped: string[] } {
  const byName = new Map<string, { definition: ToolDefinition; bots: string[] }>();
  const skipped = new Set<string>();
  for (const offer of offers) {
    for (const tool of offer.tools) {
      if (reserved.has(tool.name)) {
        skipped.add(tool.name);
        continue;
      }
      const known = byName.get(tool.name);
      if (known === undefined) {
        byName.set(tool.name, { definition: extensionToolDefinition(tool), bots: [offer.bot] });
      } else if (!known.bots.includes(offer.bot)) {
        known.bots.push(offer.bot);
      }
    }
  }
  const tools = [...byName.values()].map(
    ({ definition, bots }): McpTool => ({
      ...definition,
      call: (args) => callExtensionTool(ctl, definition.name, bots, args),
    }),
  );
  return { tools, skipped: [...skipped] };
}

/**
 * The attached bots' extension tools, for the long-running MCP server: stale until some bot
 * answers for the session (it may attach after its server starts).
 */
export class ExtensionToolSet implements DynamicTools {
  readonly #ctl: CtlRunner;
  readonly #reserved: ReadonlySet<string>;
  #tools: McpTool[] = [];
  #signature = "[]";
  #attached = false;
  #pending: Promise<boolean> | undefined;

  constructor(ctl: CtlRunner, reserved: ReadonlySet<string>) {
    this.#ctl = ctl;
    this.#reserved = reserved;
  }

  current(): readonly McpTool[] {
    return this.#tools;
  }

  stale(): boolean {
    return !this.#attached;
  }

  refresh(): Promise<boolean> {
    // One asking at a time: callers that come meanwhile share its answer.
    this.#pending ??= this.#ask().finally(() => {
      this.#pending = undefined;
    });
    return this.#pending;
  }

  async #ask(): Promise<boolean> {
    const offers = await attachedOffers(this.#ctl);
    this.#attached = offers.length > 0;
    const { tools } = extensionTools(offers, this.#ctl, this.#reserved);
    const signature = JSON.stringify(
      tools.map(({ name, description, inputSchema }) => [name, description, inputSchema]),
    );
    const changed = signature !== this.#signature;
    this.#tools = tools;
    this.#signature = signature;
    return changed;
  }
}
