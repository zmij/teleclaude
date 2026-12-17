/**
 * The layout of the web pages the GitHub extension serves or writes (creating
 * an App, signing in): a small card in a GitHub-like style, headed with the
 * bot's name so it is plain that the page is the bot's, not GitHub's. No
 * external asset: the CSS is inlined, and its hash goes in each page's
 * Content-Security-Policy (`style-src`), so it works offline, as a local file
 * and under a strict policy.
 */

import { createHash } from "node:crypto";

/** HTML-escapes text for an element's content or an attribute's value. */
export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("'", "&#39;");
}

const CSS = [
  ":root{color-scheme:light dark;--bg:#f6f8fa;--canvas:#ffffff;--fg:#1f2328;--muted:#59636e;",
  "--border:#d1d9e0;--accent:#0969da;--btn:#1f883d;--btn-hover:#1a7f37;--btn-fg:#ffffff;",
  "--danger:#d1242f;--ok:#1a7f37;--subtle:#f6f8fa}",
  "@media (prefers-color-scheme:dark){:root{--bg:#010409;--canvas:#0d1117;--fg:#f0f6fc;",
  "--muted:#9198a1;--border:#3d444d;--accent:#4493f8;--btn:#238636;--btn-hover:#29903b;",
  "--danger:#f85149;--ok:#3fb950;--subtle:#151b23}}",
  "*{box-sizing:border-box}",
  'html,body{margin:0;padding:0}body{background:var(--bg);color:var(--fg);font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI","Noto Sans",Helvetica,Arial,sans-serif,"Apple Color Emoji","Segoe UI Emoji";',
  "-webkit-text-size-adjust:100%;min-height:100vh;display:flex;flex-direction:column;align-items:center}",
  "header.top{width:100%;background:var(--canvas);border-bottom:1px solid var(--border);padding:12px 16px}",
  "header.top div{max-width:440px;margin:0 auto;display:flex;align-items:center;gap:10px;font-weight:600;font-size:15px;overflow-wrap:anywhere}",
  ".mark{flex:none;width:28px;height:28px;border-radius:50%;background:var(--subtle);border:1px solid var(--border);",
  "display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:600;color:var(--muted)}",
  "main{width:100%;max-width:440px;padding:24px 16px 16px}",
  ".card{background:var(--canvas);border:1px solid var(--border);border-radius:6px;padding:24px 20px}",
  "h1{font-size:20px;font-weight:600;line-height:1.3;margin:0 0 12px;overflow-wrap:anywhere}",
  "h1 .icon{margin-right:6px}.ok .icon{color:var(--ok)}.error .icon{color:var(--danger)}",
  ".card *:last-child{margin-bottom:0}p{margin:0 0 12px;overflow-wrap:anywhere}.muted{color:var(--muted);font-size:13px}",
  "code,b.name{font-family:ui-monospace,SFMono-Regular,'SF Mono',Menlo,Consolas,monospace;font-size:13px;",
  "background:var(--subtle);border:1px solid var(--border);border-radius:6px;padding:1px 6px;font-weight:600}b.name{white-space:nowrap}",
  "a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}",
  ".actions{display:flex;flex-direction:column;gap:8px;margin-top:20px}",
  ".btn{display:block;width:100%;text-align:center;font:inherit;font-weight:500;font-size:14px;line-height:20px;",
  "padding:9px 16px;border-radius:6px;border:1px solid var(--border);background:var(--subtle);color:var(--fg);cursor:pointer;text-decoration:none}",
  ".btn:hover{text-decoration:none;filter:brightness(0.97)}",
  ".btn-primary{background:var(--btn);border-color:rgba(31,35,40,.15);color:var(--btn-fg)}",
  ".btn-primary:hover{background:var(--btn-hover);filter:none}",
  ".note{margin:8px 0 0;text-align:center}.note:empty{display:none}",
  "footer{width:100%;max-width:440px;padding:0 16px 24px;text-align:center;color:var(--muted);font-size:12px;overflow-wrap:anywhere}",
].join("");

/** The `style-src` source of the layout's style element. */
export const STYLE_SRC = `'sha256-${createHash("sha256").update(CSS).digest("base64")}'`;

/** The heading of every page, and its title: `<bot name> - GitHub`. */
export function pageHeading(botName: string): string {
  return `${botName} - GitHub`;
}

export interface PageLayout {
  /** The bot's name (its Telegram name, else its username); untrusted, escaped here. */
  botName: string;
  /** The card's HTML, escaped by the caller. */
  body: string;
  /** More of the head (meta tags, scripts), HTML as is. */
  head?: string;
  /** After the card (a page's scripts), HTML as is. */
  scripts?: string;
}

/** A whole page: the header with the bot's name, the card, a footer saying whose page it is. */
export function layoutPage(layout: PageLayout): string {
  const heading = escapeHtml(pageHeading(layout.botName));
  const initial = escapeHtml(Array.from(layout.botName.trim())[0]?.toUpperCase() ?? "?");
  return (
    `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<meta name="referrer" content="no-referrer">${layout.head ?? ""}` +
    `<title>${heading}</title><style>${CSS}</style></head><body>` +
    `<header class="top"><div><span class="mark" aria-hidden="true">${initial}</span>` +
    `<span>${heading}</span></div></header>` +
    `<main><div class="card">${layout.body}</div></main>` +
    `<footer>A page of the bot ${escapeHtml(layout.botName)}, not of GitHub.</footer>` +
    `${layout.scripts ?? ""}</body></html>`
  );
}
