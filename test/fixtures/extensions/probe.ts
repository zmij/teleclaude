// A tiny extension that touches every part of the SDK, for the tests (never shipped).
import { defineExtension, type EventSource } from "../../../src/extension-sdk/index.js";

export interface ProbeConfig {
  greeting: string;
  /** Throw from activate, after registering things (to check they go). */
  fail?: boolean;
  /** Route for its feed's watch. */
  route?: "agent" | "deterministic";
  chat?: number;
}

/** What the tests reach into: the feed it emits on. */
export const probe: { feed?: EventSource; presses: string[] } = { presses: [] };

export default defineExtension<ProbeConfig>({
  name: "probe",
  description: "A test extension.",
  parseConfig: (section, at) => {
    const value = (section ?? {}) as Record<string, unknown>;
    if (value.greeting !== undefined && typeof value.greeting !== "string") {
      throw new Error(`${at.where}: greeting is text`);
    }
    return {
      greeting: (value.greeting as string | undefined) ?? "hello",
      ...(value.fail === true && { fail: true }),
      ...(value.route === "deterministic" && { route: "deterministic" as const }),
      ...(typeof value.chat === "number" && { chat: value.chat }),
    };
  },
  activate: (sdk) => {
    const config = sdk.config;
    probe.feed = sdk.events.source({
      name: "probe-feed",
      watchFor: (target) =>
        target === "mine"
          ? { route: "agent", identity: "id-9" } // a watch one session holds itself
          : target === "muddled"
            ? { route: "agent", identity: "id-9", role: "dev" } // refused: both
            : target === "watched"
              ? config.route === "deterministic"
                ? {
                    route: "deterministic",
                    ...(config.chat !== undefined && { chat: config.chat }),
                    text: "{summary} ({color}{shade})",
                  }
                : { route: "agent" }
              : undefined,
      values: (event) => ({
        shade: typeof event.data?.shade === "string" ? `, ${event.data.shade}` : "",
      }),
      buttons: async () => [[sdk.buttons.callback("Ack", "ack")]],
    });
    sdk.endpoints.register({
      path: "/probe",
      handle: async (request) => ({
        status: 200,
        body: `${config.greeting} ${request.body.toString("utf8")}`,
        contentType: "text/plain",
      }),
    });
    sdk.appRoutes.register({
      type: "probe-echo",
      check: (params) => (typeof params.tag === "string" ? [] : ["tag is text"]),
      handle: async (request) => ({
        status: 200,
        json: { tag: request.route.params.tag, path: request.path },
      }),
    });
    sdk.apps.methods.register("echo", async (input, call) => ({
      input,
      app: call.app.id,
      ...(call.person !== undefined && { user: call.person.userId }),
    }));
    sdk.apps.methods.register("broken", async () => {
      throw new Error("inside detail");
    });
    sdk.apps.pages.register({
      path: "hello",
      session: false,
      handle: async (request) => ({ status: 200, body: `hello from ${request.app.id}` }),
    });
    sdk.tools.register({
      name: "remember",
      description: "Keeps a value.",
      inputSchema: { type: "object", properties: { value: { type: "string" } } },
      handle: async (input, caller) => {
        const value = (input as { value?: unknown }).value;
        if (typeof value !== "string") {
          return { text: "value is text", error: true };
        }
        sdk.storage.set("last", { value, by: caller.identity });
        return { text: `kept ${value}` };
      },
    });
    sdk.skills.add("## probe\n\nCall probe_remember to keep a value.");
    sdk.commands.telegram({
      name: "probe",
      description: "Says hello.",
      handle: async (run) => `${config.greeting}, ${run.user.id}: ${run.args}`,
    });
    sdk.commands.session({
      name: "last",
      description: "The value kept last.",
      handle: async () => JSON.stringify(sdk.storage.get("last") ?? null),
    });
    sdk.buttons.onPress(async (press) => {
      probe.presses.push(press.data);
      // Answered: the pressed message says so (with a button left), or only loses its buttons.
      if (press.data === "answer") {
        return {
          toast: `pressed ${press.data}`,
          edit: { text: "answered", buttons: [[sdk.buttons.callback("Undo", "undo")]] },
        };
      }
      if (press.data === "close") {
        return { toast: `pressed ${press.data}`, edit: {} };
      }
      return { toast: `pressed ${press.data}` };
    });
    sdk.status(() => ({ ok: true, lines: [`greeting: ${config.greeting}`] }));
    if (config.fail === true) {
      throw new Error("asked to fail");
    }
  },
});
