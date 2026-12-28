import { describe, expect, it } from "vitest";
import { attachClaude, feed } from "../../test/fixtures/claude-session.js";
import type { ProviderModels } from "../shared/spawn.js";
import type { AskButton } from "./asks.js";
import { Conversation, type OwnerMessage, type TelegramOut } from "./conversion.js";
import { userLine } from "./harness/claude.js";
import {
  initModelOf,
  MAX_BUTTONS,
  modelButtons,
  modelLabel,
  modelOfLabel,
  modelPickerText,
  type SessionControl,
  setModelLine,
} from "./session-control.js";

const LIST: ProviderModels[] = [
  { provider: "anthropic", available: true, models: ["opus", "sonnet", "haiku"] },
  { provider: "codex", available: true, models: ["gpt-5.5", "gpt-5.5-mini"] },
];

describe("the model picker", () => {
  it("lists the models by provider and offers a button per other model", () => {
    const current = { name: "opus", provider: "anthropic" };
    expect(modelPickerText(current, LIST)).toBe(
      [
        "Model: opus (Anthropic).",
        "Anthropic: opus, sonnet, haiku",
        "Codex: gpt-5.5, gpt-5.5-mini",
        "/model <name> picks one too.",
      ].join("\n"),
    );
    expect(modelButtons(LIST, current)).toEqual([
      [
        { text: "sonnet · Anthropic", label: "model:anthropic:sonnet" },
        { text: "haiku · Anthropic", label: "model:anthropic:haiku" },
      ],
      [
        { text: "gpt-5.5 · Codex", label: "model:codex:gpt-5.5" },
        { text: "gpt-5.5-mini · Codex", label: "model:codex:gpt-5.5-mini" },
      ],
    ]);
  });

  it("says why a provider can't be used, and names no provider on the buttons with one", () => {
    const list: ProviderModels[] = [
      { provider: "anthropic", available: true, models: ["opus", "sonnet"], fallback: true },
      { provider: "codex", available: false, reason: "the proxy isn't installed", models: [] },
    ];
    const current = { provider: "anthropic" };
    expect(modelPickerText(current, list, { provider: "anthropic", model: "sonnet" })).toBe(
      [
        "Model: the default (Anthropic), switching to sonnet (Anthropic) at the end of the turn.",
        "Anthropic: opus, sonnet (built-in list)",
        "Codex: unavailable (the proxy isn't installed)",
        "/model <name> picks one too.",
      ].join("\n"),
    );
    expect(modelButtons(list, current)).toEqual([
      [
        { text: "opus", label: "model:anthropic:opus" },
        { text: "sonnet", label: "model:anthropic:sonnet" },
      ],
    ]);
  });

  it("puts no more buttons under the message than Telegram takes", () => {
    const many: ProviderModels[] = [
      {
        provider: "anthropic",
        available: true,
        models: Array.from({ length: 60 }, (_, i) => `a${i}`),
      },
      { provider: "codex", available: true, models: Array.from({ length: 60 }, (_, i) => `c${i}`) },
    ];
    expect(modelButtons(many, { provider: "anthropic" }).flat()).toHaveLength(MAX_BUTTONS);
    expect(modelPickerText({ provider: "anthropic" }, many)).toMatch(
      /Not every model fits under this message: \/model <name> picks any\.$/,
    );
  });

  it("reads a button's label back", () => {
    const choice = { provider: "codex", model: "gpt-5.5" };
    expect(modelOfLabel(modelLabel(choice))).toEqual(choice);
    expect(modelOfLabel("plan:sfp")).toBeUndefined();
  });

  it("writes set_model as claude's control request, and reads init's model", () => {
    expect(JSON.parse(setModelLine("r1", "haiku"))).toEqual({
      type: "control_request",
      request_id: "r1",
      request: { subtype: "set_model", model: "haiku" },
    });
    expect(initModelOf({ type: "system", subtype: "init", model: "claude-haiku-4-5" })).toBe(
      "claude-haiku-4-5",
    );
    expect(initModelOf({ type: "system", subtype: "init" })).toBeUndefined();
  });
});

/** Telegram, recorded. */
class FakeOut implements TelegramOut {
  readonly sent: { text: string; silent?: boolean; buttons?: AskButton[][] }[] = [];
  #next = 100;

