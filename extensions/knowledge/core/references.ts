import {
  type Concern,
  ConcernError,
  KIND_NAME,
  MAX_KIND,
  MAX_REFERENCES,
  MAX_TEXT,
  MAX_URI,
  oneLine,
  REFERENCE_KINDS,
  type Reference,
  type ReferenceKind,
} from "./model.js";

/**
 * References in their canonical form (docs/design/knowledge.md#the-model): each
 * kind has its form and its matching rule. A malformed reference is refused,
 * never guessed at: what the model or a session writes is data, like its input.
 *
 * - issue: `owner/repo#123`, or a tracker's key (`PROJ-123`), or `#123` alone;
 *   a GitHub issue or pull request URL becomes `owner/repo#123`. Exact.
 * - file, directory, document: a relative path, `/`-separated, no `..`, no
 *   leading `./` or `/`, no trailing `/`. Files and documents match exactly; a
 *   directory matches itself and everything under it.
 * - symbol: an identifier, its parts joined by `.`, `::` or `#` (open: the
 *   design leaves its canonical form to dogfooding). Exact, case kept.
 * - package, service: a name, lower-cased (`@scope/name` for npm). Exact.
 * - url: http or https, host lower-cased, no credentials, no fragment, no
 *   trailing `/`. Exact.
 * - repository: `owner/repo`, lower-cased; a GitHub URL becomes one. Exact.
 */

/** How much a shared reference of each kind counts: a shared symbol is strong, a repository weak. */
export const REFERENCE_WEIGHTS: Readonly<Record<ReferenceKind, number>> = {
  issue: 1,
  symbol: 1,
  file: 0.8,
  document: 0.7,
  url: 0.7,
  package: 0.6,
  service: 0.6,
  directory: 0.5,
  repository: 0.2,
};

