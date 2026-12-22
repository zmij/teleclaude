/**
 * Writing back a YAML file teleclaude edited (a bot's config section, its settings file, the
 * runner's config, `envoy.yaml`) without reflowing it: the edit is made on a parsed
 * {@link Document}, then only what differs from the file as it was read is spliced into its text.
 * Everything else stays byte for byte: flow maps with their padding (`{ pin: true }`), folded and
 * literal scalars, comments where they were, aligned or not.
 *
 * The splices: a scalar changed in place (its trailing comment kept), a key added to a map (a line
 * of its own at the map's indentation, or before a flow map's closing brace), a key removed (its
 * lines), an item appended to a list, and anything else replaced as a whole node. The result is
 * checked to load as the edited document does; when it doesn't (an alias, a layout the splices
 * don't cover), the document is written whole, as before.
 */
import {
  Document,
  isCollection,
  isMap,
  isNode,
  isScalar,
  isSeq,
  type Node,
  type Pair,
  parseDocument,
  type Scalar,
  type YAMLMap,
  type YAMLSeq,
} from "yaml";

const OPTIONS = { lineWidth: 0, flowCollectionPadding: false } as const;

/** A document's text written whole: no line folding, `{a: 1}` flow maps. */
export function wholeText(doc: Document): string {
  return doc.toString(OPTIONS);
}

/** A change to the original text: `[start, end)` replaced. */
interface Splice {
  start: number;
  end: number;
  text: string;
}

class Unsupported extends Error {}

/**
 * The text of `edited` (a document parsed from `original`, then changed) with only its changes
 * spliced into `original`. When `original` didn't parse (or had nothing in it), the whole text.
 */
export function preservingText(original: string, edited: Document): string {
  const before = parseDocument(original, { keepSourceTokens: false });
  if (before.errors.length > 0 || before.contents === null || edited.contents === null) {
    return wholeText(edited);
  }
  try {
    const splices: Splice[] = [];
    diff(original, before.contents, edited.contents, splices);
    const text = apply(original, splices);
    const check = parseDocument(text);
    if (
      check.errors.length === 0 &&
      JSON.stringify(check.toJSON()) === JSON.stringify(edited.toJSON())
    ) {
      return text;
    }
  } catch (error) {
    if (!(error instanceof Unsupported)) {
      throw error;
    }
  }
  return wholeText(edited);
}

/**
 * Renames a key of a map at `path` in place (the key's text alone replaced), keeping the entry's
 * comments, place and value; undefined when there is no such key.
 */
export function renameKeyInText(
  original: string,
  path: readonly string[],
  from: string,
  to: string,
): string | undefined {
  const doc = parseDocument(original);
  const map = path.length === 0 ? doc.contents : doc.getIn(path, true);
  if (!isMap(map)) {
    return undefined;
  }
  const pair = map.items.find((item) => keyOf(item) === from);
  const range = isNode(pair?.key) ? pair.key.range : undefined;
  if (range === undefined || range === null) {
    return undefined;
  }
  return `${original.slice(0, range[0])}${render(doc, to, "flow")}${original.slice(range[1])}`;
}

function apply(original: string, splices: Splice[]): string {
  let text = original;
  // From the end, so earlier offsets stay right.
  for (const splice of [...splices].sort((a, b) => b.start - a.start || b.end - a.end)) {
    text = `${text.slice(0, splice.start)}${splice.text}${text.slice(splice.end)}`;
  }
  return text;
}

function keyOf(pair: Pair<unknown, unknown>): string {
  const key = pair.key;
  return String(isScalar(key) ? key.value : key);
}

function rangeOf(node: Node): [number, number, number] {
  const range = node.range;
  if (range === undefined || range === null) {
    throw new Unsupported("a node without its place in the text");
  }
  return range;
}

/** Where the line holding `at` starts. */
function lineStart(text: string, at: number): number {
  return text.lastIndexOf("\n", at - 1) + 1;
}

/** Where the line after the one holding `at - 1` starts (the text's end when it is the last). */
function nextLine(text: string, at: number): number {
  if (at > 0 && text[at - 1] === "\n") {
    return at;
  }
  const end = text.indexOf("\n", at);
  return end === -1 ? text.length : end + 1;
}

