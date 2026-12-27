import { describe, expect, it } from "vitest";
import {
  escapeMarkdown,
  formatText,
  isEntityError,
  linkPreviewOptions,
  parseHtml,
  parseLinkPreview,
  parseMarkdown,
  splitFormatted,
  splitRanges,
  stripHtml,
} from "./format.js";

describe("escapeMarkdown", () => {
  it("makes any text literal in markdown", () => {
    for (const text of [
      "**bold** _it_ *it* ~~s~~ ||sp|| `code` [a](https://x.example)",
      "> quoted\n- item\n+ item\n```js\nx\n```",
      "a\\b snake_case _ and -",
    ]) {
      const parsed = parseMarkdown(escapeMarkdown(text));
      expect(parsed.text).toBe(text);
      expect(parsed.entities).toEqual([]);
    }
  });
});

describe("parseMarkdown", () => {
  it("turns the common subset into entities", () => {
    expect(parseMarkdown("**bold** and *it* and ~~gone~~ and ||secret||")).toEqual({
      text: "bold and it and gone and secret",
      entities: [
        { type: "bold", offset: 0, length: 4 },
        { type: "italic", offset: 9, length: 2 },
        { type: "strikethrough", offset: 16, length: 4 },
        { type: "spoiler", offset: 25, length: 6 },
      ],
    });
  });

  it("turns list items into bullets, but not inside code", () => {
    const result = parseMarkdown(
      "- **This** first\n* second *it*\n  + nested\n-not a list\n```\n- code\n```\n> - quoted",
    );
    expect(result.text).toBe(
      "• This first\n• second it\n  • nested\n-not a list\n- code\n• quoted",
    );
    expect(result.entities).toEqual([
      { type: "bold", offset: 2, length: 4 },
      { type: "italic", offset: 22, length: 2 },
      { type: "pre", offset: 48, length: 6 },
      { type: "blockquote", offset: 55, length: 8 },
    ]);
  });

  it("handles code, fenced code with a language, links and quotes", () => {
    const result = parseMarkdown(
      "Run `pnpm check`:\n```ts\nconst a = 1 * 2;\n```\nSee [the repo](https://github.com/zmij/teleclaude)\n> quoted **line**\n> second",
    );
    expect(result.text).toBe(
      "Run pnpm check:\nconst a = 1 * 2;\nSee the repo\nquoted line\nsecond",
    );
    expect(result.entities).toEqual([
      { type: "code", offset: 4, length: 10 },
      { type: "pre", offset: 16, length: 16, language: "ts" },
      { type: "text_link", offset: 37, length: 8, url: "https://github.com/zmij/teleclaude" },
      { type: "blockquote", offset: 46, length: 18 },
      { type: "bold", offset: 53, length: 4 },
    ]);
  });

  it("leaves unmatched markers, snake_case and escaped characters alone", () => {
    expect(parseMarkdown("a * b, snake_case_name, \\*not italic\\*, 2*3")).toEqual({
      text: "a * b, snake_case_name, *not italic*, 2*3",
      entities: [],
    });
  });

  it("refuses unsafe link targets by leaving the text as it is", () => {
    expect(parseMarkdown("[x](javascript:alert(1))").entities).toEqual([]);
  });

  it("counts offsets in UTF-16 units, as Telegram does", () => {
    expect(parseMarkdown("😀 **hi**").entities).toEqual([{ type: "bold", offset: 3, length: 2 }]);
  });

  it("nests markers", () => {
    expect(parseMarkdown("**bold *and italic***").entities).toEqual([
      { type: "bold", offset: 0, length: 15 },
      { type: "italic", offset: 5, length: 10 },
    ]);
  });
});

describe("parseHtml", () => {
  it("maps Telegram's tags to entities and decodes references", () => {
    expect(
      parseHtml(
        '<b>bold</b> <i>it</i> <a href="https://x.org/?a=1&amp;b=2">link</a> &lt;tag&gt; <tg-spoiler>s</tg-spoiler>',
      ),
    ).toEqual({
      text: "bold it link <tag> s",
      entities: [
        { type: "bold", offset: 0, length: 4 },
        { type: "italic", offset: 5, length: 2 },
        { type: "text_link", offset: 8, length: 4, url: "https://x.org/?a=1&b=2" },
        { type: "spoiler", offset: 19, length: 1 },
      ],
    });
  });

  it("turns <pre><code class> into one pre entity with a language", () => {
    expect(parseHtml('<pre><code class="language-ts">let a;</code></pre>')).toEqual({
      text: "let a;",
      entities: [{ type: "pre", offset: 0, length: 6, language: "ts" }],
    });
  });

  it("leaves out unsupported tags but keeps their text and the other formatting", () => {
    expect(
      parseHtml("<b>HTML test 2:</b> an unsupported tag, <marquee>scrolling text</marquee>, here."),
    ).toEqual({
      text: "HTML test 2: an unsupported tag, scrolling text, here.",
      entities: [{ type: "bold", offset: 0, length: 12 }],
      dropped: ["<marquee>"],
    });
    expect(parseHtml("<script>x</script>")).toEqual({
      text: "x",
      entities: [],
      dropped: ["<script>"],
    });
    expect(parseHtml('<a href="javascript:x">y</a>').text).toBe("y");
    expect(parseHtml('<span class="big">s</span>').dropped).toEqual([
      '<span> other than class="tg-spoiler"',
    ]);
    expect(parseHtml("line<br>next<br/>last").text).toBe("line\nnext\nlast");
    expect(parseHtml("<b>x</b><hr>y")).toMatchObject({ text: "xy", dropped: ["<hr>"] });
  });

  it("refuses stray characters and unbalanced markup", () => {
    expect(() => parseHtml("a < b")).toThrow(/stray "<"/);
    expect(() => parseHtml("fish & chips")).toThrow(/stray "&"/);
    expect(() => parseHtml("<b>open")).toThrow(/never closed/);
    expect(() => parseHtml("<b><i>x</b></i>")).toThrow(/does not close/);
  });

  it("strips broken HTML to readable text", () => {
    expect(stripHtml("<b>unclosed and <i>broken</b> &amp; 2 &lt; 3, fish & chips")).toBe(
      "unclosed and broken & 2 < 3, fish & chips",
    );
    expect(stripHtml("a<br>b")).toBe("a\nb");
  });
});

