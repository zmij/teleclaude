/**
 * Formatted text for Telegram, built as a plain text plus `entities` (Bot
 * API MessageEntity) rather than as MarkdownV2 or HTML source: the switchboard
 * parses what a session wrote, so a stray character can never make Telegram
 * refuse the message, and long texts can be split without breaking markup.
 *
 * Two inputs are accepted:
 * - `markdown`: a small, common subset: **bold**, *italic* or _italic_,
 *   ~~strikethrough~~, ||spoiler||, `code`, ```fenced code``` (with an
 *   optional language), [links](https://…), custom emoji
 *   (`![🪨](tg://emoji?id=<digits>)`, as in MarkdownV2), and `> ` quoted lines. List
 *   items (`- `, `* `, `+ ` at a line's start, indented or not) become `• `,
 *   as Telegram has no lists. A backslash makes the next character literal;
 *   markers without a partner stay as they are.
 * - `html`: Telegram's own tag set (b, strong, i, em, u, ins, s, strike, del,
 *   tg-spoiler, span class="tg-spoiler", a href, code, pre, blockquote,
 *   tg-emoji emoji-id), with the usual character references. Other tags are
 *   left out, their text kept.
 *
 * Offsets and lengths are in UTF-16 code units, as JavaScript strings and
 * Telegram both count.
 */

export type TextFormat = "plain" | "markdown" | "html";

export const TEXT_FORMATS: readonly TextFormat[] = ["plain", "markdown", "html"];

/** A Telegram message entity (the subset of types this module produces). */
export interface TgEntity {
  type: string;
  offset: number;
  length: number;
  url?: string;
  language?: string;
  /** text_mention: the person it names (by id, so no username is needed). */
  user?: { id: number };
  /** custom_emoji: the emoji's id. */
  custom_emoji_id?: string;
}

/** A custom emoji's id: its digits, as Telegram gives them (a 64-bit number, as text). */
export const CUSTOM_EMOJI_ID = /^[0-9]{1,20}$/;

/** A custom emoji's link in markdown (`![🪨](tg://emoji?id=…)`), as MarkdownV2 writes it. */
const EMOJI_URL = /^tg:\/\/emoji\?id=(.*)$/i;

export interface Formatted {
  text: string;
  entities: TgEntity[];
  /** Markup that was left out (unsupported tags), its text kept; for the sender's information. */
  dropped?: string[];
}

/** A formatting mistake in the source, with what is wrong. */
export class FormatError extends Error {
  override name = "FormatError";
}

/** Link previews: off, on, or with options (a different URL, above the text, large). */
export type LinkPreview = boolean | { url?: string; above?: boolean; large?: boolean };

/** Turns text in a format into plain text and entities. Throws {@link FormatError}. */
export function formatText(source: string, format: TextFormat | undefined): Formatted {
  switch (format ?? "plain") {
    case "markdown":
      return parseMarkdown(source);
    case "html":
      return parseHtml(source);
    default:
      return { text: source, entities: [] };
  }
}

// ---------------------------------------------------------------- markdown

const SAFE_URL = /^(https?:\/\/|tg:\/\/|mailto:)[^\s]+$/i;

/** Inline markers, longest first so `**` wins over `*`. */
const MARKERS: readonly { open: string; type: string }[] = [
  { open: "**", type: "bold" },
  { open: "~~", type: "strikethrough" },
  { open: "||", type: "spoiler" },
  { open: "__", type: "italic" },
  { open: "*", type: "italic" },
  { open: "_", type: "italic" },
];

class Builder {
  text = "";
  readonly entities: TgEntity[] = [];

  add(type: string, start: number, extra: Partial<TgEntity> = {}): void {
    const length = this.text.length - start;
    if (length > 0) {
      this.entities.push({ type, offset: start, length, ...extra });
    }
  }

  result(): Formatted {
    const entities = [...this.entities].sort((a, b) => a.offset - b.offset || b.length - a.length);
    return { text: this.text, entities };
  }
}

