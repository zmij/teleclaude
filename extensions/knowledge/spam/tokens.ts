/**
 * Tokenisation for the spam classifier (docs/design/spam-filter.md#tokenisation):
 * any language, Russian and English first. Pure and deterministic: the same
 * text gives the same tokens on every host, whatever its locale.
 */

/** A piece of a message the tokeniser is told about (Telegram's entities, offsets in UTF-16 units). */
export interface TextEntity {
  type: string;
  offset: number;
  length: number;
  /** A `text_link`'s target. */
  url?: string;
}

export interface TokenOptions {
  /**
   * Each word longer than this many letters also gives its first this-many
   * letters as a prefix token (`~оплат`); 0 turns prefixes off. The design
   * keeps them only if the learning curve shows they help.
   */
  prefixes: number;
  /** Adjacent word pairs (`a b`) as tokens too; off until measured. */
  bigrams: boolean;
  /** At most this many word tokens from one text. */
  maxTokens: number;
}

export const DEFAULT_TOKEN_OPTIONS: Readonly<TokenOptions> = {
  prefixes: 5,
  bigrams: false,
  maxTokens: 2000,
};

/** The token every custom emoji gives, whichever it is. */
export const CUSTOM_EMOJI_TOKEN = "<custom-emoji>";

/** What tokenising a text found, beside its tokens. */
export interface Tokenised {
  /** In order of appearance, repeats kept. */
  tokens: string[];
  /** The domains of the links found in the text (by its entities, or by a plain scan without them). */
  domains: string[];
  /** A word mixed Latin and Cyrillic letters. */
  mixedScript: boolean;
  /** Letters in the text, and how many of them were capitals. */
  letters: number;
  capitals: number;
  /** Words in the text (before the token cap). */
  words: number;
  /** Custom emoji entities, and the share of the text (UTF-16 units) they cover. */
  customEmoji: number;
  customEmojiShare: number;
}

// The host's locale must not change the result: the segmenter's locale is fixed.
const SEGMENTER = new Intl.Segmenter("en", { granularity: "word" });

const LETTER = /\p{L}/u;
const LATIN = /\p{Script=Latin}/u;
const CYRILLIC = /\p{Script=Cyrillic}/u;
const NUMBER_WORD = /^[\p{N}.,]*\p{N}[\p{N}.,]*$/u;
const DIGIT = /\p{N}/gu;
const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u;
const CURRENCY = /^\p{Sc}$/u;
const JOINERS = new Set(["-", "'", "’"]);
// Variation selectors and skin tones: one emoji, whichever way it is drawn.
const EMOJI_VARIANTS = /[︎️\u{1F3FB}-\u{1F3FF}]/gu;
// Links written out in text without entities: with a scheme, `www.` or Telegram's own host.
const URL_IN_TEXT = /\b(?:https?:\/\/|www\.|t\.me\/|telegram\.me\/)[^\s<>"«»]+/giu;

/** Lower case without the host's locale, `ё` folded to `е`. */
export function fold(text: string): string {
  return text.normalize("NFKC").toLowerCase().replaceAll("ё", "е");
}

/** A number's shape: `<n4>` for any 4-digit number, so prices and codes count as a kind. */
export function numberShape(word: string): string {
  const digits = word.match(DIGIT)?.length ?? 0;
  return digits > 12 ? "<n13+>" : `<n${digits}>`;
}

/**
 * A link's domain, lower case, without `www.` and the path; undefined when it
 * isn't a link to a host. A link without a scheme is read as `https://`.
 */
export function domainOf(link: string): string | undefined {
  const trimmed = link.trim().replace(/[.,;:!?)\]}]+$/u, "");
  if (trimmed === "") {
    return undefined;
  }
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:(?!\d)/iu.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return undefined;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:" && url.protocol !== "tg:") {
    return undefined;
  }
  const host = url.hostname
    .toLowerCase()
    .replace(/^www\./u, "")
    .replace(/\.$/u, "");
  return host === "" ? undefined : host;
}

/** Whether a word mixes Latin and Cyrillic letters (a homoglyph trick: "РауРаl"). */
export function mixesScripts(word: string): boolean {
  return LATIN.test(word) && CYRILLIC.test(word);
}

/** Cuts the ranges out of a text (each replaced by a space), returning what is left. */
function cut(text: string, ranges: readonly { offset: number; length: number }[]): string {
  if (ranges.length === 0) {
    return text;
  }
  const sorted = [...ranges].sort((a, b) => a.offset - b.offset);
  let out = "";
  let at = 0;
  for (const range of sorted) {
    const start = Math.max(at, Math.min(range.offset, text.length));
    const end = Math.max(start, Math.min(range.offset + range.length, text.length));
    out += `${text.slice(at, start)} `;
    at = end;
  }
  return out + text.slice(at);
}