describe("formatText", () => {
  it("passes plain text through", () => {
    expect(formatText("**not bold**", "plain")).toEqual({ text: "**not bold**", entities: [] });
    expect(formatText("x", undefined)).toEqual({ text: "x", entities: [] });
  });
});

describe("splitting", () => {
  it("breaks at line ends and drops the break", () => {
    expect(splitRanges("aaaa\nbbbb", 6)).toEqual([
      [0, 4],
      [5, 9],
    ]);
  });

  it("cuts an entity that crosses a break, so both parts keep it", () => {
    const parts = splitFormatted(
      { text: "aaaa bbbb", entities: [{ type: "bold", offset: 2, length: 5 }] },
      6,
    );
    expect(parts).toEqual([
      { text: "aaaa", entities: [{ type: "bold", offset: 2, length: 2 }] },
      { text: "bbbb", entities: [{ type: "bold", offset: 0, length: 2 }] },
    ]);
  });

  it("never splits a surrogate pair", () => {
    const ranges = splitRanges(`${"a".repeat(5)}😀b`, 6);
    expect(ranges[0]).toEqual([0, 5]);
  });
});

describe("link previews", () => {
  it("validates and maps the option", () => {
    expect(parseLinkPreview(false)).toBe(false);
    expect(parseLinkPreview({ url: "https://x.org", above: true })).toEqual({
      url: "https://x.org",
      above: true,
    });
    expect(() => parseLinkPreview({ size: 1 })).toThrow(/unknown/);
    expect(() => parseLinkPreview({ url: "ftp://x" })).toThrow(/url/);
    expect(linkPreviewOptions(false)).toEqual({ is_disabled: true });
    expect(linkPreviewOptions(true)).toBeUndefined();
    expect(linkPreviewOptions({ large: true, above: true })).toEqual({
      show_above_text: true,
      prefer_large_media: true,
    });
  });

  it("recognises Telegram's entity errors", () => {
    expect(isEntityError(new Error("Bad Request: can't parse entities"))).toBe(true);
    expect(isEntityError(new Error("Bad Request: chat not found"))).toBe(false);
  });
});

describe("custom emoji in text", () => {
  const ID = "5368324170671202286";

  it("reads Telegram's tg-emoji tag in html", () => {
    expect(formatText(`Rock <tg-emoji emoji-id="${ID}">🪨</tg-emoji>!`, "html")).toEqual({
      text: "Rock 🪨!",
      entities: [{ type: "custom_emoji", offset: 5, length: 2, custom_emoji_id: ID }],
    });
  });

  it("leaves out a tg-emoji without an id of digits, keeping its emoji", () => {
    expect(formatText('<tg-emoji emoji-id="12ab">🪨</tg-emoji>', "html")).toEqual({
      text: "🪨",
      entities: [],
      dropped: ["<tg-emoji> without an emoji-id of digits"],
    });
    expect(formatText("<tg-emoji>🪨</tg-emoji>", "html").entities).toEqual([]);
  });

  it("reads MarkdownV2's custom emoji form in markdown, inside other markup too", () => {
    expect(formatText(`**win ![🏆](tg://emoji?id=${ID})**`, "markdown")).toEqual({
      text: "win 🏆",
      entities: [
        { type: "bold", offset: 0, length: 6 },
        { type: "custom_emoji", offset: 4, length: 2, custom_emoji_id: ID },
      ],
    });
  });

  it("keeps a custom emoji link with a bad id, or without its !, as written", () => {
    expect(formatText("![🏆](tg://emoji?id=12ab)", "markdown")).toEqual({
      text: "![🏆](tg://emoji?id=12ab)",
      entities: [],
    });
    expect(formatText(`[🏆](tg://emoji?id=${ID})`, "markdown")).toEqual({
      text: `[🏆](tg://emoji?id=${ID})`,
      entities: [],
    });
    // Other links after a "!" are links as before.
    expect(formatText("wow![site](https://x.dev)", "markdown").entities).toEqual([
      { type: "text_link", offset: 4, length: 4, url: "https://x.dev" },
    ]);
  });
});