export function parseMarkdown(source: string): Formatted {
  const out = new Builder();
  const lines = source.split("\n");
  let i = 0;
  let pending: string[] = [];
  const flushText = (): void => {
    if (pending.length > 0) {
      inline(pending.join("\n"), out);
      pending = [];
    }
  };
  const newlineBefore = (): void => {
    if (out.text !== "" || pending.length > 0) {
      out.text += "\n";
    }
  };
  while (i < lines.length) {
    const line = lines[i] as string;
    const fence = /^```([\w+#.-]*)\s*$/.exec(line);
    if (fence !== null) {
      const close = lines.findIndex((l, j) => j > i && /^```\s*$/.test(l));
      if (close !== -1) {
        flushText();
        newlineBefore();
        const start = out.text.length;
        out.text += lines.slice(i + 1, close).join("\n");
        out.add("pre", start, fence[1] ? { language: fence[1] } : {});
        i = close + 1;
        continue;
      }
    }
    if (/^> ?/.test(line)) {
      const quoted: string[] = [];
      while (i < lines.length && /^> ?/.test(lines[i] as string)) {
        quoted.push(bullet((lines[i] as string).replace(/^> ?/, "")));
        i++;
      }
      flushText();
      newlineBefore();
      const start = out.text.length;
      inline(quoted.join("\n"), out);
      out.add("blockquote", start);
      continue;
    }
    if (pending.length === 0 && out.text !== "") {
      out.text += "\n";
    }
    pending.push(bullet(line));
    i++;
  }
  flushText();
  return out.result();
}

/**
 * A text made literal in {@link parseMarkdown}: its markers, brackets and quote
 * marks backslash-escaped, and a list marker at a line's start too. For text
 * from outside (a name, a runner's words) put into markdown.
 */
export function escapeMarkdown(text: string): string {
  return text.replace(/[\\`*_~|[\]>]/g, "\\$&").replace(/^(\s*)([-+] )/gm, "$1\\$2");
}

/** A markdown list item's marker as a bullet: `- x`, `* x` and `+ x` become `• x`, indent kept. */
function bullet(line: string): string {
  return line.replace(/^(\s*)[-*+] (?=\S)/, "$1• ");
}

/** Parses inline markdown in `source`, appending to `out`. */
function inline(source: string, out: Builder): void {
  let i = 0;
  while (i < source.length) {
    const char = source[i] as string;
    if (char === "\\" && i + 1 < source.length) {
      out.text += source[i + 1];
      i += 2;
      continue;
    }
    if (char === "`") {
      const close = source.indexOf("`", i + 1);
      if (close > i + 1) {
        const start = out.text.length;
        out.text += source.slice(i + 1, close);
        out.add("code", start);
        i = close + 1;
        continue;
      }
    }
    if (char === "!" && source[i + 1] === "[") {
      const link = linkAt(source, i + 1);
      const id = link === undefined ? undefined : EMOJI_URL.exec(link.url)?.[1];
      if (link !== undefined && id !== undefined && CUSTOM_EMOJI_ID.test(id)) {
        // The emoji shown where the custom one can't be: as written, no markup inside.
        const start = out.text.length;
        out.text += link.label;
        out.add("custom_emoji", start, { custom_emoji_id: id });
        i = link.end;
        continue;
      }
    }
    if (char === "[") {
      const link = linkAt(source, i);
      // A custom emoji's link that isn't one (no "!", a bad id) stays as written.
      if (link !== undefined && !EMOJI_URL.test(link.url)) {
        const start = out.text.length;
        inline(link.label, out);
        out.add("text_link", start, { url: link.url });
        i = link.end;
        continue;
      }
    }
    const marker = MARKERS.find((m) => source.startsWith(m.open, i));
    if (marker !== undefined) {
      const close = closingMarker(source, i + marker.open.length, marker.open);
      if (close !== -1) {
        const start = out.text.length;
        inline(source.slice(i + marker.open.length, close), out);
        out.add(marker.type, start);
        i = close + marker.open.length;
        continue;
      }
    }
    out.text += char;
    i++;
  }
}