function column(text: string, at: number): number {
  return at - lineStart(text, at);
}

/** A node (or a value) written on its own, without the document's trailing newline. */
function render(_doc: Document, value: unknown, style: "flow" | "block"): string {
  const out = new Document(null);
  const node = isNode(value) ? value : out.createNode(value);
  if (style === "flow" && isCollection(node)) {
    node.flow = true;
  }
  out.contents = node;
  return out.toString(OPTIONS).replace(/\n$/, "");
}

/** Lines indented to `indent`, the first one too. */
function indented(text: string, indent: number): string {
  const pad = " ".repeat(indent);
  return text
    .split("\n")
    .map((line) => (line === "" ? line : `${pad}${line}`))
    .join("\n");
}

function sameScalar(a: Scalar, b: Scalar): boolean {
  return a.value === b.value;
}

/** A value as a node: `setIn` keeps a plain value as it is given. */
function asNode(value: unknown): Node {
  return isNode(value) ? value : new Document().createNode(value);
}

function diff(text: string, before: unknown, edited: unknown, splices: Splice[]): void {
  if (!isNode(before)) {
    throw new Unsupported("not a node");
  }
  const after = asNode(edited);
  if (isScalar(before) && isScalar(after)) {
    if (!sameScalar(before, after)) {
      const [start, end] = rangeOf(before);
      if (before.type === "BLOCK_FOLDED" || before.type === "BLOCK_LITERAL") {
        throw new Unsupported("a block scalar changed");
      }
      const value = render(new Document(), after.value, "flow");
      // `key:` with nothing after it: the value goes after a space.
      const gap = start === end && text[start - 1] === ":" ? " " : "";
      splices.push({ start, end, text: `${gap}${value}` });
    }
    return;
  }
  if (isMap(before) && isMap(after)) {
    diffMap(text, before, after, splices);
    return;
  }
  if (isSeq(before) && isSeq(after)) {
    diffSeq(text, before, after, splices);
    return;
  }
  replace(text, before, after, splices);
}

/** A node replaced whole, in its place: flow as flow, block at its indentation. */
function replace(text: string, before: Node, after: Node, splices: Splice[]): void {
  const [start, end] = rangeOf(before);
  const flow = !isCollection(before) || before.flow === true;
  if (isCollection(after) && !flow) {
    // A block collection's text starts at its first item, and ends with its last line's newline.
    const body = indented(render(new Document(), after, "block"), column(text, start)).trimStart();
    splices.push({ start, end, text: `${body}\n` });
    return;
  }
  if (isCollection(after) && isScalar(before) && after.flow !== true && after.items.length > 0) {
    // A scalar (`key: ~`) that became a block collection: on the lines below, indented.
    const key = lineStart(text, start);
    const indent = (text.slice(key).match(/^ */)?.[0].length ?? 0) + 2;
    const body = indented(render(new Document(), after, "block"), indent);
    splices.push({ start: start, end, text: `\n${body}` });
    // `key: ~` leaves a space before the value's place: it goes with it.
    if (text[start - 1] === " ") {
      splices[splices.length - 1] = { start: start - 1, end, text: `\n${body}` };
    }
    return;
  }
  splices.push({ start, end, text: render(new Document(), after, "flow") });
}

