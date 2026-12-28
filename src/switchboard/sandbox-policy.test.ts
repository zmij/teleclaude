import { describe, expect, it } from "vitest";
import type { Request } from "../shared/protocol.js";
import type { SandboxesConfig, SandboxProfile } from "../shared/sandboxes.js";
import { type SandboxContext, sandboxVerdict } from "./sandbox-policy.js";

const OWNER = 1000;
const ALICE = 2001;
const BOB = 2002;
const GROUP = -100123;
const OTHER_GROUP = -100999;

function profile(extra: Partial<SandboxProfile> = {}): SandboxProfile {
  return {
    name: "playground",
    per: "creator",
    chats: [GROUP],
    repos: ["me/shared"],
    talksTo: ["playground"],
    ownerTerminal: false,
    frontDesk: false,
    container: true,
    ...extra,
  };
}

function context(
  extra: Partial<SandboxProfile> = {},
  creator: number | null = ALICE,
  more: Partial<SandboxContext> = {},
) {
  const playground = profile(extra);
  const config: SandboxesConfig = {
    profiles: new Map([[playground.name, playground]]),
    creators: new Map([
      [ALICE, { id: ALICE, name: "Alice", sandbox: "playground", repos: [] }],
      [BOB, { id: BOB, name: "Bob", sandbox: "playground", repos: ["me/bob"], roles: ["bob"] }],
    ]),
  };
  const sendTargets: string[] = [];
  const ctx: SandboxContext = {
    config,
    profile: playground,
    creator: creator ?? undefined,
    creatorConnected: true,
    ownerTerminal: playground.ownerTerminal,
    ownerId: OWNER,
    sendTarget: (to) => {
      sendTargets.push(JSON.stringify(to));
      return to === "front" ? undefined : "not a peer";
    },
    madePoll: (pollId) => pollId === "mine",
    ...more,
  };
  return ctx;
}

function verdict(request: Record<string, unknown>, ctx: SandboxContext = context()) {
  return sandboxVerdict({ id: 1, sessionId: "s", ...request } as unknown as Request, ctx);
}