/** The closing marker for one opened at `from`: not escaped, with something between. */
function closingMarker(source: string, from: number, marker: string): number {
  // Words like snake_case keep their underscores: an opening _ needs a non-word before it.
  if (marker === "_" && from >= 2 && /\w/.test(source[from - 2] as string)) {
    return -1;
  }
  // As in CommonMark, an opening marker is not followed by a space.
  if (/\s/.test(source[from] ?? " ")) {
    return -1;
  }
  let at = from;
  while (true) {
    let found = source.indexOf(marker, at);
    if (found === -1) {
      return -1;
    }
    // In a longer run (`***`), a double marker closes at the run's end.
    if (marker.length === 2) {
      while (source[found + marker.length] === marker[0]) {
        found++;
      }
    }
    // A closing marker is not preceded by a space.
    if (/\s/.test(source[found - 1] ?? " ")) {
      at = found + 1;
      continue;
    }
    const escaped = source[found - 1] === "\\";
    // A single-character marker must not be the first of a double one (**, __).
    const partOfDouble =
      marker.length === 1 &&
      (source[found + 1] === marker || (found > from && source[found - 1] === marker));
    if (found > from && !escaped && !partOfDouble) {
      if (marker === "_" && /\w/.test(source[found + 1] ?? "")) {
        at = found + 1;
        continue;
      }
      return found;
    }
    at = found + 1;
  }
}

/** A `[label](url)` link starting at `start`, when well formed with a safe URL. */
function linkAt(
  source: string,
  start: number,
): { label: string; url: string; end: number } | undefined {
  const middle = source.indexOf("](", start + 1);
  if (middle === -1 || source.slice(start + 1, middle).includes("\n")) {
    return undefined;
  }
  const close = source.indexOf(")", middle + 2);
  if (close === -1) {
    return undefined;
  }
  const url = source.slice(middle + 2, close).trim();
  const label = source.slice(start + 1, middle);
  if (label === "" || !SAFE_URL.test(url)) {
    return undefined;
  }
  return { label, url, end: close + 1 };
}

// -------------------------------------------------------------------- html

const SIMPLE_TAGS: Record<string, string> = {
  b: "bold",
  strong: "bold",
  i: "italic",
  em: "italic",
  u: "underline",
  ins: "underline",
  s: "strikethrough",
  strike: "strikethrough",
  del: "strikethrough",
  "tg-spoiler": "spoiler",
  code: "code",
  pre: "pre",
  blockquote: "blockquote",
};

const NAMED_REFS: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

interface OpenTag {
  name: string;
  /** The entity type; empty for a tag left out (its text is kept). */
  type: string;
  start: number;
  extra: Partial<TgEntity>;
  /** Why a left-out tag was left out. */
  note?: string;
}