function diffMap(text: string, before: YAMLMap, after: YAMLMap, splices: Splice[]): void {
  const old = new Map(before.items.map((pair) => [keyOf(pair), pair]));
  const now = new Map(after.items.map((pair) => [keyOf(pair), pair]));
  if (after.items.length === 0 && before.items.length > 0) {
    replace(text, before, after, splices);
    return;
  }
  for (const [key, pair] of old) {
    const kept = now.get(key);
    if (kept === undefined) {
      splices.push(removePair(text, before, pair));
      continue;
    }
    if (isNode(pair.value)) {
      diff(text, pair.value, kept.value, splices);
    } else if (kept.value !== null && kept.value !== undefined) {
      throw new Unsupported("a value where there was none");
    }
  }
  const added = after.items.filter((pair) => !old.has(keyOf(pair)));
  if (added.length === 0) {
    return;
  }
  if (before.items.length === 0) {
    replace(text, before, after, splices);
    return;
  }
  const doc = new Document();
  if (before.flow === true) {
    const [, end] = rangeOf(before);
    const close = text.lastIndexOf("}", end - 1);
    if (close === -1) {
      throw new Unsupported("a flow map without its brace");
    }
    const inner = added.map((pair) => {
      const map = doc.createNode({}) as YAMLMap;
      map.items.push(pair);
      map.flow = true;
      return render(doc, map, "flow")
        .replace(/^\{\s*/, "")
        .replace(/\s*\}$/, "");
    });
    const padded = /\s$/.test(text.slice(0, close)) && text[close - 1] !== "{";
    const head = text.slice(0, close).trimEnd();
    const start = head.length;
    splices.push({
      start,
      end: close,
      text: `${head.endsWith("{") ? "" : ","} ${inner.join(", ")}${padded ? " " : ""}`,
    });
    return;
  }
  const first = before.items[0];
  const last = before.items[before.items.length - 1];
  if (first === undefined || last === undefined || !isNode(first.key)) {
    throw new Unsupported("a map without keys in place");
  }
  const indent = column(text, rangeOf(first.key)[0]);
  const lastEnd = isNode(last.value) ? rangeOf(last.value)[1] : rangeOf(last.key as Node)[1];
  const at = nextLine(text, lastEnd);
  const map = doc.createNode({}) as YAMLMap;
  for (const pair of added) {
    map.items.push(pair);
  }
  const body = indented(render(doc, map, "block"), indent);
  splices.push({
    start: at,
    end: at,
    text: `${at === text.length && !text.endsWith("\n") ? "\n" : ""}${body}\n`,
  });
}

/** A pair's lines taken out of a block map, or the pair and its comma out of a flow map. */
function removePair(text: string, map: YAMLMap, pair: Pair<unknown, unknown>): Splice {
  if (!isNode(pair.key)) {
    throw new Unsupported("a key that is no node");
  }
  const start = rangeOf(pair.key)[0];
  const end = isNode(pair.value) ? rangeOf(pair.value)[1] : rangeOf(pair.key)[1];
  if (map.flow === true) {
    const after = /^\s*,\s*/.exec(text.slice(end));
    if (after !== null) {
      return { start, end: end + after[0].length, text: "" };
    }
    const before = /,\s*$/.exec(text.slice(0, start));
    return { start: before === null ? start : start - before[0].length, end, text: "" };
  }
  return { start: lineStart(text, start), end: nextLine(text, end), text: "" };
}

function diffSeq(text: string, before: YAMLSeq, after: YAMLSeq, splices: Splice[]): void {
  const common = Math.min(before.items.length, after.items.length);
  if (after.items.length < before.items.length || before.items.length === 0) {
    replace(text, before, after, splices);
    return;
  }
  for (let i = 0; i < common; i++) {
    diff(text, before.items[i], after.items[i], splices);
  }
  const added = after.items.slice(common);
  if (added.length === 0) {
    return;
  }
  const doc = new Document();
  if (before.flow === true) {
    const [, end] = rangeOf(before);
    const close = text.lastIndexOf("]", end - 1);
    if (close === -1) {
      throw new Unsupported("a flow list without its bracket");
    }
    const head = text.slice(0, close).trimEnd();
    const padded = close > head.length;
    splices.push({
      start: head.length,
      end: close,
      text: `, ${added.map((item) => render(doc, item, "flow")).join(", ")}${padded ? " " : ""}`,
    });
    return;
  }
  const [start, end] = rangeOf(before);
  const indent = column(text, start);
  const at = nextLine(text, end);
  const list = doc.createNode([]) as YAMLSeq;
  for (const item of added) {
    list.items.push(item);
  }
  const body = indented(render(doc, list, "block"), indent);
  splices.push({
    start: at,
    end: at,
    text: `${at === text.length && !text.endsWith("\n") ? "\n" : ""}${body}\n`,
  });
}