const REPO_PART = /^[A-Za-z0-9_.-]{1,100}$/;
const SYMBOL = /^[A-Za-z_$][\w$]*(?:(?:\.|::|#)[A-Za-z_$~][\w$]*)*(?:\(\))?$/;
const NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const TRACKER_KEY = /^[A-Z][A-Z0-9]{0,15}-\d{1,9}$/;

function repoOf(owner: string, repo: string): string | undefined {
  const name = repo.replace(/\.git$/, "");
  return REPO_PART.test(owner) && REPO_PART.test(name) && name !== "." && name !== ".."
    ? `${owner}/${name}`.toLowerCase()
    : undefined;
}

/** A GitHub URL's parts after the host, when the text is one. */
function githubPath(text: string): string[] | undefined {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return undefined;
  }
  if (
    url.hostname.toLowerCase() !== "github.com" &&
    url.hostname.toLowerCase() !== "www.github.com"
  ) {
    return undefined;
  }
  return url.pathname.split("/").filter((part) => part !== "");
}

function issue(raw: string): string | undefined {
  const github = githubPath(raw);
  if (github !== undefined) {
    const [owner, repo, what, number] = github;
    if (
      owner !== undefined &&
      repo !== undefined &&
      (what === "issues" || what === "pull") &&
      number !== undefined &&
      /^\d{1,9}$/.test(number)
    ) {
      const name = repoOf(owner, repo);
      return name === undefined ? undefined : `${name}#${Number(number)}`;
    }
    return undefined;
  }
  const local = /^#(\d{1,9})$/.exec(raw);
  if (local?.[1] !== undefined) {
    return `#${Number(local[1])}`;
  }
  const qualified = /^([^/\s#]+)\/([^/\s#]+)#(\d{1,9})$/.exec(raw);
  if (qualified?.[1] !== undefined && qualified[2] !== undefined && qualified[3] !== undefined) {
    const name = repoOf(qualified[1], qualified[2]);
    return name === undefined ? undefined : `${name}#${Number(qualified[3])}`;
  }
  const key = raw.toUpperCase();
  return TRACKER_KEY.test(key) ? key : undefined;
}

function relativePath(raw: string): string | undefined {
  if (raw.includes("\\") || raw.includes("\0") || /^[a-z][a-z0-9+.-]*:/i.test(raw)) {
    return undefined; // a Windows path, a NUL, or a URL: not this kind
  }
  const parts = raw
    .replace(/^\/+/, "")
    .split("/")
    .filter((part) => part !== "" && part !== ".");
  if (parts.length === 0 || parts.some((part) => part === "..")) {
    return undefined;
  }
  return parts.join("/");
}

function url(raw: string): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return undefined;
  }
  if (parsed.username !== "" || parsed.password !== "") {
    return undefined; // credentials are never kept
  }
  parsed.hash = "";
  const text = parsed.toString(); // the host comes lower-cased
  return text.endsWith("/") && parsed.search === "" ? text.slice(0, -1) : text;
}

function repository(raw: string): string | undefined {
  const github = githubPath(raw);
  if (github !== undefined) {
    const [owner, repo] = github;
    return owner === undefined || repo === undefined ? undefined : repoOf(owner, repo);
  }
  const match = /^([^/\s]+)\/([^/\s]+)$/.exec(raw);
  return match?.[1] === undefined || match[2] === undefined
    ? undefined
    : repoOf(match[1], match[2]);
}

/**
 * A reference in its canonical form; a ConcernError when its kind is unknown
 * or its uri is not a well-formed one of that kind.
 */
export function canonicalReference(value: unknown): Reference {
  if (value === null || typeof value !== "object") {
    throw new ConcernError("a reference must be an object with kind and uri");
  }
  const { kind, uri } = value as Record<string, unknown>;
  if (typeof kind !== "string" || !(REFERENCE_KINDS as readonly string[]).includes(kind)) {
    throw new ConcernError(`a reference's kind must be one of ${REFERENCE_KINDS.join(", ")}`);
  }
  if (typeof uri !== "string" || uri.trim() === "" || uri.length > MAX_URI) {
    throw new ConcernError(`a reference's uri must be a text of 1 to ${MAX_URI} characters`);
  }
  const raw = uri.trim();
  const refKind = kind as ReferenceKind;
  let canonical: string | undefined;
  switch (refKind) {
    case "issue":
      canonical = issue(raw);
      break;
    case "file":
    case "directory":
    case "document":
      canonical = relativePath(raw);
      break;
    case "symbol":
      canonical = SYMBOL.test(raw) ? raw.replace(/\(\)$/, "") : undefined;
      break;
    case "package":
    case "service":
      canonical = NAME.test(raw.toLowerCase()) ? raw.toLowerCase() : undefined;
      break;
    case "url":
      canonical = url(raw);
      break;
    case "repository":
      canonical = repository(raw);
      break;
  }
  if (canonical === undefined) {
    throw new ConcernError(`${JSON.stringify(raw.slice(0, 80))} is not a well-formed ${kind}`);
  }
  return { kind: refKind, uri: canonical };
}

/** The key two references share when they are the same. */
export function referenceKey(reference: Reference): string {
  return `${reference.kind}:${reference.uri}`;
}

/**
 * Whether a path reference is a directory holding another path reference (a
 * file, directory or document under it).
 */
export function holds(directory: string, other: string): boolean {
  return other.startsWith(`${directory}/`);
}

/**
 * Checks a concern (untrusted input) and puts it in canonical form: its kind
 * a name, its text one line within the limit, its references canonical and
 * unique. Throws a ConcernError naming the first fault.
 */
export function checkConcern(value: unknown): Concern {
  if (value === null || typeof value !== "object") {
    throw new ConcernError("a concern must be an object with kind and text");
  }
  const { kind, text, references } = value as Record<string, unknown>;
  if (typeof kind !== "string" || kind.length > MAX_KIND || !KIND_NAME.test(kind)) {
    throw new ConcernError("a concern's kind must be a name from the project's vocabulary");
  }
  if (typeof text !== "string" || oneLine(text) === "" || text.length > MAX_TEXT * 2) {
    throw new ConcernError(`a concern's text must be a text of 1 to ${MAX_TEXT} characters`);
  }
  const line = oneLine(text);
  if (line.length > MAX_TEXT) {
    throw new ConcernError(`a concern's text must be a text of 1 to ${MAX_TEXT} characters`);
  }
  if (references !== undefined && !Array.isArray(references)) {
    throw new ConcernError("a concern's references must be a list");
  }
  const list = (references ?? []) as unknown[];
  if (list.length > MAX_REFERENCES) {
    throw new ConcernError(`a concern has at most ${MAX_REFERENCES} references`);
  }
  const seen = new Map<string, Reference>();
  for (const entry of list) {
    const reference = canonicalReference(entry);
    seen.set(referenceKey(reference), reference);
  }
  return { kind, text: line, ...(seen.size > 0 && { references: [...seen.values()] }) };
}
