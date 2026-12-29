import { describe, expect, it } from "vitest";
import {
  accessLabel,
  isSenderAccess,
  LIMITS,
  MAX_SESSION_MESSAGE,
  ProtocolError,
  parseMeter,
  parseRequest,
  parseServerMessage,
  type Request,
} from "./protocol.js";

describe("parseRequest", () => {
  it.each([
    { id: 1, type: "register", sessionId: "s", label: "project" },
    { id: 2, type: "attach", sessionId: "s" },
    { id: 3, type: "detach", sessionId: "s" },
    { id: 4, type: "status", sessionId: "s" },
    { id: 41, type: "health", sessionId: "s" },
    { id: 5, type: "send", sessionId: "s", text: "hello\nthere" },
    { id: 6, type: "send", sessionId: "s", text: "to a group", chatId: -100123 },
    { id: 7, type: "resume-polling", sessionId: "s" },
    { id: 9, type: "delegation", sessionId: "s", mode: "delegate+triage", model: "haiku" },
    { id: 10, type: "delegation", sessionId: "s", mode: "off" },
    { id: 8, type: "send", sessionId: "s", text: "in a thread", chatId: 5, threadId: 42 },
    { id: 81, type: "send", sessionId: "s", text: "an answer", fanOut: "fo-0123456789ab" },
    { id: 11, type: "runner", sessionId: "s", name: "project" },
    { id: 14, type: "runner", sessionId: "s", name: "project", spawnDefault: "transient" },
    { id: 17, type: "runner", sessionId: "s", name: "project", harness: true },
    {
      id: 21,
      type: "runner",
      sessionId: "s",
      name: "project",
      identity: "01a28ec4-2e0e-7934-9ac5-77b979251f4b",
      placeEvents: true,
    },
    { id: 18, type: "runner-redact", sessionId: "s", messageId: 42 },
    {
      id: 19,
      type: "runner-commands",
      sessionId: "s",
      commands: [{ command: "h_compact", description: "Free up context" }],
    },
    { id: 20, type: "runner-commands", sessionId: "s", commands: [] },
    { id: 12, type: "runner-status", sessionId: "s", status: "waiting" },
    { id: 15, type: "runner-check", sessionId: "s" },
    { id: 16, type: "runner-check", sessionId: "s", notify: true },
    {
      id: 13,
      type: "limits",
      sessionId: "s",
      windows: [
        { kind: "five_hour", percentUsed: 100, resetsAt: 1_800_000_000_000 },
        { kind: "seven_day", percentUsed: 23.5 },
      ],
      limited: true,
      resetsAt: 1_800_000_000_000,
    },
  ])("accepts $type", (request) => {
    expect(parseRequest(request)).toEqual(request);
  });

  it("checks a usage reading (#225, step 6)", () => {
    const limits = (fields: Record<string, unknown>) => () =>
      parseRequest({ id: 1, type: "limits", sessionId: "s", limited: false, ...fields });
    expect(limits({ limited: undefined })).toThrow(/limited must be a boolean/);
    expect(limits({ windows: "five_hour" })).toThrow(/windows must be an array/);
    expect(limits({ windows: [{ kind: "x", percentUsed: -1 }] })).toThrow(/percentUsed/);
    expect(limits({ windows: [{ percentUsed: 1 }] })).toThrow(/kind/);
    expect(limits({ resetsAt: "soon" })).toThrow(/resetsAt/);
    expect(limits({})()).toEqual({
      id: 1,
      type: "limits",
      sessionId: "s",
      windows: [],
      limited: false,
    });
  });

  it("checks a message to another session (#225, step 11)", () => {
    const send = (fields: Record<string, unknown>) => () =>
      parseRequest({
        id: 1,
        type: "session-send",
        sessionId: "s",
        to: "poc",
        text: "hi",
        ...fields,
      });
    expect(send({})()).toEqual({
      id: 1,
      type: "session-send",
      sessionId: "s",
      to: "poc",
      text: "hi",
    });
    expect(send({ to: " poc ", hold: false })()).toMatchObject({ to: "poc", hold: false });
    // hold: true is the default, so it is left out.
    expect(send({ hold: true })()).not.toHaveProperty("hold");
    expect(send({ to: "" })).toThrow(/to must name a session/);
    expect(send({ to: "x".repeat(129) })).toThrow(/to must name a session/);
    expect(send({ text: " " })).toThrow(/text is required/);
    expect(send({ text: "x".repeat(MAX_SESSION_MESSAGE + 1) })).toThrow(/too long/);
    expect(send({ hold: "no" })).toThrow(/hold must be a boolean/);
  });

  it("checks a multicast's target and an answer to one (fan-out step 3)", () => {
    const send = (fields: Record<string, unknown>) => () =>
      parseRequest({ id: 1, type: "session-send", sessionId: "s", text: "hi", ...fields });
    expect(send({ to: "role:Coder, design,coder" })()).toMatchObject({
      to: { roles: ["coder", "design"] },
    });
    expect(send({ to: "role:generic" })()).toMatchObject({ to: { roles: ["generic"] } });
    expect(send({ to: ["poc", " design ", "poc"] })()).toMatchObject({
      to: { sessions: ["poc", "design"] },
    });
    // The parsed forms, as clients send them, read the same.
    expect(send({ to: { roles: ["coder"] } })()).toMatchObject({ to: { roles: ["coder"] } });
    expect(send({ to: { sessions: ["poc"] } })()).toMatchObject({ to: { sessions: ["poc"] } });
    expect(send({ to: "role:" })).toThrow(/names one role or more/);
    expect(send({ to: "role:Bad_Name" })).toThrow(/not a role's name/);
    expect(send({ to: [] })).toThrow(/1 to 20 sessions/);
    expect(send({ to: Array.from({ length: 21 }, (_, i) => `s${i}`) })).toThrow(/1 to 20/);
    expect(send({ to: [""] })).toThrow(/each session in to/);
    expect(send({ to: { other: 1 } })).toThrow(/to must name a session/);

    // An answer names the multicast; to is then optional.
    expect(send({ replyTo: "mc-0123456789ab" })()).toEqual({
      id: 1,
      type: "session-send",
      sessionId: "s",
      text: "hi",
      replyTo: "mc-0123456789ab",
    });
    expect(send({ replyTo: "fo-0123456789ab" })).toThrow(/multicast id/);
    expect(send({})).toThrow(/to must name a session/);
  });

  it("checks the concerns a session message carries for their shape", () => {
    const send = (concerns: unknown) => () =>
      parseRequest({
        id: 1,
        type: "session-send",
        sessionId: "s",
        to: "poc",
        text: "hi",
        concerns,
      });
    expect(
      send([
        { kind: "intent", text: "Move watches", references: [{ kind: "issue", uri: "#1" }] },
      ])(),
    ).toMatchObject({
      concerns: [
        { kind: "intent", text: "Move watches", references: [{ kind: "issue", uri: "#1" }] },
      ],
    });
    expect(send(undefined)()).not.toHaveProperty("concerns");
    expect(send("x")).toThrow(/at most 8 concerns/);
    expect(send(Array.from({ length: 9 }, () => ({ kind: "a", text: "b" })))).toThrow(/at most 8/);
    expect(send([{ kind: "a" }])).toThrow(/kind .* and a text/);
    expect(send([{ kind: "a", text: "b", references: [{ kind: "issue" }] }])).toThrow(/uri/);
  });

  it("checks the sessions list's role filter", () => {
    const list = (role: unknown) => () =>
      parseRequest({ id: 1, type: "sessions", sessionId: "s", role });
    expect(list("coder")()).toEqual({ id: 1, type: "sessions", sessionId: "s", role: "coder" });
    expect(list("generic")()).toMatchObject({ role: "generic" });
    expect(list(undefined)()).toEqual({ id: 1, type: "sessions", sessionId: "s" });
    expect(list("Not A Role")).toThrow(/role's name/);
  });

  it("checks the files a message hands over, and a hand-off's requests", () => {
    const send = (files: unknown) => () =>
      parseRequest({ id: 1, type: "session-send", sessionId: "s", to: "poc", text: "hi", files });
    const upload = "ab".repeat(16);
    expect(send([{ path: "/tmp/a.txt" }, { upload }])()).toMatchObject({
      files: [{ path: "/tmp/a.txt" }, { upload }],
    });
    expect(send([])).toThrow(/1 to 10 files/);
    expect(send(Array.from({ length: 11 }, () => ({ path: "/a" })))).toThrow(/1 to 10 files/);
    expect(send([{ path: "relative.txt" }])).toThrow(/absolute/);
    expect(send([{ path: "/a\0b" }])).toThrow(/absolute/);
    expect(send([{ path: "/a", upload }])).toThrow(/either a path or an upload/);
    expect(send([{ upload: "../x" }])).toThrow(/upload id/);
    expect(send(["/a"])).toThrow(/an object/);

    const id = "cd".repeat(16);
    expect(parseRequest({ id: 1, type: "hand-off", sessionId: "s", handOff: id })).toEqual({
      id: 1,
      type: "hand-off",
      sessionId: "s",
      handOff: id,
    });
    expect(() => parseRequest({ id: 1, type: "hand-off", sessionId: "s", handOff: "x" })).toThrow(
      /hand-off id/,
    );
    const fetch = (fields: Record<string, unknown>) => () =>
      parseRequest({ id: 1, type: "hand-off-fetch", sessionId: "s", handOff: id, ...fields });
    expect(fetch({ file: 1, offset: 0 })()).toMatchObject({ file: 1, offset: 0 });
    expect(fetch({ file: 10, offset: 0 })).toThrow(/file must be/);
    expect(fetch({ file: 0, offset: -1 })).toThrow(/offset/);
  });

  it("wants a name on runner", () => {
    expect(() => parseRequest({ id: 1, type: "runner", sessionId: "s" })).toThrow(/name/);
    expect(() =>
      parseRequest({ id: 1, type: "runner", sessionId: "s", name: "p", harness: "yes" }),
    ).toThrow(/harness/);
    expect(() =>
      parseRequest({ id: 1, type: "runner", sessionId: "s", name: "p", identity: "../me" }),
    ).toThrow(/identity/);
    expect(() =>
      parseRequest({ id: 1, type: "runner", sessionId: "s", name: "p", placeEvents: "yes" }),
    ).toThrow(/placeEvents/);
    const runner = (buttons: unknown) => () =>
      parseRequest({ id: 1, type: "runner", sessionId: "s", name: "p", buttons });
    expect(runner([3, 5])()).toMatchObject({ buttons: [3, 5] });
    expect(runner([])()).not.toHaveProperty("buttons");
    expect(runner([0])).toThrow(/buttons/);
    expect(runner(["3"])).toThrow(/buttons/);
    expect(runner(Array.from({ length: 257 }, (_, i) => i + 1))).toThrow(/buttons/);
    expect(() =>
      parseRequest({ id: 1, type: "runner-redact", sessionId: "s", messageId: -1 }),
    ).toThrow(/messageId/);
  });

  it("takes only h_ commands Telegram can show from a runner's session", () => {
    const wrapCommands = (commands: unknown) => () =>
      parseRequest({ id: 1, type: "runner-commands", sessionId: "s", commands });
    const one = (command: unknown, description: unknown = "does it") =>
      wrapCommands([{ command, description }]);
    expect(one(`h_${"a".repeat(30)}`)).not.toThrow();
    for (const name of ["compact", "h_", "h_Compact", "h_a-b", `h_${"a".repeat(31)}`, "/h_x", 1]) {
      expect(one(name)).toThrow(/h_ and up to 30/);
    }
    for (const description of ["", " ", "two\nlines", "x".repeat(257), null]) {
      expect(one("h_x", description)).toThrow(/description/);
    }
    expect(wrapCommands("h_x")).toThrow(/list/);
    expect(
      wrapCommands(
        Array.from({ length: 101 }, (_, i) => ({ command: `h_${i}`, description: "d" })),
      ),
    ).toThrow(/at most 100/);
  });

  it("takes only a spawn lifetime as a runner's spawn default", () => {
    expect(() =>
      parseRequest({ id: 1, type: "runner", sessionId: "s", name: "p", spawnDefault: "forever" }),
    ).toThrow(/spawnDefault/);
  });

  it("takes only online or waiting as a runner's status", () => {
    for (const status of ["offline", "working", undefined, 1]) {
      expect(() => parseRequest({ id: 1, type: "runner-status", sessionId: "s", status })).toThrow(
        /status must be one of online, waiting/,
      );
    }
  });

  it("takes a spawn's id on attach and spawns ended in runner, checking their form", () => {
    expect(
      parseRequest({ id: 1, type: "attach", sessionId: "s", spawn: "w0123456789abcdef" }),
    ).toEqual({ id: 1, type: "attach", sessionId: "s", spawn: "w0123456789abcdef" });
    expect(() =>
      parseRequest({ id: 1, type: "attach", sessionId: "s", spawn: "no; rm -rf" }),
    ).toThrow(/spawn ids/);
    expect(
      parseRequest({
        id: 1,
        type: "runner",
        sessionId: "s",
        name: "n",
        endedSpawns: ["w0123456789abcdef"],
      }),
    ).toMatchObject({ endedSpawns: ["w0123456789abcdef"] });
    expect(() =>
      parseRequest({ id: 1, type: "runner", sessionId: "s", name: "n", endedSpawns: "w01234567" }),
    ).toThrow(/spawn ids/);
  });

  it("accepts a re-attach flag on attach and checks its type", () => {
    expect(parseRequest({ id: 1, type: "attach", sessionId: "s", ifUnattached: true })).toEqual({
      id: 1,
      type: "attach",
      sessionId: "s",
      ifUnattached: true,
    });
    expect(parseRequest({ id: 1, type: "attach", sessionId: "s", ifUnattached: false })).toEqual({
      id: 1,
      type: "attach",
      sessionId: "s",
    });
    expect(() =>
      parseRequest({ id: 1, type: "attach", sessionId: "s", ifUnattached: "yes" }),
    ).toThrow(/ifUnattached must be a boolean/);
  });

  it("accepts the front-desk belief on attach and checks its type", () => {
    expect(parseRequest({ id: 1, type: "attach", sessionId: "s", wasFront: true })).toEqual({
      id: 1,
      type: "attach",
      sessionId: "s",
      wasFront: true,
    });
    expect(parseRequest({ id: 1, type: "attach", sessionId: "s", wasFront: false })).toEqual({
      id: 1,
      type: "attach",
      sessionId: "s",
    });
    expect(() => parseRequest({ id: 1, type: "attach", sessionId: "s", wasFront: "yes" })).toThrow(
      /wasFront must be a boolean/,
    );
  });

  it("accepts the roles a session believes it leads on attach and checks them", () => {
    expect(parseRequest({ id: 1, type: "attach", sessionId: "s", leads: ["dev"] })).toEqual({
      id: 1,
      type: "attach",
      sessionId: "s",
      leads: ["dev"],
    });
    expect(parseRequest({ id: 1, type: "attach", sessionId: "s", leads: [] })).toEqual({
      id: 1,
      type: "attach",
      sessionId: "s",
    });
    expect(() => parseRequest({ id: 1, type: "attach", sessionId: "s", leads: ["Dev!"] })).toThrow(
      /role names/,
    );
  });

  it("takes the session's model on attach and in session-model, one short line (attribution)", () => {
    expect(parseRequest({ id: 1, type: "attach", sessionId: "s", model: " opus " })).toEqual({
      id: 1,
      type: "attach",
      sessionId: "s",
      model: "opus",
    });
    expect(parseRequest({ id: 2, type: "session-model", sessionId: "s", model: "sonnet" })).toEqual(
      { id: 2, type: "session-model", sessionId: "s", model: "sonnet" },
    );
    for (const model of ["", "a\nb", "m".repeat(129), 3]) {
      expect(() => parseRequest({ id: 3, type: "session-model", sessionId: "s", model })).toThrow(
        /model must be/,
      );
    }
    expect(() => parseRequest({ id: 4, type: "attach", sessionId: "s", model: "" })).toThrow(
      /model must be/,
    );
  });

  it("takes when an explicit name was given in the identity claim", () => {
    const attach = (nameGivenAt: unknown) =>
      parseRequest({ id: 1, type: "attach", sessionId: "s", identity: { name: "a", nameGivenAt } });
    expect(attach(1_800_000_000_000)).toMatchObject({
      identity: { name: "a", nameGivenAt: 1_800_000_000_000 },
    });
    for (const bad of [0, -1, 1.5, "1800000000000"]) {
      expect(() => attach(bad)).toThrow(/identity.nameGivenAt must be/);
    }
  });

  it("takes the session's facts in the identity claim and in session-facts", () => {
    expect(
      parseRequest({
        id: 1,
        type: "attach",
        sessionId: "s",
        identity: { name: "a", facts: { os: "linux", mode: "headless", newer: "kept out" } },
      }),
    ).toMatchObject({ identity: { name: "a", facts: { os: "linux", mode: "headless" } } });
    expect(() =>
      parseRequest({
        id: 2,
        type: "attach",
        sessionId: "s",
        identity: { name: "a", facts: { os: "x".repeat(65) } },
      }),
    ).toThrow(/identity.facts.os must be 1-64 characters/);
    const facts = { load: { avg5: 0.25, cpus: 4, at: 1 } };
    expect(parseRequest({ id: 3, type: "session-facts", sessionId: "s", facts })).toEqual({
      id: 3,
      type: "session-facts",
      sessionId: "s",
      facts,
    });
    expect(() =>
      parseRequest({ id: 4, type: "session-facts", sessionId: "s", facts: { load: {} } }),
    ).toThrow(/facts.load.avg5/);
  });

  it("takes roles on attach and in a roles request, as role names (roles)", () => {
    expect(
      parseRequest({
        id: 1,
        type: "attach",
        sessionId: "s",
        roles: ["front-desk", "designer", "designer"],
        rolesSource: "launch",
      }),
    ).toEqual({
      id: 1,
      type: "attach",
      sessionId: "s",
      roles: ["front-desk", "designer"],
      rolesSource: "launch",
    });
    // A plugin's own copy (a person's command) is the default source; empty: cleared.
    expect(
      parseRequest({ id: 1, type: "attach", sessionId: "s", roles: [], rolesSource: "command" }),
    ).toEqual({ id: 1, type: "attach", sessionId: "s", roles: [] });
    // The old flag is gone: an unknown key is ignored, nothing more.
    expect(parseRequest({ id: 1, type: "attach", sessionId: "s", frontDesk: true })).toEqual({
      id: 1,
      type: "attach",
      sessionId: "s",
    });
    expect(() =>
      parseRequest({ id: 1, type: "attach", sessionId: "s", roles: ["Front Desk"] }),
    ).toThrow(/role names/);
    expect(() =>
      parseRequest({ id: 1, type: "attach", sessionId: "s", roles: [], rolesSource: "x" }),
    ).toThrow(/rolesSource must be command or launch/);
    expect(parseRequest({ id: 2, type: "roles", sessionId: "s", roles: ["designer"] })).toEqual({
      id: 2,
      type: "roles",
      sessionId: "s",
      roles: ["designer"],
    });
    expect(() => parseRequest({ id: 2, type: "roles", sessionId: "s" })).toThrow(/roles must be/);
    expect(parseRequest({ id: 3, type: "lead", sessionId: "s", role: "front-desk" })).toEqual({
      id: 3,
      type: "lead",
      sessionId: "s",
      role: "front-desk",
    });
    expect(() => parseRequest({ id: 3, type: "lead", sessionId: "s" })).toThrow(/role names/);
  });

  it("accepts a resume flag on attach and checks its type", () => {
    expect(parseRequest({ id: 1, type: "attach", sessionId: "s", resume: true })).toEqual({
      id: 1,
      type: "attach",
      sessionId: "s",
      resume: true,
    });
    expect(parseRequest({ id: 1, type: "attach", sessionId: "s", resume: false })).toEqual({
      id: 1,
      type: "attach",
      sessionId: "s",
    });
    expect(() => parseRequest({ id: 1, type: "attach", sessionId: "s", resume: 1 })).toThrow(
      /resume must be a boolean/,
    );
  });

  it("drops fields a request type does not use", () => {
    expect(parseRequest({ id: 1, type: "attach", sessionId: "s", text: "x" })).toEqual({
      id: 1,
      type: "attach",
      sessionId: "s",
    });
  });

  it.each([
    ["a non-object", "attach", /must be an object/],
    ["an array", [], /must be an object/],
    ["a missing id", { type: "attach", sessionId: "s" }, /id must be an integer/],
    ["a fractional id", { id: 1.5, type: "attach", sessionId: "s" }, /id must be an integer/],
    ["an unknown type", { id: 1, type: "self-destruct", sessionId: "s" }, /unknown request type/],
    ["a missing session id", { id: 1, type: "attach" }, /sessionId must be/],
    ["an empty session id", { id: 1, type: "attach", sessionId: "" }, /sessionId must be/],
    ["a register without label", { id: 1, type: "register", sessionId: "s" }, /label must be/],
    ["a send without text", { id: 1, type: "send", sessionId: "s" }, /text must be/],
    [
      "an unknown delegation mode",
      { id: 1, type: "delegation", sessionId: "s", mode: "yes" },
      /mode must be one of/,
    ],
    [
      "a malformed fan-out id",
      { id: 1, type: "send", sessionId: "s", text: "x", fanOut: "fo-../x" },
      /fanOut must be a fan-out id/,
    ],
    [
      "a non-integer chatId",
      { id: 1, type: "send", sessionId: "s", text: "x", chatId: "-100" },
      /chatId must be an integer/,
    ],
    [
      "a non-integer threadId",
      { id: 1, type: "send", sessionId: "s", text: "x", threadId: 1.5 },
      /threadId must be an integer/,
    ],
    [
      "an oversized text",
      { id: 1, type: "send", sessionId: "s", text: "x".repeat(LIMITS.text + 1) },
      /text exceeds/,
    ],
  ])("rejects %s", (_name, value, message) => {
    expect(() => parseRequest(value)).toThrow(ProtocolError);
    expect(() => parseRequest(value)).toThrow(message);
  });
});

describe("secretary media replies", () => {
  const base = { id: 1, type: "secretary", sessionId: "s", action: "reply-media", chatId: 77 };

  it("takes files or copies, a caption and its format", () => {
    expect(
      parseRequest({
        ...base,
        files: [
          { path: "/tmp/a.jpg" },
          { upload: "0123456789abcdef0123456789abcdef", kind: "video" },
        ],
        caption: "look",
        format: "markdown",
      }),
    ).toMatchObject({
      files: [
        { path: "/tmp/a.jpg" },
        { upload: "0123456789abcdef0123456789abcdef", kind: "video" },
      ],
      caption: "look",
      format: "markdown",
    });
    expect(parseRequest({ ...base, copy: [5, 6] })).toMatchObject({ copy: [5, 6] });
  });

  it.each([
    ["neither files nor copy", {}, /files or copy/],
    ["both", { files: [{ path: "/a" }], copy: [1] }, /files or copy/],
    ["a bad copy id", { copy: [0] }, /copy must list/],
    ["too many copies", { copy: Array.from({ length: 11 }, (_, i) => i + 1) }, /copy must list/],
    ["a long caption", { copy: [1], caption: "x".repeat(1025) }, /caption must be/],
    ["an unknown format", { copy: [1], format: "rtf" }, /format must be/],
  ])("refuses %s", (_name, extra, message) => {
    expect(() => parseRequest({ ...base, ...extra })).toThrow(message);
  });

  it("needs a chat", () => {
    const { chatId: _chat, ...noChat } = base;
    expect(() => parseRequest({ ...noChat, copy: [1] })).toThrow(/reply-media needs chatId/);
  });
});

describe("downloads of secretary files", () => {
  it("takes the secretary flag on a download", () => {
    expect(
      parseRequest({
        id: 1,
        type: "download",
        sessionId: "s",
        chatId: 77,
        messageId: 6,
        dir: "/tmp/x",
        secretary: true,
      }),
    ).toMatchObject({ messageId: 6, dir: "/tmp/x", secretary: true });
  });

  it("reads an envoy's file type and name, and refuses a malformed type", () => {
    const media = {
      id: 1,
      type: "account-media",
      sessionId: "envoy:personal",
      account: "personal",
      request: "abcdef0123456789",
      ok: true,
    };
    expect(
      parseRequest({ ...media, mime: "Application/PDF", fileName: "invoice.pdf" }),
    ).toMatchObject({ mime: "application/pdf", fileName: "invoice.pdf" });
    expect(() => parseRequest({ ...media, mime: "../etc" })).toThrow(/MIME type/);
  });
});

describe("settings requests", () => {
  it("take a JSON object of bounded size", () => {
    const settings = { delegation: { mode: "triage" } };
    expect(parseRequest({ id: 1, type: "settings", sessionId: "s", settings })).toEqual({
      id: 1,
      type: "settings",
      sessionId: "s",
      settings,
    });
    for (const bad of [undefined, null, [], "x"]) {
      expect(() =>
        parseRequest({ id: 1, type: "settings", sessionId: "s", settings: bad }),
      ).toThrow(ProtocolError);
    }
    const huge = { text: "x".repeat(70_000) };
    expect(() => parseRequest({ id: 1, type: "settings", sessionId: "s", settings: huge })).toThrow(
      /at most/,
    );
  });
});

describe("replies (docs/messages.md#replies)", () => {
  const send = (extra: Record<string, unknown>) =>
    parseRequest({ id: 1, type: "send", sessionId: "s", text: "hi", ...extra });

  it("takes a message id, latest or none, and a quote with a send", () => {
    expect(send({ reply: 42, quote: "the plan" })).toMatchObject({ reply: 42, quote: "the plan" });
    expect(send({ reply: "latest" })).toMatchObject({ reply: "latest" });
    expect(send({ reply: "none" })).toMatchObject({ reply: "none" });
    expect(send({})).not.toHaveProperty("reply");
    expect(
      parseRequest({
        id: 1,
        type: "send-media",
        sessionId: "s",
        files: [{ path: "/f" }],
        reply: 7,
      }),
    ).toMatchObject({ reply: 7 });
    expect(
      parseRequest({
        id: 1,
        type: "poll-create",
        sessionId: "s",
        poll: { question: "q?", options: ["a", "b"] },
        reply: "latest",
      }),
    ).toMatchObject({ reply: "latest" });
    expect(
      parseRequest({
        id: 1,
        type: "widget",
        sessionId: "s",
        action: { kind: "create", layoutPath: "/w.html" },
        reply: 9,
      }),
    ).toMatchObject({ reply: 9 });
  });

  it("refuses bad values, and a reply that conflicts with an ephemeral or fan-out answer", () => {
    for (const reply of [0, -5, 1.5, "first", true]) {
      expect(() => send({ reply })).toThrow(/reply must be a positive message id, latest or none/);
    }
    expect(() => send({ reply: 42, toUserId: 7 })).toThrow(/does not go with toUserId/);
    expect(() => send({ reply: "latest", fanOut: "fo-0123456789ab" })).toThrow(
      /does not go with fanOut/,
    );
    // none is no conflict: those replies are their own.
    expect(send({ reply: "none", toUserId: 7 })).toMatchObject({ reply: "none" });
    expect(() => send({ quote: "x" })).toThrow(/quote needs reply/);
    expect(() => send({ reply: "none", quote: "x" })).toThrow(/quote must be/);
    expect(() => send({ reply: 4, quote: "x".repeat(1025) })).toThrow(/quote must be/);
    expect(() =>
      parseRequest({
        id: 1,
        type: "send-media",
        sessionId: "s",
        files: [{ path: "/f" }],
        reply: 7,
        quote: "x",
      }),
    ).toThrow(/quote goes only with a text send/);
    expect(() =>
      parseRequest({
        id: 1,
        type: "widget",
        sessionId: "s",
        action: { kind: "remove", widgetId: 3 },
        reply: 9,
      }),
    ).toThrow(/only with a widget's create/);
  });
});

describe("ephemeral sends", () => {
  it("takes a user to send to, and the ephemeral message a reply answers", () => {
    expect(
      parseRequest({
        id: 1,
        type: "send",
        sessionId: "s",
        text: "hi",
        chatId: -100,
        toUserId: 7,
        replyToEphemeral: 42,
      }),
    ).toEqual({
      id: 1,
      type: "send",
      sessionId: "s",
      text: "hi",
      chatId: -100,
      toUserId: 7,
      replyToEphemeral: 42,
    });
    expect(
      parseRequest({
        id: 2,
        type: "send-media",
        sessionId: "s",
        files: [{ path: "/f.png" }],
        toUserId: 7,
      }),
    ).toMatchObject({ toUserId: 7 });
  });

  it("refuses a reply target without the user, and a non-user id", () => {
    expect(() =>
      parseRequest({ id: 1, type: "send", sessionId: "s", text: "hi", replyToEphemeral: 42 }),
    ).toThrow(/replyToEphemeral needs toUserId/);
    expect(() =>
      parseRequest({ id: 1, type: "send", sessionId: "s", text: "hi", toUserId: -100 }),
    ).toThrow(/toUserId must be a user id/);
  });
});

describe("buttons on sends", () => {
  const send = (extra: Record<string, unknown>) =>
    parseRequest({ id: 1, type: "send", sessionId: "s", text: "hi", ...extra });

  it("takes rows of callback, link and copy buttons, and once", () => {
    expect(
      send({
        buttons: [
          [
            { text: "Yes", label: "y", toast: "Done" },
            { text: "Docs", url: "https://x.dev/a" },
          ],
          [
            { text: "Copy", copy: "pnpm check" },
            { text: "Open", url: "tg://resolve?domain=x" },
          ],
        ],
        once: true,
      }),
    ).toMatchObject({
      buttons: [
        [
          { text: "Yes", label: "y", toast: "Done" },
          { text: "Docs", url: "https://x.dev/a" },
        ],
        [
          { text: "Copy", copy: "pnpm check" },
          { text: "Open", url: "tg://resolve?domain=x" },
        ],
      ],
      once: true,
    });
    expect(
      parseRequest({
        id: 2,
        type: "send-media",
        sessionId: "s",
        files: [{ path: "/a.png" }],
        buttons: [[{ text: "OK" }]],
      }),
    ).toMatchObject({ buttons: [[{ text: "OK" }]] });
  });

  it("takes an icon and a style on buttons, and refuses others", () => {
    const rows = [[{ text: "Hit", label: "hit", icon: "5368324170671202286", style: "danger" }]];
    expect(send({ buttons: rows })).toMatchObject({ buttons: rows });
    expect(
      parseRequest({
        id: 2,
        type: "send-media",
        sessionId: "s",
        files: [{ path: "/a.png" }],
        buttons: rows,
      }),
    ).toMatchObject({ buttons: rows });
    expect(() => send({ buttons: [[{ text: "Hit", style: "green" }]] })).toThrow(
      /style must be danger, success, primary/,
    );
    expect(() => send({ buttons: [[{ text: "Hit", icon: "abc" }]] })).toThrow(/icon/);
    expect(
      parseRequest({ id: 3, type: "edit", sessionId: "s", messageId: 9, buttons: rows }),
    ).toMatchObject({ buttons: rows });
  });

  it("takes app buttons", () => {
    expect(send({ buttons: [[{ text: "Board", app: "board" }]] })).toMatchObject({
      buttons: [[{ text: "Board", app: "board" }]],
    });
  });

  it("reads whose presses count, for the message and per button", () => {
    expect(
      send({ buttons: [[{ text: "Go" }, { text: "Vote", who: "access" }]], who: "owner" }),
    ).toMatchObject({
      buttons: [[{ text: "Go" }, { text: "Vote", who: "access" }]],
      who: "owner",
    });
    expect(
      parseRequest({
        id: 5,
        type: "edit",
        sessionId: "s",
        messageId: 9,
        buttons: [[{ text: "Go" }]],
        who: "owner",
      }),
    ).toMatchObject({ buttons: [[{ text: "Go" }]], who: "owner" });
  });

  it.each([
    [{ buttons: [] }, /list of rows/],
    [{ buttons: [[]] }, /non-empty list/],
    [{ buttons: [[{ label: "x" }]] }, /text must be a non-empty text/],
    [{ buttons: [[{ text: "x".repeat(65) }]] }, /up to 64/],
    [{ buttons: [[{ text: "a", url: "http://x.dev" }]] }, /https:\/\/ or tg:\/\//],
    [{ buttons: [[{ text: "a", url: "https://x.dev", copy: "b" }]] }, /one of a link/],
    [{ buttons: [[{ text: "a", url: "https://x.dev", app: "demo" }]] }, /one of a link/],
    [{ buttons: [[{ text: "a", app: "Demo!" }]] }, /app must be an app's id/],
    [{ buttons: [[{ text: "a", app: "demo", toast: "b" }]] }, /not app buttons/],
    [{ buttons: [[{ text: "a", url: "https://x.dev", label: "b" }]] }, /for callback buttons/],
    [{ buttons: [[{ text: "a", callback_data: "b" }]] }, /unknown field/],
    [{ buttons: [Array.from({ length: 9 }, () => ({ text: "a" }))] }, /more than 8/],
    [
      {
        buttons: Array.from({ length: 13 }, () => Array.from({ length: 8 }, () => ({ text: "a" }))),
      },
      /at most 100/,
    ],
    [{ once: true }, /once needs buttons/],
    [{ buttons: [[{ text: "a" }]], once: "yes" }, /once must be true or false/],
    [{ who: "owner" }, /who needs buttons/],
    [{ buttons: [[{ text: "a" }]], who: "admins" }, /who must be owner or access/],
    [{ buttons: [[{ text: "a", who: "me" }]] }, /who must be owner or access/],
    [{ buttons: [[{ text: "a", url: "https://x.dev", who: "owner" }]] }, /for callback buttons/],
  ])("refuses %j", (extra, error) => {
    expect(() => send(extra)).toThrow(error);
  });

  it("reads button presses by message", () => {
    expect(parseRequest({ id: 3, type: "button-presses", sessionId: "s", messageId: 9 })).toEqual({
      id: 3,
      type: "button-presses",
      sessionId: "s",
      messageId: 9,
    });
    expect(() => parseRequest({ id: 4, type: "button-presses", sessionId: "s" })).toThrow(
      /messageId/,
    );
  });
});

describe("widget requests", () => {
  it("validates widget actions and reports their errors as protocol errors", () => {
    expect(
      parseRequest({ id: 1, type: "widget", sessionId: "s", chatId: 5, action: { kind: "list" } }),
    ).toEqual({ id: 1, type: "widget", sessionId: "s", chatId: 5, action: { kind: "list" } });
    expect(() =>
      parseRequest({
        id: 1,
        type: "widget",
        sessionId: "s",
        action: { kind: "update", widgetId: 1 },
      }),
    ).toThrow(ProtocolError);
  });
});

describe("permission requests", () => {
  const permission = (action: unknown) =>
    parseRequest({ id: 1, type: "permission", sessionId: "s", action }) as Extract<
      Request,
      { type: "permission" }
    >;

  it("takes ask, wait and close", () => {
    expect(permission({ kind: "ask", tool: " Bash ", preview: "git push", agent: "" })).toEqual({
      id: 1,
      type: "permission",
      sessionId: "s",
      action: { kind: "ask", tool: "Bash", preview: "git push" },
    });
    expect(
      permission({ kind: "ask", tool: "Write", preview: "", agent: "Explore" }).action,
    ).toEqual({ kind: "ask", tool: "Write", preview: "", agent: "Explore" });
    expect(permission({ kind: "wait", requestId: 3, waitMs: 4000 }).action).toEqual({
      kind: "wait",
      requestId: 3,
      waitMs: 4000,
    });
    expect(permission({ kind: "wait", requestId: 3 }).action).toEqual({
      kind: "wait",
      requestId: 3,
      waitMs: 0,
    });
    expect(permission({ kind: "close", requestId: 3, reason: "app" }).action).toEqual({
      kind: "close",
      requestId: 3,
      reason: "app",
    });
  });

  it("refuses what doesn't fit, as protocol errors", () => {
    for (const action of [
      undefined,
      { kind: "allow" },
      { kind: "ask", tool: "", preview: "x" },
      { kind: "ask", tool: "Bash" },
      { kind: "ask", tool: "Bash", preview: "x".repeat(4001) },
      { kind: "ask", tool: "x".repeat(201), preview: "" },
      { kind: "wait", requestId: 0 },
      { kind: "wait", requestId: 3, waitMs: 60_000 },
      { kind: "wait", requestId: 3, waitMs: -1 },
      { kind: "close", requestId: 3, reason: "telegram" },
    ]) {
      expect(() => permission(action)).toThrow(ProtocolError);
    }
  });
});

describe("admin requests", () => {
  const admin = (action: unknown, chatId?: number) =>
    parseRequest({
      id: 1,
      type: "admin",
      sessionId: "s",
      ...(chatId !== undefined && { chatId }),
      action,
    });

  it("validates and normalises actions", () => {
    expect(admin({ kind: "pin", messageId: 4, silent: true }, -100)).toEqual({
      id: 1,
      type: "admin",
      sessionId: "s",
      chatId: -100,
      action: { kind: "pin", messageId: 4, silent: true },
    });
    expect(admin({ kind: "delete-messages", messageIds: [3, 3, 4] }).type).toBe("admin");
    expect(
      (admin({ kind: "delete-messages", messageIds: [3, 3, 4] }) as { action: unknown }).action,
    ).toEqual({ kind: "delete-messages", messageIds: [3, 4] });
    expect(
      (admin({ kind: "promote", userId: 9, rights: {} }) as { action: unknown }).action,
    ).toEqual({
      kind: "promote",
      userId: 9,
      rights: {},
    });
  });

  it.each([
    [{ kind: "nuke" }, /unknown action kind/],
    [{ kind: "topic-create", name: "" }, /name must be a text of 1-128/],
    [{ kind: "topic-edit" }, /threadId/],
    [{ kind: "ban" }, /userId/],
    [{ kind: "set-photo", path: "relative.png" }, /absolute path/],
    [{ kind: "invite-revoke", link: "http://example.com" }, /t\.me/],
    [{ kind: "restrict", userId: 5, permissions: { can_send_messages: "no" } }, /true or false/],
    [{ kind: "promote", userId: 5, rights: {}, customTitle: "boss 🦄" }, /emoji/],
    [{ kind: "bot-topic-settings" }, /needs hasTopics/],
    [{ kind: "member-events", limit: 500 }, /at most 200/],
    // Only the switchboard builds grants, through the access request and the owner's confirmation.
    [{ kind: "grant-access", target: "bot", userId: 7, scopes: ["group"] }, /access request/],
  ])("refuses %j", (action, error) => {
    expect(() => admin(action)).toThrow(error);
  });
});

describe("bots requests", () => {
  const bots = (body: Record<string, unknown>) =>
    parseRequest({ id: 1, type: "bots", sessionId: "s", ...body });

  it("parses each action with its own fields", () => {
    expect(bots({ action: "list" })).toEqual({
      id: 1,
      type: "bots",
      sessionId: "s",
      action: "list",
    });
    expect(bots({ action: "create", username: "@helper_bot", name: "Helper" })).toMatchObject({
      action: "create",
      username: "helper_bot",
      name: "Helper",
    });
    expect(bots({ action: "rotate", bot: "@helper_bot" })).toMatchObject({ bot: "@helper_bot" });
    expect(bots({ action: "access", bot: "42", restricted: true, users: [5, 6] })).toMatchObject({
      restricted: true,
      users: [5, 6],
    });
    expect(
      bots({
        action: "profile",
        bot: "helper_bot",
        shortDescription: "Helps",
        commands: [{ command: "start", description: "Begin", extra: 1 }],
      }),
    ).toMatchObject({
      shortDescription: "Helps",
      commands: [{ command: "start", description: "Begin" }],
    });
  });

  it("refuses bad usernames, fields of other actions and bad values", () => {
    expect(() => bots({ action: "create", username: "helper" })).toThrow(/end in "bot"/);
    expect(() => bots({ action: "create", username: "1helper_bot" })).toThrow(
      /start with a letter/,
    );
    expect(() => bots({ action: "create", username: `a${"b".repeat(29)}bot` })).toThrow(/5-32/);
    expect(() => bots({ action: "list", bot: "@x_bot" })).toThrow(/list takes no bot/);
    expect(() => bots({ action: "rotate" })).toThrow(/numeric id or @username/);
    expect(() => bots({ action: "access", bot: "1", users: [5] })).toThrow(/restricted true/);
    expect(() =>
      bots({ action: "access", bot: "1", restricted: true, users: Array(11).fill(5) }),
    ).toThrow(/up to 10/);
    expect(() => bots({ action: "profile", bot: "1" })).toThrow(/profile needs/);
    expect(() =>
      bots({ action: "profile", bot: "1", commands: [{ command: "Start!", description: "x" }] }),
    ).toThrow(/commands must be/);
    expect(() => bots({ action: "nuke" })).toThrow(/action must be one of/);
  });
});

describe("access requests", () => {
  const access = (body: Record<string, unknown>) =>
    parseRequest({ id: 1, type: "access", sessionId: "s", ...body });

  it("parses list, allow and revoke", () => {
    expect(access({ action: "list" })).toEqual({
      id: 1,
      type: "access",
      sessionId: "s",
      action: "list",
    });
    expect(access({ action: "list", target: "bot" })).toMatchObject({ target: "bot" });
    expect(access({ action: "allow", who: "@friend", scope: "dm" })).toEqual({
      id: 1,
      type: "access",
      sessionId: "s",
      action: "allow",
      who: "@friend",
      scope: "dm",
    });
    expect(access({ action: "allow", who: "123", scope: "app" })).toMatchObject({ scope: "app" });
    expect(access({ action: "revoke", who: "123", target: "bot" })).toMatchObject({
      who: "123",
      target: "bot",
    });
  });

  it.each([
    [{ action: "grant" }, /action must be one of/],
    [{ action: "allow" }, /who must be/],
    [{ action: "allow", who: "friend" }, /who must be/],
    [{ action: "allow", who: "-5" }, /who must be/],
    [{ action: "allow", who: "@x" }, /who must be/],
    [{ action: "list", who: "@friend" }, /list takes no/],
    [{ action: "allow", who: "1", scope: "all" }, /scope must be one of/],
    [{ action: "allow", who: "1", target: "group" }, /target must be one of/],
    [{ action: "allow", who: "1", target: "bot", scope: "dm" }, /only be peers in groups/],
    [{ action: "allow", who: "1", target: "bot", scope: "app" }, /only be peers in groups/],
  ])("refuses %j", (body, error) => {
    expect(() => access(body)).toThrow(error);
  });
});

describe("inline requests", () => {
  const inline = (body: Record<string, unknown>) =>
    parseRequest({ id: 1, type: "inline", sessionId: "s", ...body });

  it("parses status, on with or without a placeholder, and off", () => {
    expect(inline({ action: "status" })).toEqual({
      id: 1,
      type: "inline",
      sessionId: "s",
      action: "status",
    });
    expect(inline({ action: "on", placeholder: "Ask…" })).toMatchObject({
      action: "on",
      placeholder: "Ask…",
    });
    expect(inline({ action: "on", placeholder: "" })).toMatchObject({ placeholder: "" });
    expect(inline({ action: "off" })).toMatchObject({ action: "off" });
  });

  it.each([
    [{}, /action must be one of/],
    [{ action: "toggle" }, /action must be one of/],
    [{ action: "off", placeholder: "x" }, /only on takes/],
    [{ action: "on", placeholder: 5 }, /placeholder must be/],
    [{ action: "on", placeholder: "x".repeat(257) }, /placeholder must be/],
  ])("refuses %j", (body, error) => {
    expect(() => inline(body)).toThrow(error);
  });
});

describe("all-watch requests", () => {
  const allWatch = (body: Record<string, unknown>) =>
    parseRequest({ id: 1, type: "all-watch", sessionId: "s", ...body });

  it("parses list, and add and remove of a group", () => {
    expect(allWatch({ action: "list" })).toEqual({
      id: 1,
      type: "all-watch",
      sessionId: "s",
      action: "list",
    });
    expect(allWatch({ action: "add", chatId: -1001 })).toMatchObject({
      action: "add",
      chatId: -1001,
    });
    expect(allWatch({ action: "remove", chatId: -5 })).toMatchObject({ chatId: -5 });
  });

  it.each([
    [{}, /action must be one of/],
    [{ action: "reset" }, /action must be one of/],
    [{ action: "list", chatId: -1 }, /list takes no chatId/],
    [{ action: "add" }, /needs chatId/],
    [{ action: "add", chatId: 42 }, /needs chatId, a group's chat id/],
    [{ action: "remove", chatId: "x" }, /chatId must be an integer/],
  ])("refuses %j", (body, error) => {
    expect(() => allWatch(body)).toThrow(error);
  });
});

describe("runner-restart requests", () => {
  const restart = (body: Record<string, unknown>) =>
    parseRequest({ id: 1, type: "runner-restart", sessionId: "s", ...body });

  it("parses when, and the session whose runner restarts", () => {
    expect(restart({ when: "idle" })).toEqual({
      id: 1,
      type: "runner-restart",
      sessionId: "s",
      when: "idle",
    });
    expect(restart({ when: "now", session: " ops " })).toMatchObject({
      when: "now",
      session: "ops",
    });
  });

  it.each([
    [{}, /when must be one of idle, now/],
    [{ when: "soon" }, /when must be one of/],
    [{ when: "now", session: "" }, /session must name a session/],
    [{ when: "now", session: 7 }, /session must name a session/],
  ])("refuses %j", (body, error) => {
    expect(() => restart(body)).toThrow(error);
  });
});

describe("runtime-settings requests", () => {
  const settings = (body: Record<string, unknown>) =>
    parseRequest({ id: 1, type: "runtime-settings", sessionId: "ctl", ...body });

  it("parses list, and save with the fingerprint shown", () => {
    expect(settings({ action: "list" })).toEqual({
      id: 1,
      type: "runtime-settings",
      sessionId: "ctl",
      action: "list",
    });
    expect(settings({ action: "save", expect: "0123abcd" })).toMatchObject({
      action: "save",
      expect: "0123abcd",
    });
  });

  it.each([
    [{}, /action must be one of/],
    [{ action: "dump" }, /action must be one of/],
    [{ action: "list", expect: "00" }, /list takes no expect/],
    [{ action: "save" }, /save needs expect/],
    [{ action: "save", expect: "not hex" }, /save needs expect/],
  ])("refuses %j", (body, error) => {
    expect(() => settings(body)).toThrow(error);
  });
});

describe("topics requests", () => {
  it("take an optional chat and refuse a malformed one", () => {
    expect(parseRequest({ id: 1, type: "topics", sessionId: "s" })).toEqual({
      id: 1,
      type: "topics",
      sessionId: "s",
    });
    expect(parseRequest({ id: 2, type: "topics", sessionId: "s", chatId: -100777 })).toMatchObject({
      chatId: -100777,
    });
    expect(() => parseRequest({ id: 3, type: "topics", sessionId: "s", chatId: "team" })).toThrow();
  });
});

describe("transcribe requests", () => {
  it("needs a message id and takes an optional chat and retry", () => {
    expect(parseRequest({ id: 1, type: "transcribe", sessionId: "s", messageId: 7 })).toEqual({
      id: 1,
      type: "transcribe",
      sessionId: "s",
      messageId: 7,
    });
    expect(
      parseRequest({
        id: 2,
        type: "transcribe",
        sessionId: "s",
        messageId: 7,
        chatId: -100,
        retry: true,
      }),
    ).toEqual({
      id: 2,
      type: "transcribe",
      sessionId: "s",
      messageId: 7,
      chatId: -100,
      retry: true,
    });
    expect(() => parseRequest({ id: 3, type: "transcribe", sessionId: "s" })).toThrow(
      "messageId is required",
    );
    expect(() =>
      parseRequest({ id: 4, type: "transcribe", sessionId: "s", messageId: 7, retry: "yes" }),
    ).toThrow("retry must be true or false");
  });
});

describe("sender access", () => {
  it("recognises the access values and labels them as the session sees them", () => {
    for (const value of ["owner", "dm", "group", "both", "none"]) {
      expect(isSenderAccess(value)).toBe(true);
    }
    expect(isSenderAccess("admin")).toBe(false);
    expect(isSenderAccess(undefined)).toBe(false);
    expect(accessLabel("owner")).toBe("owner");
    expect(accessLabel("dm")).toBe("DM access");
    expect(accessLabel("group")).toBe("group access");
    expect(accessLabel("both")).toBe("DM and group access");
    expect(accessLabel("none")).toBe("no access");
  });
});

describe("parseServerMessage", () => {
  it("accepts responses and events", () => {
    const response = { type: "response", id: 1, ok: true };
    const event = { type: "event", event: { type: "attached" } };
    expect(parseServerMessage(response)).toEqual(response);
    expect(parseServerMessage(event)).toEqual(event);
  });

  it.each([null, 7, { type: "response", id: 1 }, { type: "event" }, { type: "other" }])(
    "rejects %j",
    (value) => {
      expect(() => parseServerMessage(value)).toThrow(ProtocolError);
    },
  );
});

describe("history ranges", () => {
  const history = (range: unknown) =>
    parseRequest({ id: 1, type: "history", sessionId: "s", range });

  it("accepts an exact id list, without duplicates", () => {
    expect(history({ kind: "list", ids: [5, 3, 5] })).toMatchObject({
      range: { kind: "list", ids: [5, 3] },
    });
  });

  it("accepts after-instruction, the unread filter and history-count", () => {
    expect(history({ kind: "after-instruction" })).toMatchObject({
      range: { kind: "after-instruction" },
    });
    expect(
      parseRequest({
        id: 2,
        type: "history-count",
        sessionId: "s",
        range: { kind: "last", count: 5 },
        unread: true,
      }),
    ).toEqual({
      id: 2,
      type: "history-count",
      sessionId: "s",
      range: { kind: "last", count: 5 },
      unread: true,
    });
    expect(() =>
      parseRequest({
        id: 3,
        type: "history",
        sessionId: "s",
        range: { kind: "since-instruction" },
        unread: "yes",
      }),
    ).toThrow(ProtocolError);
  });

  it("accepts session-history with a range and a session to narrow to", () => {
    expect(
      parseRequest({
        id: 4,
        type: "session-history",
        sessionId: "s",
        range: { kind: "last", count: 5 },
        with: " qa ",
      }),
    ).toEqual({
      id: 4,
      type: "session-history",
      sessionId: "s",
      range: { kind: "last", count: 5 },
      with: "qa",
    });
    for (const bad of ["", 7, "x".repeat(201)]) {
      expect(() =>
        parseRequest({
          id: 5,
          type: "session-history",
          sessionId: "s",
          range: { kind: "last", count: 5 },
          with: bad,
        }),
      ).toThrow(ProtocolError);
    }
  });

  it("refuses empty, oversized or non-integer id lists", () => {
    expect(() => history({ kind: "list", ids: [] })).toThrow(ProtocolError);
    expect(() => history({ kind: "list", ids: [1.5] })).toThrow(ProtocolError);
    expect(() => history({ kind: "list", ids: Array.from({ length: 201 }, (_, i) => i) })).toThrow(
      ProtocolError,
    );
  });
});

describe("request-users", () => {
  it("accepts a private chat, a thread and a checked request", () => {
    expect(
      parseRequest({
        id: 1,
        type: "request-users",
        sessionId: "s",
        chatId: 5,
        threadId: 3,
        request: { text: "Who?", quantity: 3, bots: false, username: false },
      }),
    ).toEqual({
      id: 1,
      type: "request-users",
      sessionId: "s",
      chatId: 5,
      threadId: 3,
      request: { text: "Who?", quantity: 3, bots: false, username: false },
    });
    expect(parseRequest({ id: 2, type: "request-users", sessionId: "s" })).toEqual({
      id: 2,
      type: "request-users",
      sessionId: "s",
      request: {},
    });
  });

  it("refuses groups, quantities out of range and unknown fields", () => {
    const base = { id: 1, type: "request-users", sessionId: "s" };
    expect(() => parseRequest({ ...base, chatId: -100, request: {} })).toThrow(/private chats/);
    expect(() => parseRequest({ ...base, request: { quantity: 11 } })).toThrow(/quantity/);
    expect(() => parseRequest({ ...base, request: { quantity: 0 } })).toThrow(/quantity/);
    expect(() => parseRequest({ ...base, request: { photo: true } })).toThrow(/unknown field/);
    expect(() => parseRequest({ ...base, request: { bots: "yes" } })).toThrow(ProtocolError);
    expect(() => parseRequest({ ...base, request: { text: "" } })).toThrow(ProtocolError);
  });
});

describe("timer", () => {
  it("accepts set, list and cancel", () => {
    expect(
      parseRequest({
        id: 1,
        type: "timer",
        sessionId: "s",
        action: { kind: "set", spec: { in: "30m", note: "close the polls", route: "role:coder" } },
      }),
    ).toEqual({
      id: 1,
      type: "timer",
      sessionId: "s",
      action: {
        kind: "set",
        spec: { in: "30m", note: "close the polls", route: { kind: "role", role: "coder" } },
      },
    });
    expect(
      parseRequest({ id: 2, type: "timer", sessionId: "s", action: { kind: "list", all: true } }),
    ).toEqual({ id: 2, type: "timer", sessionId: "s", action: { kind: "list", all: true } });
  });

  it("refuses a timer it can't read, and fields it doesn't know", () => {
    const base = { id: 1, type: "timer", sessionId: "s" };
    expect(() => parseRequest({ ...base, action: { kind: "set", spec: {} } })).toThrow(/say when/);
    expect(() =>
      parseRequest({ ...base, action: { kind: "set", spec: { in: "5m", action: {} } } }),
    ).toThrow(/no field "action"/);
    expect(() => parseRequest({ ...base, action: { kind: "cancel" } })).toThrow(ProtocolError);
    expect(() => parseRequest(base)).toThrow(ProtocolError);
  });
});

describe("chat actions", () => {
  it("accepts one of Telegram's chat actions, with a duration, or stop", () => {
    expect(
      parseRequest({
        id: 1,
        type: "chat-action",
        sessionId: "s",
        chatId: 5,
        threadId: 3,
        action: "upload_photo",
        durationMs: 30_000,
      }),
    ).toEqual({
      id: 1,
      type: "chat-action",
      sessionId: "s",
      chatId: 5,
      threadId: 3,
      action: "upload_photo",
      durationMs: 30_000,
    });
    expect(parseRequest({ id: 2, type: "chat-action", sessionId: "s", stop: true })).toEqual({
      id: 2,
      type: "chat-action",
      sessionId: "s",
      stop: true,
    });
  });

  it("refuses unknown actions, missing ones, both, and durations out of range", () => {
    const base = { id: 1, type: "chat-action", sessionId: "s" };
    expect(() => parseRequest({ ...base, action: "dancing" })).toThrow(/action must be one of/);
    expect(() => parseRequest(base)).toThrow(/action is required/);
    expect(() => parseRequest({ ...base, action: "typing", stop: true })).toThrow(/not both/);
    expect(() => parseRequest({ ...base, action: "typing", durationMs: 500 })).toThrow(
      /durationMs must be between/,
    );
    expect(() => parseRequest({ ...base, action: "typing", durationMs: 600_000 })).toThrow(
      /durationMs must be between/,
    );
    expect(() => parseRequest({ ...base, stop: "yes" })).toThrow(/stop must be true or false/);
  });
});

describe("reactions", () => {
  it("accepts react with one of Telegram's emoji, or none to clear", () => {
    expect(
      parseRequest({ id: 1, type: "react", sessionId: "s", chatId: 5, messageId: 9, emoji: "👍" }),
    ).toEqual({ id: 1, type: "react", sessionId: "s", chatId: 5, messageId: 9, emoji: "👍" });
    expect(parseRequest({ id: 2, type: "react", sessionId: "s", messageId: 9 })).toEqual({
      id: 2,
      type: "react",
      sessionId: "s",
      messageId: 9,
    });
  });

  it("accepts a custom emoji by id, alone", () => {
    expect(
      parseRequest({
        id: 1,
        type: "react",
        sessionId: "s",
        messageId: 9,
        customEmojiId: "5355336107963720210",
      }),
    ).toEqual({
      id: 1,
      type: "react",
      sessionId: "s",
      messageId: 9,
      customEmojiId: "5355336107963720210",
    });
    expect(() =>
      parseRequest({ id: 1, type: "react", sessionId: "s", messageId: 9, customEmojiId: 5355 }),
    ).toThrow(/customEmojiId must be a custom emoji id/);
    expect(() =>
      parseRequest({ id: 1, type: "react", sessionId: "s", messageId: 9, customEmojiId: "12ab" }),
    ).toThrow(/customEmojiId must be a custom emoji id/);
    expect(() =>
      parseRequest({
        id: 1,
        type: "react",
        sessionId: "s",
        messageId: 9,
        emoji: "👍",
        customEmojiId: "1",
      }),
    ).toThrow(/not both/);
  });

  it("refuses other emoji and a missing message id", () => {
    expect(() =>
      parseRequest({ id: 1, type: "react", sessionId: "s", messageId: 9, emoji: "🦖" }),
    ).toThrow(ProtocolError);
    expect(() => parseRequest({ id: 1, type: "react", sessionId: "s", emoji: "👍" })).toThrow(
      /messageId is required/,
    );
  });

  it("accepts subscriptions to a message or a chat, and notifyReactions on sends", () => {
    expect(
      parseRequest({ id: 1, type: "reactions-subscribe", sessionId: "s", chatId: 5, messageId: 9 }),
    ).toEqual({ id: 1, type: "reactions-subscribe", sessionId: "s", chatId: 5, messageId: 9 });
    expect(parseRequest({ id: 2, type: "reactions-unsubscribe", sessionId: "s" })).toEqual({
      id: 2,
      type: "reactions-unsubscribe",
      sessionId: "s",
    });
    expect(
      parseRequest({ id: 3, type: "send", sessionId: "s", text: "ok?", notifyReactions: true }),
    ).toMatchObject({ notifyReactions: true });
    expect(() =>
      parseRequest({ id: 4, type: "send", sessionId: "s", text: "ok?", notifyReactions: "yes" }),
    ).toThrow(/notifyReactions must be true or false/);
  });
});

describe("formatting and own-message requests", () => {
  const base = { id: 1, sessionId: "s" };

  it("accepts formatting options on send and drops the plain default", () => {
    expect(
      parseRequest({
        ...base,
        type: "send",
        text: "x",
        format: "markdown",
        linkPreview: { large: true },
        pin: true,
      }),
    ).toMatchObject({ format: "markdown", linkPreview: { large: true }, pin: true });
    expect(parseRequest({ ...base, type: "send", text: "x", format: "plain" })).not.toHaveProperty(
      "format",
    );
    expect(() => parseRequest({ ...base, type: "send", text: "x", format: "rtf" })).toThrow(
      /format must be one of/,
    );
    expect(() => parseRequest({ ...base, type: "send", text: "x", pin: "yes" })).toThrow(/pin/);
  });

  it("accepts silent on send, drops the false default and checks its type", () => {
    expect(parseRequest({ ...base, type: "send", text: "x", silent: true })).toMatchObject({
      silent: true,
    });
    expect(parseRequest({ ...base, type: "send", text: "x", silent: false })).not.toHaveProperty(
      "silent",
    );
    expect(() => parseRequest({ ...base, type: "send", text: "x", silent: "yes" })).toThrow(
      /silent must be true or false/,
    );
  });

  it("accepts a one-line via label on send", () => {
    expect(
      parseRequest({ ...base, type: "send", text: "x", via: "triage for #question" }),
    ).toMatchObject({ via: "triage for #question" });
    for (const via of ["", " ", "a\nb", "x".repeat(81), 3]) {
      expect(() => parseRequest({ ...base, type: "send", text: "x", via })).toThrow(
        /via must be a one-line label/,
      );
    }
  });

  it("validates edits of the bot's own messages", () => {
    expect(
      parseRequest({ ...base, type: "edit", messageId: 5, text: "new", format: "html" }),
    ).toMatchObject({ type: "edit", messageId: 5, text: "new", format: "html" });
    expect(
      parseRequest({ ...base, type: "edit", ephemeralId: 7, removeButtons: true }),
    ).toMatchObject({ ephemeralId: 7, removeButtons: true });
    expect(() => parseRequest({ ...base, type: "edit", text: "x" })).toThrow(/messageId/);
    expect(() =>
      parseRequest({ ...base, type: "edit", messageId: 5, ephemeralId: 6, text: "x" }),
    ).toThrow(/messageId/);
    expect(() =>
      parseRequest({
        ...base,
        type: "edit",
        messageId: 5,
        buttons: [[{ text: "A" }]],
        removeButtons: true,
      }),
    ).toThrow(/not both/);
    expect(() =>
      parseRequest({ ...base, type: "edit", messageId: 5, buttons: [[{ text: "A" }]], once: true }),
    ).toThrow(/once is for sending/);
  });

  it("validates deletes of the bot's own messages", () => {
    expect(parseRequest({ ...base, type: "delete-own", messageIds: [3, 3, 4] })).toMatchObject({
      messageIds: [3, 4],
    });
    expect(() => parseRequest({ ...base, type: "delete-own" })).toThrow(
      /messageIds or ephemeralId/,
    );
    expect(() => parseRequest({ ...base, type: "delete-own", messageIds: [] })).toThrow(/1 to 100/);
  });

  it("validates forwards: ids sorted and unique, flags yes/no, chats optional", () => {
    expect(
      parseRequest({
        ...base,
        type: "forward",
        fromChatId: -100,
        messageIds: [9, 3, 9],
        chatId: -200,
        threadId: 10,
        copy: true,
        protect: true,
        silent: true,
      }),
    ).toEqual({
      ...base,
      type: "forward",
      fromChatId: -100,
      messageIds: [3, 9],
      chatId: -200,
      threadId: 10,
      copy: true,
      protect: true,
      silent: true,
    });
    expect(parseRequest({ ...base, type: "forward", messageIds: [1] })).toEqual({
      ...base,
      type: "forward",
      messageIds: [1],
    });
    expect(() => parseRequest({ ...base, type: "forward" })).toThrow(/messageIds/);
    expect(() => parseRequest({ ...base, type: "forward", messageIds: [] })).toThrow(/1-100/);
    expect(() =>
      parseRequest({
        ...base,
        type: "forward",
        messageIds: Array.from({ length: 101 }, (_, i) => i + 1),
      }),
    ).toThrow(/1-100/);
    expect(() => parseRequest({ ...base, type: "forward", messageIds: [0] })).toThrow(/positive/);
    expect(() => parseRequest({ ...base, type: "forward", messageIds: [1], copy: "yes" })).toThrow(
      /copy must be true or false/,
    );
  });

  it("validates drafts: a positive 32-bit id and text (empty or not blank) of at most 4096 characters", () => {
    expect(
      parseRequest({
        ...base,
        type: "draft",
        chatId: 7,
        threadId: 3,
        draftId: 42,
        text: "working",
      }),
    ).toEqual({ ...base, type: "draft", chatId: 7, threadId: 3, draftId: 42, text: "working" });
    expect(parseRequest({ ...base, type: "draft", draftId: 1, text: "x" })).toEqual({
      ...base,
      type: "draft",
      draftId: 1,
      text: "x",
    });
    expect(() => parseRequest({ ...base, type: "draft", text: "x" })).toThrow(/draftId/);
    expect(() => parseRequest({ ...base, type: "draft", draftId: 0, text: "x" })).toThrow(
      /draftId/,
    );
    expect(() => parseRequest({ ...base, type: "draft", draftId: 2 ** 31, text: "x" })).toThrow(
      /draftId/,
    );
    expect(() => parseRequest({ ...base, type: "draft", draftId: 1, text: "  " })).toThrow(
      /empty or with something in it/,
    );
    expect(
      parseRequest({ ...base, type: "draft", draftId: 1, text: "", markdown: true, canStop: true }),
    ).toMatchObject({ text: "", markdown: true, canStop: true });
    expect(() =>
      parseRequest({ ...base, type: "draft", draftId: 1, text: "x", canStop: "yes" }),
    ).toThrow(/canStop must be true or false/);
    expect(() =>
      parseRequest({ ...base, type: "draft", draftId: 1, text: "x".repeat(4097) }),
    ).toThrow(/at most 4096/);
  });

  it("accepts a private reply on callback buttons only", () => {
    expect(
      parseRequest({
        ...base,
        type: "send",
        text: "x",
        buttons: [[{ text: "A", reply: "thanks" }]],
      }),
    ).toMatchObject({ buttons: [[{ text: "A", reply: "thanks" }]] });
    expect(() =>
      parseRequest({
        ...base,
        type: "send",
        text: "x",
        buttons: [[{ text: "A", url: "https://x.org", reply: "no" }]],
      }),
    ).toThrow(/reply and who are for callback buttons/);
  });
});

describe("logs requests", () => {
  it("accepts a bounded query", () => {
    expect(
      parseRequest({
        id: 1,
        type: "logs",
        sessionId: "s",
        query: {
          since: 1000,
          level: "warn",
          events: ["polling."],
          ids: { chatId: -100 },
          fields: ["event"],
          mode: "summary",
        },
      }),
    ).toEqual({
      id: 1,
      type: "logs",
      sessionId: "s",
      query: {
        since: 1000,
        level: "warn",
        events: ["polling."],
        ids: { chatId: -100 },
        fields: ["event"],
        mode: "summary",
      },
    });
    expect(parseRequest({ id: 2, type: "logs", sessionId: "s" })).toEqual({
      id: 2,
      type: "logs",
      sessionId: "s",
      query: {},
    });
  });

  it.each([
    [{ level: "verbose" }, /level/],
    [{ mode: "everything" }, /mode/],
    [{ events: "polling" }, /events/],
    [{ limit: 0 }, /limit/],
    [{ order: "random" }, /order/],
  ])("refuses %j", (query, message) => {
    expect(() => parseRequest({ id: 1, type: "logs", sessionId: "s", query })).toThrow(message);
  });
});

describe("keep and pins requests", () => {
  const keep = (extra: Record<string, unknown>) =>
    parseRequest({
      id: 1,
      type: "keep",
      sessionId: "s",
      range: { kind: "list", ids: [4] },
      ...extra,
    });
  const pins = (extra: Record<string, unknown>) =>
    parseRequest({ id: 1, type: "pins", sessionId: "s", ...extra });

  it("accepts a duration, forever or default", () => {
    expect(keep({ until: { ms: 1000 }, chatId: -5 })).toEqual({
      id: 1,
      type: "keep",
      sessionId: "s",
      chatId: -5,
      range: { kind: "list", ids: [4] },
      until: { ms: 1000 },
    });
    expect(keep({ until: "forever" })).toMatchObject({ until: "forever" });
    expect(keep({ until: "default", ephemeralId: 3 })).toMatchObject({ ephemeralId: 3 });
    for (const until of [undefined, "always", { ms: 0 }, { ms: -1 }, { ms: 1e15 }]) {
      expect(() => keep({ until })).toThrow(ProtocolError);
    }
  });

  it("accepts the history filters", () => {
    expect(
      parseRequest({
        id: 1,
        type: "history",
        sessionId: "s",
        range: { kind: "last", count: 5 },
        kept: true,
        pinned: true,
      }),
    ).toMatchObject({ kept: true, pinned: true });
    expect(() =>
      parseRequest({
        id: 1,
        type: "history",
        sessionId: "s",
        range: { kind: "last", count: 5 },
        kept: 1,
      }),
    ).toThrow(ProtocolError);
    const count = (tag: unknown) =>
      parseRequest({
        id: 1,
        type: "history-count",
        sessionId: "s",
        range: { kind: "last", count: 5 },
        tag,
      });
    expect(count("#Bug")).toMatchObject({ tag: "bug" });
    expect(count("bug_2")).toMatchObject({ tag: "bug_2" });
    for (const tag of ["", "#", "bad-tag", 5]) {
      expect(() => count(tag)).toThrow(/tag must be a hashtag/);
    }
  });

  it("checks the tags request and the session's changes", () => {
    const tags = (overrides?: unknown) =>
      parseRequest({ id: 1, type: "tags", sessionId: "s", overrides });
    expect(tags()).toEqual({ id: 1, type: "tags", sessionId: "s" });
    expect(
      tags([
        { tag: "#Bug", watch: { route: "delegate", model: "haiku", retention: "3d" } },
        { tag: "log" },
      ]),
    ).toMatchObject({
      overrides: [
        {
          tag: "bug",
          watch: {
            tag: "bug",
            route: "delegate",
            model: "haiku",
            from: "all",
            retention: 3 * 24 * 60 * 60 * 1000,
          },
        },
        { tag: "log" },
      ],
    });
    expect(tags([])).toMatchObject({ overrides: [] });
    expect(() => tags("bug")).toThrow(/overrides must be a list/);
    expect(() => tags([{ tag: "bad tag" }])).toThrow(/needs a tag/);
    expect(() => tags([{ tag: "a" }, { tag: "A" }])).toThrow(/changed twice/);
    expect(() => tags([{ tag: "a", watch: { route: "inbox" } }])).toThrow(/route must be one of/);
    expect(() => tags([{ tag: "a", watch: { instructions: "x" } }])).toThrow(/needs route/);
  });

  it("checks the topic-watches request and the session's watches", () => {
    const watches = (list?: unknown) =>
      parseRequest({ id: 1, type: "topic-watches", sessionId: "s", watches: list });
    expect(watches()).toEqual({ id: 1, type: "topic-watches", sessionId: "s" });
    expect(watches([{ chat: -100, topic: 3, route: "delegate", events: ["message"] }])).toEqual({
      id: 1,
      type: "topic-watches",
      sessionId: "s",
      watches: [{ chatId: -100, threadId: 3, route: "delegate", from: "all", events: ["message"] }],
    });
    expect(watches([])).toMatchObject({ watches: [] });
    expect(() => watches("x")).toThrow(/at most 20/);
    expect(() => watches([{ chat: 100, topic: 3 }])).toThrow(/group's chat id/);
    expect(() => watches([{ chat: -100, topic: 0 }])).toThrow(/thread id/);
    expect(() =>
      watches([
        { chat: -100, topic: 3 },
        { chat: -100, topic: 3 },
      ]),
    ).toThrow(/twice/);
    expect(() => watches([{ chat: -100, topic: 3, route: "deterministic" }])).toThrow(
      /no fixed answer/,
    );
    // Files and strangers' routes are the config's alone.
    expect(() => watches([{ chat: -100, topic: 3, "instructions-file": "/etc/passwd" }])).toThrow(
      /instructions-file/,
    );
    expect(() => watches([{ chat: -100, topic: 3, stranger: { route: "triage" } }])).toThrow(
      /stranger/,
    );
  });

  it("checks the pins actions and what they need", () => {
    expect(pins({})).toEqual({ id: 1, type: "pins", sessionId: "s", action: "list" });
    expect(pins({ action: "release", chatId: -5, messageIds: [3] })).toMatchObject({
      action: "release",
      chatId: -5,
      messageIds: [3],
    });
    expect(pins({ action: "delete", before: 1000 })).toMatchObject({ before: 1000 });
    expect(() => pins({ action: "unpin" })).toThrow(ProtocolError);
    expect(() => pins({ action: "refresh" })).toThrow(ProtocolError);
    expect(() => pins({ action: "delete" })).toThrow(ProtocolError);
    expect(() => pins({ action: "release", messageIds: [3] })).toThrow(ProtocolError);
    expect(() => pins({ action: "release", chatId: 1, messageIds: [] })).toThrow(ProtocolError);
    expect(() => pins({ limit: 0 })).toThrow(ProtocolError);
  });
});

describe("guard decisions", () => {
  it("reads the triage model's decision on a join request", () => {
    expect(
      parseRequest({
        id: 1,
        type: "guard-decide",
        sessionId: "s",
        requestId: 4,
        decision: "decline",
        reason: " spam bio ",
      }),
    ).toEqual({
      id: 1,
      type: "guard-decide",
      sessionId: "s",
      requestId: 4,
      decision: "decline",
      reason: "spam bio",
    });
    expect(() =>
      parseRequest({
        id: 2,
        type: "guard-decide",
        sessionId: "s",
        requestId: 4,
        decision: "maybe",
      }),
    ).toThrow(/approve, decline, queue/);
    expect(() =>
      parseRequest({ id: 3, type: "guard-decide", sessionId: "s", decision: "queue" }),
    ).toThrow(/requestId/);
  });
});

describe("welcome posts", () => {
  it("takes a welcome from a helper or the session (route agent)", () => {
    for (const by of ["triage", "delegate", "agent"]) {
      expect(
        parseRequest({ id: 1, type: "welcome-post", sessionId: "s", welcomeId: 2, text: "Hi", by }),
      ).toMatchObject({ type: "welcome-post", welcomeId: 2, by });
    }
    expect(() =>
      parseRequest({
        id: 1,
        type: "welcome-post",
        sessionId: "s",
        welcomeId: 2,
        text: "Hi",
        by: "deterministic",
      }),
    ).toThrow(/by must be triage, delegate or agent/);
  });
});

describe("meters", () => {
  const meter = {
    route: "agent",
    models: [{ model: "claude-opus-5-5", input: 10, output: 20, cacheRead: 3000, cacheWrite: 40 }],
  };

  it("carries a meter on any request, and needs one on a meter request", () => {
    expect(parseRequest({ id: 1, type: "send", sessionId: "s", text: "hi", meter })).toEqual({
      id: 1,
      type: "send",
      sessionId: "s",
      text: "hi",
      meter,
    });
    expect(parseRequest({ id: 2, type: "meter", sessionId: "s", meter })).toEqual({
      id: 2,
      type: "meter",
      sessionId: "s",
      meter,
    });
    expect(() => parseRequest({ id: 3, type: "meter", sessionId: "s" })).toThrow(ProtocolError);
  });

  it("keeps the side work a meter names", () => {
    expect(
      parseMeter({ route: "triage", models: [{ model: "haiku" }], work: "role-pick" }),
    ).toEqual({
      route: "triage",
      models: [{ model: "haiku", input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }],
      work: "role-pick",
    });
  });

  it("fills missing counts with zero", () => {
    expect(parseMeter({ route: "triage", models: [{ model: "haiku", output: 5 }] })).toEqual({
      route: "triage",
      models: [{ model: "haiku", input: 0, output: 5, cacheRead: 0, cacheWrite: 0 }],
    });
  });

  it.each([
    ["not an object", "meter"],
    ["an unknown route", { route: "main", models: meter.models }],
    ["no models", { route: "agent", models: [] }],
    [
      "too many models",
      { route: "agent", models: Array.from({ length: 17 }, (_, i) => ({ model: `m${i}` })) },
    ],
    ["a bad model id", { route: "agent", models: [{ model: "rm -rf /; x" }] }],
    ["a negative count", { route: "agent", models: [{ model: "m", input: -1 }] }],
    ["a fractional count", { route: "agent", models: [{ model: "m", output: 1.5 }] }],
    ["an absurd count", { route: "agent", models: [{ model: "m", output: 1e13 }] }],
    ["a string count", { route: "agent", models: [{ model: "m", output: "5" }] }],
    ["an unknown side work", { route: "triage", models: [{ model: "m" }], work: "chat" }],
  ])("refuses %s", (_what, value) => {
    expect(() => parseMeter(value)).toThrow(ProtocolError);
    expect(() =>
      parseRequest({ id: 1, type: "send", sessionId: "s", text: "x", meter: value }),
    ).toThrow(ProtocolError);
  });

  it("reads usage requests with defaults and checks range and grouping", () => {
    expect(parseRequest({ id: 1, type: "usage", sessionId: "s" })).toEqual({
      id: 1,
      type: "usage",
      sessionId: "s",
      range: "today",
      by: "model",
    });
    expect(parseRequest({ id: 1, type: "usage", sessionId: "s", range: "7d", by: "day" })).toEqual({
      id: 1,
      type: "usage",
      sessionId: "s",
      range: "7d",
      by: "day",
    });
    expect(() => parseRequest({ id: 1, type: "usage", sessionId: "s", range: "1y" })).toThrow(
      ProtocolError,
    );
    expect(() => parseRequest({ id: 1, type: "usage", sessionId: "s", by: "chat" })).toThrow(
      ProtocolError,
    );
  });
});

describe("parseRequest: queue", () => {
  it("takes hold or release and the messages' ids", () => {
    const base = { id: 1, type: "queue", sessionId: "s", action: "hold" };
    const messages = [
      { chatId: -100, messageId: 7, threadId: 3, fromId: 42 },
      { chatId: 5, messageId: 8 },
    ];
    expect(parseRequest({ ...base, messages })).toEqual({ ...base, messages });
    expect(parseRequest({ ...base, action: "release", messages })).toEqual({
      ...base,
      action: "release",
      messages,
    });
    expect(() => parseRequest({ ...base, action: "drop", messages })).toThrow(/hold or release/);
    expect(() => parseRequest({ ...base, messages: [] })).toThrow(/messages must be/);
    expect(() => parseRequest({ ...base, messages: [{ chatId: 5, messageId: 0 }] })).toThrow(
      /messageId/,
    );
    expect(() => parseRequest({ ...base, messages: [{ chatId: "5", messageId: 1 }] })).toThrow(
      /chatId/,
    );
  });
});

describe("parseRequest: handoff-message", () => {
  it("takes the message's chat and id, and a role's name", () => {
    const base = { id: 1, type: "handoff-message", sessionId: "s", chatId: -100, messageId: 7 };
    expect(parseRequest({ ...base, role: "artist" })).toEqual({ ...base, role: "artist" });
    expect(parseRequest({ ...base, role: "artist", holder: " gamma " })).toEqual({
      ...base,
      role: "artist",
      holder: "gamma",
    });
    expect(() => parseRequest({ ...base, role: "artist", holder: "" })).toThrow(/holder must be/);
    expect(() => parseRequest({ ...base, role: "Artist!" })).toThrow(/role must be/);
    expect(() => parseRequest(base)).toThrow(/role must be/);
    expect(() => parseRequest({ ...base, messageId: undefined, role: "artist" })).toThrow(
      /chatId and messageId are required/,
    );
  });
});

describe("parseRequest: handoff-refusal", () => {
  it("takes triage's text, or failed without text", () => {
    const base = { id: 1, type: "handoff-refusal", sessionId: "s", chatId: -100, messageId: 7 };
    expect(parseRequest({ ...base, text: " No. " })).toEqual({ ...base, text: "No." });
    expect(parseRequest({ ...base, failed: true })).toEqual({ ...base, failed: true });
    expect(() => parseRequest({ ...base, failed: true, text: "No." })).toThrow(/failed must be/);
    expect(() => parseRequest({ ...base, failed: false })).toThrow(/failed must be/);
    expect(() => parseRequest(base)).toThrow(/text must be/);
  });
});

describe("parseRequest: history peek", () => {
  it("takes peek as a flag, and refuses anything else", () => {
    const base = { id: 1, type: "history", sessionId: "s", range: { kind: "last", count: 5 } };
    expect(parseRequest({ ...base, peek: true })).toMatchObject({ peek: true });
    expect(parseRequest(base)).not.toHaveProperty("peek");
    expect(() => parseRequest({ ...base, peek: "yes" })).toThrow(/peek must be true or false/);
  });
});

describe("parseRequest: inline-discover-answer", () => {
  it("takes a keyword, an error, or neither (none fits), never both", () => {
    const base = { id: 1, type: "inline-discover-answer", sessionId: "s", request: "d123" };
    expect(parseRequest({ ...base, keyword: "cat" })).toEqual({ ...base, keyword: "cat" });
    expect(parseRequest({ ...base, error: "no answer" })).toEqual({ ...base, error: "no answer" });
    expect(parseRequest(base)).toEqual(base);
    expect(() => parseRequest({ ...base, keyword: "cat", error: "b" })).toThrow(/give keyword/);
    expect(() => parseRequest({ ...base, keyword: "Not A Keyword" })).toThrow(/keyword/);
    expect(() => parseRequest({ ...base, request: "../x" })).toThrow(/request/);
  });
});

describe("parseRequest: role-pick-answer", () => {
  it("takes a holder or an error, never both or neither", () => {
    const base = { id: 1, type: "role-pick-answer", sessionId: "s", request: "p123" };
    expect(parseRequest({ ...base, holder: "alpha" })).toEqual({ ...base, holder: "alpha" });
    expect(parseRequest({ ...base, error: "no answer" })).toEqual({ ...base, error: "no answer" });
    expect(() => parseRequest(base)).toThrow(/give holder/);
    expect(() => parseRequest({ ...base, holder: "a", error: "b" })).toThrow(/give holder/);
    expect(() => parseRequest({ ...base, request: "../x", holder: "a" })).toThrow(/request/);
    expect(() => parseRequest({ ...base, holder: "" })).toThrow(/holder/);
  });
});