  async send(
    text: string,
    options: { silent?: boolean; buttons?: AskButton[][] },
  ): Promise<number[] | undefined> {
    this.sent.push({ text, ...options });
    return [this.#next++];
  }
  async edit(): Promise<void> {}
  async typing(): Promise<void> {}
  async draft(): Promise<boolean> {
    return true;
  }
  async transcribe(): Promise<string | undefined> {
    return undefined;
  }
}

const result = () => ({ type: "result", subtype: "success", is_error: false });
const init = (model?: string) => ({
  type: "system",
  subtype: "init",
  session_id: "s",
  ...(model !== undefined && { model }),
});
const command = (name: string, args = ""): OwnerMessage => ({
  type: "message",
  text: `/${name}${args === "" ? "" : ` ${args}`}`,
  chat: { id: 7, type: "private" },
  from: { id: 7, access: "owner" },
  messageId: 50,
  command: { name, args },
});
const owner = (text: string): OwnerMessage => ({
  type: "message",
  text,
  chat: { id: 7, type: "private" },
  from: { id: 7, access: "owner" },
  messageId: 51,
});

/** A conversation with the runner's controls faked: what it was asked to do, in order. */
function controlled(start: { model?: string; provider?: string } = {}) {
  const out = new FakeOut();
  const stdin: string[] = [];
  const done: string[] = [];
  const launch = { model: start.model, provider: start.provider ?? "anthropic", fresh: false };
  let kept: string | undefined;
  let restarting: "now" | "later" | "stopping" = "later";
  const control: SessionControl = {
    model: () => ({
      provider: launch.provider,
      ...(launch.model !== undefined && { name: launch.model }),
    }),
    models: () => LIST,
    choose: async (model) => {
      const entry = [...LIST]
        .sort(
          (a, b) => Number(b.provider === launch.provider) - Number(a.provider === launch.provider),
        )
        .find((item) => item.models.includes(model));
      return entry === undefined
        ? { error: `no provider offers ${model}` }
        : { provider: entry.provider };
    },
    setModel: async (model, provider) => {
      launch.model = model;
      launch.provider = provider;
      done.push(`keep ${model} ${provider}`);
      return kept;
    },
    relaunch: (fresh) => {
      launch.fresh = launch.fresh || fresh;
      done.push(fresh ? "relaunch fresh" : "relaunch");
    },
    stop: () => done.push("stop"),
    start: () => done.push("start"),
    restartRunner: () => {
      done.push("restart runner");
      return restarting;
    },
  };
  const conversation = new Conversation(
    {
      out,
      now: () => 1_000_000,
      setTimer: () => ({ cancel: () => {} }),
      log: () => {},
      debug: () => {},
      control,
    },
    { progress: "none" },
  );
  /** claude (again): its connect turn, with the init that reports `model`. */
  const up = (model?: string) => {
    attachClaude(conversation, (line) => stdin.push(line), { connecting: true });
    feed(conversation, init(model));
    feed(conversation, result());
  };
  const flush = async () => {
    for (let i = 0; i < 3; i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    await conversation.settled();
  };
  const texts = () => out.sent.map((sent) => sent.text);
  return {
    out,
    stdin,
    done,
    launch,
    conversation,
    up,
    flush,
    texts,
    keepNote: (note: string) => {
      kept = note;
    },
    restartAnswer: (answer: "now" | "later" | "stopping") => {
      restarting = answer;
    },
  };
}

describe("Conversation: the owner's session control", () => {
  it("/model shows the picker, silently, and never goes to claude", async () => {
    const { out, stdin, conversation, up, flush } = controlled({ model: "opus" });
    up("claude-opus-5");
    await conversation.onOwnerMessage(command("model"));
    await flush();
    expect(out.sent.at(-1)?.text).toMatch(/^Model: opus \(Anthropic\)\./);
    expect(out.sent.at(-1)?.silent).toBe(true);
    expect(
      out.sent
        .at(-1)
        ?.buttons?.flat()
        .map((button) => button.label),
    ).toContain("model:anthropic:sonnet");
    expect(stdin.filter((line) => line.includes("/model"))).toEqual([]);
  });

  it("names the model claude reported when the launch gives none", async () => {
    const { out, conversation, up, flush } = controlled();
    up("claude-sonnet-5-5");
    await conversation.onOwnerMessage(command("model"));
    await flush();
    expect(out.sent.at(-1)?.text).toMatch(/^Model: claude-sonnet-5-5 \(Anthropic\)\./);
  });

  it("switches within a provider with set_model at the end of the turn; the next init reports it", async () => {
    const { stdin, done, conversation, up, flush, texts } = controlled({ model: "opus" });
    up("opus");
    await conversation.onOwnerMessage(owner("work"));
    await conversation.onOwnerMessage(command("model", "haiku"));
    await conversation.onOwnerMessage(owner("next"));
    await flush();
    expect(texts().at(-1)).toBe("🔀 Switching to haiku (Anthropic) at the end of the turn.");
    expect(stdin.at(-1)).toBe(userLine("work"));
    feed(conversation, result());
    const request = JSON.parse(stdin.at(-1) ?? "{}");
    expect(request.request).toEqual({ subtype: "set_model", model: "haiku" });
    // What waits goes in once claude answered.
    feed(conversation, {
      type: "control_response",
      response: {
        subtype: "success",
        request_id: request.request_id,
        response: { model: "haiku" },
      },
    });
    await flush();
    expect(texts()).toContain("🔀 On haiku now.");
    expect(done).toEqual(["keep haiku anthropic"]);
    expect(stdin.at(-1)).toBe(userLine("next"));
    feed(conversation, init("haiku"));
    expect(conversation.reportedModel).toBe("haiku");
  });

  it("starts claude again, resumed, when set_model is refused", async () => {
    const { stdin, done, conversation, up, flush, texts } = controlled({ model: "opus" });
    up("opus");
    await conversation.onOwnerMessage(command("model", "sonnet"));
    await flush();
    const request = JSON.parse(stdin.at(-1) ?? "{}");
    feed(conversation, {
      type: "control_response",
      response: { subtype: "error", request_id: request.request_id, error: "not found" },
    });
    await flush();
    expect(done).toEqual(["keep sonnet anthropic", "relaunch"]);
    conversation.detach();
    up("sonnet");
    await flush();
    expect(texts().at(-1)).toBe("🔀 On sonnet now.");
    expect(conversation.reportedModel).toBe("sonnet");
  });

  it("switches to another provider with a relaunch, resumed", async () => {
    const { stdin, done, launch, conversation, up, flush, texts } = controlled({ model: "opus" });
    up("opus");
    conversation.onButtonPress({
      type: "button-press",
      chatId: 7,
      messageId: 100,
      text: "gpt-5.5 · Codex",
      label: "model:codex:gpt-5.5",
      user: { id: 7, access: "owner" },
    });
    await flush();
    expect(texts().at(-1)).toBe("🔀 Switching to gpt-5.5 (Codex).");
    expect(done).toEqual(["keep gpt-5.5 codex", "relaunch"]);
    expect(launch.fresh).toBe(false);
    expect(stdin.some((line) => line.includes("set_model"))).toBe(false);
    // Nothing goes to the old claude meanwhile.
    await conversation.onOwnerMessage(owner("hello"));
    expect(stdin.some((line) => line === userLine("hello"))).toBe(false);
    conversation.detach();
    up("gpt-5.5");
    await flush();
    expect(texts()).toContain("🔀 On gpt-5.5 now.");
    expect(conversation.reportedModel).toBe("gpt-5.5");
    expect(stdin.at(-1)).toBe(userLine("hello"));
  });

  it("refuses a model no provider offers, and says it is already on one", async () => {
    const { done, conversation, up, flush, texts } = controlled({ model: "opus" });
    up("opus");
    await conversation.onOwnerMessage(command("model", "nope"));
    await conversation.onOwnerMessage(command("model", "opus"));
    await flush();
    expect(texts()).toEqual([
      "⚠️ Can't switch to nope: no provider offers nope.",
      "Already on opus.",
    ]);
    expect(done).toEqual([]);
  });

  it("tells the owner when the model isn't kept", async () => {
    const { conversation, up, flush, texts, keepNote } = controlled({
      model: "opus",
      provider: "codex",
    });
    keepNote("there is no runner config to keep it in");
    up("opus");
    await conversation.onOwnerMessage(command("model", "sonnet"));
    await flush();
    expect(texts()).toContain("⚠️ sonnet: there is no runner config to keep it in.");
  });

  it("/restart_session starts claude again, resumed, at the end of the turn", async () => {
    const { done, conversation, up, flush, texts } = controlled();
    up();
    await conversation.onOwnerMessage(owner("work"));
    await conversation.onOwnerMessage(command("restart_session"));
    await flush();
    expect(texts().at(-1)).toBe("↻ Restarting the session at the end of the turn.");
    expect(done).toEqual([]);
    feed(conversation, result());
    expect(done).toEqual(["relaunch"]);
    conversation.detach();
    up();
    await flush();
    expect(texts().at(-1)).toBe("↻ The session started again.");
  });

  it("/restart_runner asks the runner to restart, and says when", async () => {
    const { done, conversation, up, flush, texts, restartAnswer } = controlled();
    up();
    await conversation.onOwnerMessage(command("restart_runner"));
    restartAnswer("now");
    await conversation.onOwnerMessage(command("restart_runner"));
    restartAnswer("stopping");
    await conversation.onOwnerMessage(command("restart_runner"));
    await conversation.onOwnerMessage(command("restart_runner", "now"));
    await flush();
    expect(done).toEqual(["restart runner", "restart runner", "restart runner"]);
    expect(texts()).toEqual([
      "↻ Restarting the runner at every session's next edge: the end of its turn, or its next tool call, which runs after the restart; background work runs to its end first.",
      "↻ Restarting the runner.",
      "The runner is stopping already.",
      "/restart_runner takes no arguments: it restarts the runner at every session's next edge (the end of its turn, or its next tool call), once its background work ended.",
    ]);
  });

  it("/clear starts a new conversation, and what waits goes there", async () => {
    const { stdin, done, launch, conversation, up, flush, texts } = controlled();
    up();
    await conversation.onOwnerMessage(command("clear"));
    await conversation.onOwnerMessage(owner("fresh start"));
    await flush();
    expect(texts()[0]).toBe("🧹 Starting a new conversation.");
    expect(done).toEqual(["relaunch fresh"]);
    expect(launch.fresh).toBe(true);
    expect(stdin.some((line) => line === userLine("fresh start"))).toBe(false);
    conversation.detach();
    up();
    await flush();
    expect(texts()).toContain("🧹 New conversation.");
    expect(stdin.at(-1)).toBe(userLine("fresh start"));
  });

  it("takes arguments to /clear and /restart_session as a mistake", async () => {
    const { done, conversation, up, flush, texts } = controlled();
    up();
    await conversation.onOwnerMessage(command("clear", "all"));
    await conversation.onOwnerMessage(command("restart_session", "now"));
    await flush();
    expect(texts()).toEqual([
      "/clear takes no arguments: it starts a new conversation.",
      "/restart_session takes no arguments: it starts claude again, resumed.",
    ]);
    expect(done).toEqual([]);
  });

  it("stops at the end of the turn, keeps what comes meanwhile, and starts again", async () => {
    const { stdin, done, conversation, up, flush, texts } = controlled();
    up();
    await conversation.onOwnerMessage(owner("work"));
    expect(conversation.running).toBe(true);
    conversation.stop();
    // What the /sessions dialogue reads: a stop waits for the end of the turn.
    expect(conversation.stopping).toBe(true);
    await flush();
    expect(texts().at(-1)).toBe("⏹ Stopping the session at the end of the turn.");
    feed(conversation, result());
    await flush();
    expect(done).toEqual(["stop"]);
    expect(conversation.stopped).toBe(true);
    expect(conversation.stopping).toBe(false);
    conversation.detach();
    expect(conversation.running).toBe(false);
    await conversation.onOwnerMessage(owner("later"));
    await flush();
    expect(texts().at(-1)).toBe(
      "⏹ The session is stopped: your message waits (1 waiting) until it starts again.",
    );
    // Stopped is idle: the runner may restart (and the session stays stopped).
    expect(conversation.idle).toBe(true);
    conversation.start();
    expect(done).toEqual(["stop", "start"]);
    up();
    await flush();
    expect(texts().at(-1)).toBe("↻ The session started again.");
    expect(stdin.at(-1)).toBe(userLine("later"));
  });

  it("restarts a stopped session as a start, and clears it for its start", async () => {
    const { done, conversation, flush, texts } = controlled();
    conversation.markStopped();
    conversation.clear();
    conversation.restart();
    await flush();
    expect(done).toEqual(["relaunch fresh", "start"]);
    expect(texts()).toEqual([
      "🧹 The session is stopped: it starts a new conversation when it starts again.",
      "▶️ Starting the session.",
    ]);
  });

  it("goes to claude as it is without the runner's controls", async () => {
    const out = new FakeOut();
    const stdin: string[] = [];
    const conversation = new Conversation(
      { out, now: () => 0, setTimer: () => ({ cancel: () => {} }), log: () => {}, debug: () => {} },
      { progress: "none" },
    );
    attachClaude(conversation, (line) => stdin.push(line), { connecting: false });
    await conversation.onOwnerMessage(command("clear"));
    expect(stdin).toEqual([userLine("/clear")]);
  });
});
