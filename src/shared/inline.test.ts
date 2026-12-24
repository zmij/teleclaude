import { describe, expect, it } from "vitest";
import { DEFAULT_INLINE_CACHE_MS, parseInlineConfig } from "./inline.js";

const W = "inline";

describe("parseInlineConfig", () => {
  it("reads a full config, with defaults for what is left out", () => {
    const config = parseInlineConfig(
      {
        placeholder: "cat · app · link …",
        feedback: 1,
        "group-users": true,
        cache: "1m",
        menu: true,
        discovery: "keywords",
        handlers: {
          stickers: { type: "stickers", pack: "ai_to_roman_with_love", limit: 20 },
          app: { type: "apps", description: "Mini Apps" },
          link: {
            type: "static",
            access: [41, 42],
            results: [
              {
                title: "teleclaude on GitHub",
                text: "**teleclaude**: https://github.com/zmij/teleclaude",
                format: "markdown",
                url: "https://github.com/zmij/teleclaude",
                button: "Repository",
              },
            ],
          },
          me: { type: "static", access: "owner", results: [{ title: "Me", text: "me" }] },
        },
        default: "link",
      },
      W,
    );
    expect(config).toMatchObject({
      placeholder: "cat · app · link …",
      feedback: 1,
      groupUsers: true,
      cacheMs: 60_000,
      menu: true,
      default: "link",
    });
    expect([...config.handlers.keys()]).toEqual(["stickers", "app", "link", "me"]);
    expect(config.handlers.get("stickers")).toEqual({
      keyword: "stickers",
      access: "access",
      type: "stickers",
      pack: "ai_to_roman_with_love",
      limit: 20,
    });
    expect(config.handlers.get("app")).toMatchObject({ type: "apps", offer: "both" });
    const link = config.handlers.get("link");
    expect(link?.access).toEqual({ users: [41, 42] });
    expect(link?.type === "static" && link.results[0]).toMatchObject({
      title: "teleclaude on GitHub",
      message: { text: "teleclaude: https://github.com/zmij/teleclaude" },
      button: "Repository",
    });
    expect(config.handlers.get("me")?.access).toBe("owner");
  });

  it("defaults to no menu, no group-only people, a 30 s cache and no default handler", () => {
    const config = parseInlineConfig({ handlers: { app: { type: "apps", offer: "open" } } }, W);
    expect(config).toMatchObject({
      groupUsers: false,
      menu: false,
      discovery: "keywords",
      cacheMs: DEFAULT_INLINE_CACHE_MS,
    });
    expect(
      parseInlineConfig({ handlers: { a: { type: "apps" } }, discovery: "triage" }, W).discovery,
    ).toBe("triage");
    expect(config.default).toBeUndefined();
    expect(config.placeholder).toBeUndefined();
    expect(config.feedback).toBeUndefined();
    expect(
      parseInlineConfig({ handlers: { a: { type: "apps" } }, default: "none" }, W).default,
    ).toBe(undefined);
  });

  it("reads command handlers and how stashed stickers get file ids", () => {
    const config = parseInlineConfig(
      { handlers: { cat: { type: "command", command: "cat" } }, "sticker-stash": -100123 },
      W,
    );
    expect(config.handlers.get("cat")).toEqual({
      keyword: "cat",
      access: "access",
      type: "command",
      command: "cat",
    });
    expect(config.stickerStash).toEqual({ chatId: -100123 });
    expect(parseInlineConfig({ handlers: { a: { type: "apps" } } }, W).stickerStash).toBe("owner");
    expect(parseInlineConfig({}, W, { allowEmpty: true }).handlers.size).toBe(0);
  });

  it("opens static, command and apps handlers to anyone, and no other kind", () => {
    const config = parseInlineConfig(
      {
        handlers: {
          link: { type: "static", access: "any", results: [{ title: "T", text: "t" }] },
          game: { type: "command", command: "game", access: "any" },
          app: { type: "apps", access: "any" },
        },
      },
      W,
    );
    expect([...config.handlers.values()].map((handler) => handler.access)).toEqual([
      "any",
      "any",
      "any",
    ]);
    expect(() =>
      parseInlineConfig(
        { handlers: { cat: { type: "stickers", pack: "cats", access: "any" } } },
        W,
      ),
    ).toThrow(/access: any is only for static, command, apps handlers .*not stickers/);
    expect(() =>
      parseInlineConfig({ handlers: { a: { type: "apps", access: "anyone" } } }, W),
    ).toThrow(/must be owner, access, any, or a list/);
  });

  it("takes a handler's keyword for the empty query", () => {
    expect(parseInlineConfig({ handlers: { a: { type: "apps" } }, menu: "a" }, W).menu).toBe("a");
    // Handlers may still come from commands: the caller checks the keyword then.
    expect(parseInlineConfig({ menu: "cat" }, W, { allowEmpty: true }).menu).toBe("cat");
  });

  it.each([
    [{}, /handlers must name at least one handler/],
    [
      { handlers: { a: { type: "apps" } }, discovery: "model" },
      /discovery must be keywords or triage/,
    ],
    [{ handlers: { a: { type: "command" } } }, /command must name a command handled by code/],
    [{ handlers: { a: { type: "command", command: "cat", pack: "p" } } }, /unknown key "pack"/],
    [{ handlers: { a: { type: "apps" } }, "sticker-stash": "chat" }, /sticker-stash must be owner/],
    [{ handlers: { a: { type: "model" } } }, /type model is not supported yet/],
    [{ handlers: { a: { type: "weather" } } }, /type must be one of static, apps, stickers/],
    [{ handlers: { Cat: { type: "apps" } } }, /keywords are 1-32 lower-case/],
    [{ handlers: { a: { type: "apps", offer: "all" } } }, /offer must be one of open, share, both/],
    [{ handlers: { a: { type: "apps", pack: "x" } } }, /unknown key "pack"/],
    [{ handlers: { a: { type: "apps" } }, default: "b" }, /default must be none or the keyword/],
    [
      { handlers: { a: { type: "apps" } }, feedback: 5 },
      /feedback must be one of 0, 1, 10, 100, 1000/,
    ],
    [{ handlers: { a: { type: "apps" } }, cache: "2h" }, /cache must be a duration/],
    [{ handlers: { a: { type: "apps" } }, menu: 1 }, /menu must be true, false or the keyword/],
    [{ handlers: { a: { type: "apps" } }, menu: "Cat" }, /menu must be true, false or the keyword/],
    [{ handlers: { a: { type: "apps" } }, menu: "b" }, /menu: b is not the keyword of a handler/],
    [{ handlers: { a: { type: "apps" } }, extra: 1 }, /unknown key "extra"/],
    [{ handlers: { a: { type: "apps", access: "everyone" } } }, /access must be owner, access/],
    [{ handlers: { a: { type: "stickers" } } }, /pack must be the name/],
    [
      { handlers: { a: { type: "stickers", pack: "p", limit: 51 } } },
      /limit must be a whole number/,
    ],
    [{ handlers: { a: { type: "static", results: [] } } }, /results must be a list/],
    [
      { handlers: { a: { type: "static", results: [{ title: "t", text: "x", button: "b" }] } } },
      /button needs url/,
    ],
    [
      { handlers: { a: { type: "static", results: [{ title: "t", text: "x", url: "ftp://x" }] } } },
      /url must be an http\(s\) or tg: link/,
    ],
    [
      {
        handlers: {
          a: { type: "static", results: [{ title: "t", text: "<b>unclosed", format: "html" }] },
        },
      },
      /results\[0\]\.text/,
    ],
  ])("refuses %j", (value, error) => {
    expect(() => parseInlineConfig(value, W)).toThrow(error);
  });
});
