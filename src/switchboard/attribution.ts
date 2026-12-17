import type { Formatted, TgEntity } from "../shared/format.js";

/**
 * Attribution (docs/design/fan-out.md, "Attribution"): with several sessions
 * posting in one place, the switchboard marks who wrote a post with an italic
 * first line naming the session and its model. Pure: the server decides when
 * a post gets one, the sender puts it in front of the post's own text.
 */

/** The longest session name or model the line keeps, in characters. */
const MAX_PART = 64;

/** One part of the line: on one line, trimmed, at most MAX_PART characters. */
function part(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > MAX_PART ? `${flat.slice(0, MAX_PART - 1)}…` : flat;
}

/**
 * The attribution line: `<session> · <model> reply` for a post that answers a
 * message, `<session> · <model>` for one that answers nothing. With the model
 * unknown, the line names the session only.
 */
export function attributionLine(
  session: string,
  model: string | undefined,
  reply: boolean,
): string {
  const name = part(session);
  const named = model === undefined || part(model) === "" ? name : `${name} · ${part(model)}`;
  return reply ? `${named} reply` : named;
}

/**
 * Puts the attribution line in front of a formatted text, in italics: the
 * line, a line break, then the text with its entities moved past the line.
 * Works on the parsed text and entities, so whatever the post's format
 * (plain, markdown, html), the line comes out the same and needs no escaping.
 * Without a line, the text comes back as it is.
 */
export function withAttribution(formatted: Formatted, line: string | undefined): Formatted {
  if (line === undefined || line === "") {
    return formatted;
  }
  const head = `${line}\n`;
  // Telegram counts entity offsets in UTF-16 code units, as JavaScript strings do.
  const shift = head.length;
  const italic: TgEntity = { type: "italic", offset: 0, length: line.length };
  return {
    ...formatted,
    text: formatted.text === "" ? line : `${head}${formatted.text}`,
    entities: [
      italic,
      ...formatted.entities.map((entity) => ({ ...entity, offset: entity.offset + shift })),
    ],
  };
}

/** A plain text with the attribution line in front, for senders without entities. */
export function withAttributionPlain(text: string, line: string | undefined): string {
  return line === undefined || line === "" ? text : text === "" ? line : `${line}\n${text}`;
}