/** The text's words, with `'` and `-` inside a word joining its parts ("из-за", "don't"). */
function words(text: string): string[] {
  const out: string[] = [];
  const segments = [...SEGMENTER.segment(text)];
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i];
    if (segment === undefined) {
      continue;
    }
    if (segment.isWordLike === true) {
      out.push(segment.segment);
      continue;
    }
    const before = segments[i - 1];
    const after = segments[i + 1];
    if (
      JOINERS.has(segment.segment) &&
      before?.isWordLike === true &&
      after?.isWordLike === true &&
      out.length > 0
    ) {
      out[out.length - 1] = `${out[out.length - 1]}${segment.segment}${after.segment}`;
      i++;
      continue;
    }
    // Not a word: an emoji or a currency sign is a token of its own, the rest is dropped.
    const symbol = segment.segment.replace(EMOJI_VARIANTS, "");
    if (EMOJI.test(symbol) || CURRENCY.test(symbol)) {
      out.push(symbol);
    }
  }
  return out;
}

/** A display name's tokens: its words (numbers as their shape) and emoji, no prefixes. */
export function nameTokens(name: string): string[] {
  return words(fold(name)).map((word) => (NUMBER_WORD.test(word) ? numberShape(word) : word));
}

/** The tokens a word gives: the word (or its number shape), and its prefix. */
function wordTokens(word: string, options: TokenOptions): string[] {
  if (NUMBER_WORD.test(word)) {
    return [numberShape(word)];
  }
  if (!LETTER.test(word) || options.prefixes <= 0) {
    return [word];
  }
  const points = Array.from(word);
  if (points.length <= options.prefixes) {
    return [word];
  }
  return [word, `~${points.slice(0, options.prefixes).join("")}`];
}

/**
 * Tokenises a message's text (or caption). With `entities`, links and custom
 * emoji are taken from them (Telegram's own detection); without, links with a
 * scheme, `www.` or `t.me/` are found in the text.
 */
export function tokenise(
  text: string,
  entities: readonly TextEntity[] | undefined,
  options: TokenOptions = DEFAULT_TOKEN_OPTIONS,
): Tokenised {
  const domains: string[] = [];
  const special: string[] = [];
  const cuts: { offset: number; length: number }[] = [];
  let customEmoji = 0;
  let customEmojiLength = 0;
  if (entities !== undefined) {
    for (const entity of entities) {
      if (entity.type === "url" || entity.type === "text_link") {
        const link =
          entity.type === "url"
            ? text.slice(entity.offset, entity.offset + entity.length)
            : entity.url;
        const domain = link === undefined ? undefined : domainOf(link);
        if (domain !== undefined) {
          domains.push(domain);
        }
        if (entity.type === "url") {
          cuts.push(entity);
        }
      } else if (entity.type === "custom_emoji") {
        customEmoji++;
        customEmojiLength += entity.length;
        cuts.push(entity);
      }
    }
  } else {
    for (const match of text.matchAll(URL_IN_TEXT)) {
      const domain = domainOf(match[0]);
      if (domain !== undefined) {
        domains.push(domain);
      }
      cuts.push({ offset: match.index, length: match[0].length });
    }
  }
  for (const domain of domains) {
    special.push(`url:${domain}`);
  }
  for (let i = 0; i < customEmoji; i++) {
    special.push(CUSTOM_EMOJI_TOKEN);
  }

  const rest = cut(text, cuts).normalize("NFKC");
  let letters = 0;
  let capitals = 0;
  for (const char of rest) {
    if (LETTER.test(char)) {
      letters++;
      if (char !== char.toLowerCase() && char === char.toUpperCase()) {
        capitals++;
      }
    }
  }

  const all = words(fold(rest));
  const capped = all.slice(0, options.maxTokens);
  const tokens: string[] = [];
  let mixedScript = false;
  let previous: string | undefined;
  for (const word of capped) {
    if (!mixedScript && mixesScripts(word)) {
      mixedScript = true;
    }
    tokens.push(...wordTokens(word, options));
    if (options.bigrams) {
      if (previous !== undefined) {
        tokens.push(`${previous} ${word}`);
      }
      previous = word;
    }
  }
  tokens.push(...special);
  return {
    tokens,
    domains,
    mixedScript,
    letters,
    capitals,
    words: all.length,
    customEmoji,
    customEmojiShare: text.length === 0 ? 0 : Math.min(1, customEmojiLength / text.length),
  };
}