export function parseHtml(source: string): Formatted {
  const out = new Builder();
  const stack: OpenTag[] = [];
  const dropped = new Set<string>();
  let i = 0;
  while (i < source.length) {
    const char = source[i] as string;
    if (char === "&") {
      const end = source.indexOf(";", i);
      const ref = end === -1 ? undefined : decodeRef(source.slice(i + 1, end));
      if (ref === undefined) {
        throw new FormatError(`a stray "&" at character ${i + 1}: write &amp;`);
      }
      out.text += ref;
      i = (end as number) + 1;
      continue;
    }
    if (char !== "<") {
      out.text += char;
      i++;
      continue;
    }
    const end = source.indexOf(">", i);
    if (end === -1) {
      throw new FormatError(`a stray "<" at character ${i + 1}: write &lt;`);
    }
    const tag = source.slice(i + 1, end).trim();
    i = end + 1;
    if (tag.startsWith("/")) {
      const name = tag.slice(1).trim().toLowerCase();
      const open = stack.pop();
      if (open === undefined || open.name !== name) {
        throw new FormatError(`</${name}> does not close the open tag`);
      }
      if (open.type === "") {
        continue;
      }
      // <pre><code class="language-x"> is one pre entity with a language.
      if (!(open.name === "code" && stack.at(-1)?.name === "pre" && open.extra.language)) {
        out.add(open.type, open.start, open.extra);
      } else {
        (stack.at(-1) as OpenTag).extra.language = open.extra.language;
      }
      continue;
    }
    const match = /^([a-z][a-z0-9-]*)\s*(.*?)\s*(\/?)$/is.exec(tag);
    if (match === null) {
      throw new FormatError(`<${tag}> is not a tag`);
    }
    const name = (match[1] as string).toLowerCase();
    if (name === "br") {
      out.text += "\n";
      continue;
    }
    const attributes = parseAttributes(match[2] as string);
    const opened = openTag(name, attributes, out.text.length);
    if (opened.type === "") {
      dropped.add(opened.note ?? `<${name}>`);
      if (match[3] === "/" || VOID_TAGS.has(name)) {
        continue;
      }
    }
    stack.push(opened);
  }
  const unclosed = stack.filter((open) => open.type !== "");
  if (unclosed.length > 0) {
    throw new FormatError(`<${(unclosed.at(-1) as OpenTag).name}> is never closed`);
  }
  const result = out.result();
  return dropped.size === 0 ? result : { ...result, dropped: [...dropped] };
}

/** Tags without a closing tag. */
const VOID_TAGS = new Set(["hr", "img", "input", "meta", "link", "wbr"]);

function openTag(name: string, attributes: Record<string, string>, start: number): OpenTag {
  if (name === "a") {
    const url = attributes.href ?? "";
    if (!SAFE_URL.test(url)) {
      return {
        name,
        type: "",
        start,
        extra: {},
        note: "<a> without an https://, http://, tg:// or mailto: link",
      };
    }
    return { name, type: "text_link", start, extra: { url } };
  }
  if (name === "span") {
    if (attributes.class !== "tg-spoiler") {
      return { name, type: "", start, extra: {}, note: '<span> other than class="tg-spoiler"' };
    }
    return { name, type: "spoiler", start, extra: {} };
  }
  if (name === "tg-emoji") {
    const id = attributes["emoji-id"] ?? "";
    if (!CUSTOM_EMOJI_ID.test(id)) {
      return {
        name,
        type: "",
        start,
        extra: {},
        note: "<tg-emoji> without an emoji-id of digits",
      };
    }
    return { name, type: "custom_emoji", start, extra: { custom_emoji_id: id } };
  }
  if (name === "blockquote" && "expandable" in attributes) {
    return { name, type: "expandable_blockquote", start, extra: {} };
  }
  if (name === "code" && attributes.class?.startsWith("language-")) {
    return { name, type: "code", start, extra: { language: attributes.class.slice(9) } };
  }
  const type = SIMPLE_TAGS[name];
  if (type === undefined) {
    return { name, type: "", start, extra: {}, note: `<${name}>` };
  }
  return { name, type, start, extra: {} };
}

/**
 * HTML that cannot be parsed, as readable text: tags removed, character
 * references decoded where they are valid. Never shows markup to the reader.
 */
export function stripHtml(source: string): string {
  return source
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/?[a-z][^<>]*>/gi, "")
    .replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (whole, ref: string) => decodeRef(ref) ?? whole);
}

function parseAttributes(source: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  const pattern = /([a-z-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+)))?/gi;
  for (const match of source.matchAll(pattern)) {
    const value = match[2] ?? match[3] ?? match[4] ?? "";
    attributes[(match[1] as string).toLowerCase()] = decodeAll(value);
  }
  return attributes;
}