describe("the sandbox policy", () => {
  it.each([
    "shutdown",
    "resume-polling",
    "admin",
    "access",
    "bots",
    "logs",
    "guard-decide",
    "welcome-post",
    "inline",
    "handoff",
    "runner-restart",
    "all-watch",
    "runtime-settings",
    "usage",
    "metrics",
    "info",
    "stickers",
    "commands",
    "extension-command",
    "widget",
    "spawn",
    "spawn-answer",
    "spawn-models",
    "busy-folders",
    "runner",
    "runner-status",
    "runner-check",
    "runner-redact",
    "runner-commands",
    "lead",
    "role-pick-answer",
    "inline-discover-answer",
    "command-answer",
    "auth-challenge",
    "auth-prove",
    "auth-remote",
  ])("refuses %s, whatever share.trusted says", (type) => {
    expect(verdict({ type }).ok).toBe(false);
  });

  it("lets the front desk's profile answer commands and role picks", () => {
    const ctx = context({ frontDesk: true }, null);
    expect(verdict({ type: "command-answer" }, ctx).ok).toBe(true);
    expect(verdict({ type: "role-pick-answer" }, ctx).ok).toBe(true);
  });

  it("holds the roles its profile and creator give it, and no others", () => {
    // No roles configured: it may set none.
    expect(verdict({ type: "roles", roles: ["reviewer"] })).toMatchObject({
      ok: false,
      reason: expect.stringContaining("roles: in the config): none here"),
    });
    expect(verdict({ type: "roles", roles: ["front-desk"] }).ok).toBe(false);
    expect(verdict({ type: "roles", roles: [] }).ok).toBe(true);
    expect(verdict({ type: "roles", roles: ["front-desk"] }, context({ frontDesk: true })).ok).toBe(
      true,
    );
    // The profile's dev and Bob's own role.
    const bob = context({ roles: ["dev"] }, BOB);
    expect(verdict({ type: "roles", roles: ["bob", "dev"] }, bob).ok).toBe(true);
    expect(verdict({ type: "roles", roles: ["dad"] }, bob)).toMatchObject({
      ok: false,
      reason: expect.stringContaining("bob, dev"),
    });
    // It answers its roles' work, but leads none.
    expect(verdict({ type: "role-pick-answer" }, bob).ok).toBe(true);
    expect(verdict({ type: "command-answer" }, bob).ok).toBe(true);
    expect(verdict({ type: "lead", role: "dev" }, bob).ok).toBe(false);
  });

  it("posts only in its chats and its creator's DM, which is the default", () => {
    expect(verdict({ type: "send", chatId: GROUP, text: "hi" }).ok).toBe(true);
    expect(verdict({ type: "send", chatId: ALICE, text: "hi" }).ok).toBe(true);
    expect(verdict({ type: "send", chatId: OTHER_GROUP, text: "hi" })).toMatchObject({
      ok: false,
      reason: expect.stringContaining("outside sandbox playground"),
    });
    expect(verdict({ type: "send", chatId: BOB, text: "hi" }).ok).toBe(false);
    expect(verdict({ type: "send", chatId: OWNER, text: "hi" }).ok).toBe(false);
    const filled = verdict({ type: "send", text: "hi" });
    expect(filled).toEqual({
      ok: true,
      request: expect.objectContaining({ chatId: ALICE }),
    });
    // A shared session has no creator: it names the chat.
    expect(verdict({ type: "send", text: "hi" }, context({}, null)).ok).toBe(false);
  });

  it("posts in the owner's DM only with owner-terminal, and never reads it", () => {
    const ctx = context({ ownerTerminal: true });
    expect(verdict({ type: "send", chatId: OWNER, text: "hi" }, ctx).ok).toBe(true);
    expect(verdict({ type: "history", chatId: OWNER }, ctx).ok).toBe(false);
  });

  it("refuses the owner's @all answers without an owner terminal", () => {
    expect(verdict({ type: "send", chatId: GROUP, text: "x", fanOut: "f1" }).ok).toBe(false);
    expect(verdict({ type: "send-media", chatId: GROUP, files: [], fanOut: "f1" }).ok).toBe(false);
  });

  it.each([
    "edit",
    "delete-own",
    "draft",
    "react",
    "chat-action",
    "button-presses",
    "history",
    "history-count",
    "keep",
    "pins",
    "topics",
    "download",
    "transcribe",
    "reactions-subscribe",
    "reactions-unsubscribe",
    "send-media",
  ])("keeps %s to its chats", (type) => {
    expect(verdict({ type, chatId: OTHER_GROUP }).ok).toBe(false);
    expect(verdict({ type, chatId: GROUP }).ok).toBe(true);
  });

  it("forwards only between its chats", () => {
    expect(verdict({ type: "forward", fromChatId: GROUP, chatId: ALICE, messageIds: [1] }).ok).toBe(
      true,
    );
    expect(
      verdict({ type: "forward", fromChatId: OTHER_GROUP, chatId: ALICE, messageIds: [1] }).ok,
    ).toBe(false);
    expect(
      verdict({ type: "forward", fromChatId: GROUP, chatId: OTHER_GROUP, messageIds: [1] }).ok,
    ).toBe(false);
  });

  it("makes polls in its chats, and closes and reads only its own", () => {
    expect(verdict({ type: "poll-create", poll: { question: "?", options: ["a"] } })).toEqual({
      ok: true,
      request: expect.objectContaining({ poll: expect.objectContaining({ chatId: ALICE }) }),
    });
    expect(
      verdict({ type: "poll-create", poll: { question: "?", options: ["a"], chatId: OTHER_GROUP } })
        .ok,
    ).toBe(false);
    expect(verdict({ type: "poll-close", pollId: "mine" }).ok).toBe(true);
    expect(verdict({ type: "poll-close", pollId: "owners" }).ok).toBe(false);
    expect(verdict({ type: "poll-results", pollId: "owners" }).ok).toBe(false);
  });

  it("watches topics only in its chats, and no hashtags", () => {
    const watch = (chatId: number) => ({ chatId, threadId: 3, route: "agent" });
    expect(verdict({ type: "topic-watches", watches: [watch(GROUP)] }).ok).toBe(true);
    expect(verdict({ type: "topic-watches", watches: [watch(OTHER_GROUP)] }).ok).toBe(false);
    expect(verdict({ type: "tags", overrides: [{ tag: "bug" }] }).ok).toBe(false);
    expect(verdict({ type: "tags" }).ok).toBe(true);
  });

  it("sends to other sessions only as the switchboard says it may", () => {
    expect(verdict({ type: "session-send", to: "front", text: "hi" }).ok).toBe(true);
    expect(verdict({ type: "session-send", to: "owners-session", text: "hi" })).toEqual({
      ok: false,
      reason: "not a peer",
    });
    // An answer to a multicast it got goes back to its sender only.
    expect(verdict({ type: "session-send", replyTo: "m1", text: "hi" }).ok).toBe(true);
  });

  it("keeps its own timers, routed only to whom it may send", () => {
    const set = (route?: unknown) =>
      verdict({
        type: "timer",
        action: { kind: "set", spec: { in: "5m", ...(route !== undefined && { route }) } },
      });
    expect(set().ok).toBe(true);
    expect(set({ kind: "session", to: "front" }).ok).toBe(true);
    expect(set({ kind: "session", to: "owners-session" })).toEqual({
      ok: false,
      reason: "not a peer",
    });
    expect(set({ kind: "role", role: "coder" })).toEqual({ ok: false, reason: "not a peer" });
    expect(verdict({ type: "timer", action: { kind: "list" } }).ok).toBe(true);
    expect(verdict({ type: "timer", action: { kind: "list", all: true } })).toEqual({
      ok: false,
      reason: "a sandbox session lists only its own timers",
    });
    expect(verdict({ type: "timer", action: { kind: "cancel", name: "x" } }).ok).toBe(true);
  });

  it("sets action timers only in its chats, and on its own polls", () => {
    const set = (action: unknown) =>
      verdict({ type: "timer", action: { kind: "set", spec: { in: "5m", do: action } } });
    // Its creator's DM by default, filled in.
    expect(set({ kind: "send", text: "hi" })).toMatchObject({
      ok: true,
      request: { action: { spec: { do: { kind: "send", text: "hi", chatId: ALICE } } } },
    });
    expect(set({ kind: "unpin", messageId: 3, chatId: OWNER })).toMatchObject({ ok: false });
    expect(set({ kind: "close-poll", pollId: "mine" }).ok).toBe(true);
    expect(set({ kind: "close-poll", pollId: "theirs" })).toEqual({
      ok: false,
      reason: "a sandbox session closes only its own polls",
    });
  });

  it("gets GitHub tokens only for its repositories, naming no App but its roles'", () => {
    const token = (input: unknown, ctx?: SandboxContext) =>
      verdict({ type: "extension-call", tool: "github_token", input }, ctx);
    // The extension picks its roles' App (it is told the caller is a sandbox): nothing is filled in.
    expect(token({ repo: "me/shared" })).toEqual({
      ok: true,
      request: expect.objectContaining({ input: { repo: "me/shared" } }),
    });
    expect(token({ repo: "me/private" }).ok).toBe(false);
    expect(token({}).ok).toBe(false);
    expect(token({ repo: "me/shared", app: "owners-app" })).toMatchObject({
      ok: false,
      reason: expect.stringContaining("names no GitHub App"),
    });
    // Bob's own repository; his role's App may be named, another may not.
    const bob = context({}, BOB, { roleApps: ["bob-bot"] });
    expect(token({ repo: "me/bob", app: "bob-bot" }, bob).ok).toBe(true);
    expect(token({ repo: "me/bob", app: "dad-bot" }, bob)).toMatchObject({
      ok: false,
      reason: expect.stringContaining("its roles' GitHub App (bob-bot), never another"),
    });
    expect(token({ repo: "me/bob" }).ok).toBe(false);
    expect(verdict({ type: "extension-call", tool: "github_app_create", input: {} }).ok).toBe(
      false,
    );
    expect(verdict({ type: "extension-call", tool: "github_app_use", input: {} }).ok).toBe(false);
  });

  it("calls the settings tools only through a role with settings: true", () => {
    const settingsTool = (tool: string) => tool === "github_app_bind";
    const call = (ctx: SandboxContext) =>
      verdict({ type: "extension-call", tool: "github_app_bind", input: {} }, ctx);
    expect(call(context({}, ALICE, { settingsTool }))).toMatchObject({
      ok: false,
      reason: expect.stringContaining("only for a session holding a role with settings: true"),
    });
    expect(call(context({}, ALICE, { settingsTool, settings: true })).ok).toBe(true);
    // Other extension tools stay refused, settings role or not.
    expect(
      verdict(
        { type: "extension-call", tool: "github_post_approve", input: {} },
        context({}, ALICE, { settingsTool, settings: true }),
      ).ok,
    ).toBe(false);
  });

  it("calls the secretary role's tools only through that role", () => {
    const secretaryTool = (tool: string) => tool === "knowledge_spam_block_report";
    const call = (ctx: SandboxContext) =>
      verdict({ type: "extension-call", tool: "knowledge_spam_block_report", input: {} }, ctx);
    expect(call(context({}, ALICE, { secretaryTool }))).toMatchObject({
      ok: false,
      reason: expect.stringContaining("is the secretary role's: only for a session holding it"),
    });
    expect(call(context({}, ALICE, { secretaryTool, secretary: true })).ok).toBe(true);
    expect(
      verdict(
        { type: "extension-call", tool: "knowledge_concern_find", input: {} },
        context({}, ALICE, { secretaryTool, secretary: true }),
      ).ok,
    ).toBe(false);
  });

  it("calls the tools their extensions open to sandboxes, and refuses the others", () => {
    const sandboxTool = (tool: string) => tool === "images_generate";
    const settingsTool = (tool: string) => tool === "github_app_bind";
    const call = (tool: string, ctx: SandboxContext) =>
      verdict({ type: "extension-call", tool, input: { prompt: "a cat" } }, ctx);
    const ctx = context({}, ALICE, { sandboxTool, settingsTool });
    expect(call("images_generate", ctx)).toMatchObject({
      ok: true,
      request: { type: "extension-call", tool: "images_generate", input: { prompt: "a cat" } },
    });
    for (const tool of ["knowledge_concern_find", "github_post_approve"]) {
      expect(call(tool, ctx)).toMatchObject({
        ok: false,
        reason: expect.stringContaining(`extension tool ${tool} is not for sandbox sessions`),
      });
    }
    // A settings tool still needs its role; without the hook nothing is opened.
    expect(call("github_app_bind", ctx).ok).toBe(false);
    expect(call("images_generate", context({}, ALICE)).ok).toBe(false);
  });

  it("forces sandbox isolation on apps, with access no wider than the sandbox's", () => {
    const publish = (action: Record<string, unknown>) =>
      verdict({ type: "apps", action: { kind: "publish", dir: "/x", ...action } });
    expect(publish({})).toEqual({
      ok: true,
      request: expect.objectContaining({
        action: expect.objectContaining({
          isolation: "sandbox",
          access: { users: [ALICE], dm: false, group: false, chats: [GROUP] },
        }),
      }),
    });
    expect(publish({ isolation: "path" }).ok).toBe(false);
    expect(publish({ access: "public" }).ok).toBe(false);
    expect(publish({ access: { users: [], dm: true } }).ok).toBe(false);
    expect(publish({ access: { users: [BOB] } }).ok).toBe(false);
    expect(publish({ access: { chats: [GROUP] } }).ok).toBe(true);
    expect(verdict({ type: "apps", action: { kind: "list" } }).ok).toBe(false);
    expect(verdict({ type: "apps", action: { kind: "answer", request: "r" } }).ok).toBe(true);
  });

  it("forgets only its own identity", () => {
    expect(verdict({ type: "forget" }).ok).toBe(true);
    expect(verdict({ type: "forget", identity: "someone-else" }).ok).toBe(false);
  });

  it("asks for users in its creator's DM at most, once the creator opened it", () => {
    const filled = verdict({ type: "request-users", request: {} });
    expect(filled).toMatchObject({ ok: true, request: { chatId: ALICE } });
    expect(verdict({ type: "request-users", chatId: ALICE, request: {} }).ok).toBe(true);
    // Not another creator's DM, nor the owner's, even as its terminal.
    expect(verdict({ type: "request-users", chatId: BOB, request: {} })).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/creator's DM/),
    });
    const terminal = context({ ownerTerminal: true });
    expect(verdict({ type: "request-users", chatId: OWNER, request: {} }, terminal).ok).toBe(false);
    const away = { ...context(), creatorConnected: false };
    expect(verdict({ type: "request-users", request: {} }, away)).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/not opened/),
    });
    expect(verdict({ type: "request-users", request: {} }, context({}, null)).ok).toBe(false);
  });
});