function decodeRef(ref: string): string | undefined {
  if (ref.startsWith("#x") || ref.startsWith("#X")) {
    const code = Number.parseInt(ref.slice(2), 16);
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff
      ? String.fromCodePoint(code)
      : undefined;
  }
  if (ref.startsWith("#")) {
    const code = Number.parseInt(ref.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff
      ? String.fromCodePoint(code)
      : undefined;
  }
  return NAMED_REFS[ref];
}

function decodeAll(value: string): string {
  return value.replace(/&([#a-zA-Z0-9]+);/g, (whole, ref: string) => decodeRef(ref) ?? whole);
}

// --------------------------------------------------------------- splitting

/**
 * The ranges a text is split into so each part fits Telegram's limit:
 * breaks at line ends, then at spaces, never inside a surrogate pair; the
 * line end or space a part breaks at is dropped.
 */
export function splitRanges(text: string, max: number): [number, number][] {
  const ranges: [number, number][] = [];
  let start = 0;
  while (text.length - start > max) {
    const window = text.slice(start, start + max + 1);
    let cut = window.lastIndexOf("\n", max);
    if (cut < max / 2) {
      cut = window.lastIndexOf(" ", max);
    }
    if (cut < max / 2) {
      cut = max;
      const code = text.charCodeAt(start + cut - 1);
      if (code >= 0xd800 && code <= 0xdbff) {
        cut--;
      }
    }
    ranges.push([start, start + cut]);
    start += cut;
    if (text[start] === "\n" || text[start] === " ") {
      start++;
    }
  }
  if (start < text.length || ranges.length === 0) {
    ranges.push([start, text.length]);
  }
  return ranges;
}

/**
 * Splits formatted text into parts of at most `max` characters. An entity
 * that crosses a break is cut in two, so both parts keep the formatting.
 */
export function splitFormatted(formatted: Formatted, max: number): Formatted[] {
  return splitRanges(formatted.text, max).map(([start, end]) => ({
    text: formatted.text.slice(start, end),
    entities: formatted.entities.flatMap((entity) => {
      const from = Math.max(entity.offset, start);
      const to = Math.min(entity.offset + entity.length, end);
      return to > from ? [{ ...entity, offset: from - start, length: to - from }] : [];
    }),
  }));
}

// ------------------------------------------------------------ link preview

/** Validates a link preview option from a request; throws an Error naming what is wrong. */
export function parseLinkPreview(value: unknown): LinkPreview | undefined {
  if (value === undefined || typeof value === "boolean") {
    return value;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("linkPreview must be true, false or {url?, above?, large?}");
  }
  const record = value as Record<string, unknown>;
  const unknown = Object.keys(record).filter((key) => !["url", "above", "large"].includes(key));
  if (unknown.length > 0) {
    throw new Error(`linkPreview: unknown field(s) ${unknown.join(", ")}`);
  }
  if (
    record.url !== undefined &&
    (typeof record.url !== "string" || record.url.length > 2048 || !SAFE_URL.test(record.url))
  ) {
    throw new Error("linkPreview.url must be an https:// or http:// address");
  }
  for (const key of ["above", "large"] as const) {
    if (record[key] !== undefined && typeof record[key] !== "boolean") {
      throw new Error(`linkPreview.${key} must be true or false`);
    }
  }
  return {
    ...(typeof record.url === "string" && { url: record.url }),
    ...(record.above === true && { above: true }),
    ...(record.large === true && { large: true }),
  };
}

/** Telegram's LinkPreviewOptions for a link preview choice. */
export function linkPreviewOptions(
  preview: LinkPreview | undefined,
): Record<string, unknown> | undefined {
  if (preview === undefined || preview === true) {
    return undefined;
  }
  if (preview === false) {
    return { is_disabled: true };
  }
  return {
    ...(preview.url !== undefined && { url: preview.url }),
    ...(preview.above === true && { show_above_text: true }),
    ...(preview.large === true && { prefer_large_media: true }),
  };
}

/** Whether a Telegram error is about entities it could not use. */
export function isEntityError(error: unknown): boolean {
  return /can't parse entities|entit(y|ies)|ENTITY|TEXTURL/i.test((error as Error)?.message ?? "");
}
