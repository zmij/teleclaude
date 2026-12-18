import { randomBytes } from "node:crypto";
import type { EndpointAnswer } from "../extension-sdk/index.js";

/**
 * The pages of one-shot links (drops.ts): a small, self-contained page per
 * kind, served from the bot's own origin. No outside scripts or styles; the
 * page's one script runs under a per-response nonce, and the page posts back
 * to its own URL with `X-Teleclaude: 1`. Nothing the person types or picks
 * leaves the page except to that URL.
 */

const STYLE = `
body{font:16px/1.45 system-ui,sans-serif;margin:0;padding:1.5em;max-width:36em;color:#222;background:#fafafa}
@media (prefers-color-scheme:dark){body{color:#eee;background:#1c1c1e}input,textarea{color:#eee;background:#2c2c2e}}
h1{font-size:1.25em;margin:0 0 .5em}
p.small{font-size:.9em;opacity:.75}
button{font:inherit;padding:.5em 1.2em;margin-top:1em;border-radius:.4em;border:1px solid #888;cursor:pointer}
progress{width:100%;height:1.2em;margin-top:1em}
#result{margin-top:1em;font-weight:600}
`;

/** The upload page's script: the picked file goes up as the request body, with progress. */
const UPLOAD_SCRIPT = `
const form = document.getElementById("form");
const file = document.getElementById("file");
const bar = document.getElementById("bar");
const result = document.getElementById("result");
const max = Number(document.body.dataset.max);
const say = (text) => { result.textContent = text; };
const size = (n) => n < 1024 ** 2 ? (n / 1024).toFixed(0) + " KB" : n < 1024 ** 3 ? (n / 1024 ** 2).toFixed(1) + " MB" : (n / 1024 ** 3).toFixed(2) + " GB";
form.addEventListener("submit", (event) => {
  event.preventDefault();
  const picked = file.files && file.files[0];
  if (!picked) { say("Pick a file first."); return; }
  if (picked.size > max) { say("That file is " + size(picked.size) + "; this link takes up to " + size(max) + "."); return; }
  if (picked.size === 0) { say("That file is empty."); return; }
  form.querySelector("button").disabled = true;
  file.disabled = true;
  bar.hidden = false;
  say("Uploading…");
  const xhr = new XMLHttpRequest();
  xhr.open("POST", location.pathname);
  xhr.setRequestHeader("X-Teleclaude", "1");
  xhr.setRequestHeader("X-Filename", encodeURIComponent(picked.name));
  xhr.setRequestHeader("Content-Type", "application/octet-stream");
  xhr.upload.onprogress = (e) => { if (e.lengthComputable) { bar.max = e.total; bar.value = e.loaded; } };
  xhr.onload = () => {
    let answer = {};
    try { answer = JSON.parse(xhr.responseText); } catch {}
    if (xhr.status === 200) { bar.value = bar.max; say("Done: " + (answer.name || picked.name) + " (" + size(answer.size || picked.size) + ") was received. You can close this page."); return; }
    say(answer.error || ("The upload failed (" + xhr.status + ")."));
    if (xhr.status !== 409 && xhr.status !== 410 && xhr.status !== 403) { form.querySelector("button").disabled = false; file.disabled = false; }
  };
  xhr.onerror = () => { say("The upload was cut off. Try again."); form.querySelector("button").disabled = false; file.disabled = false; };
  xhr.send(picked);
});
`;

/**
 * The secret page's script: the typed value, or a small file's bytes, goes up
 * as the request body; the field is cleared once it has arrived. Nothing is
 * kept in the page or the browser's storage.
 */
const SECRET_SCRIPT = `
const form = document.getElementById("form");
const value = document.getElementById("value");
const file = document.getElementById("file");
const show = document.getElementById("show");
const result = document.getElementById("result");
const max = Number(document.body.dataset.max);
const say = (text) => { result.textContent = text; };
show.addEventListener("change", () => { value.type = show.checked ? "text" : "password"; });
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const picked = file.files && file.files[0];
  let body;
  let kind;
  if (picked) {
    if (picked.size > max) { say("That file is too large for a secret (64 KB at most)."); return; }
    body = new Uint8Array(await picked.arrayBuffer());
    kind = "file";
  } else {
    body = new TextEncoder().encode(value.value);
    kind = "text";
  }
  if (body.length === 0) { say("Type it in, or pick a file."); return; }
  if (body.length > max) { say("That is too long for a secret (64 KB at most)."); return; }
  const button = form.querySelector("button");
  button.disabled = true;
  say("Sending…");
  let answer = {};
  let status = 0;
  try {
    const response = await fetch(location.pathname, {
      method: "POST",
      headers: { "X-Teleclaude": "1", "X-Kind": kind, "Content-Type": "application/octet-stream" },
      body,
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
    status = response.status;
    try { answer = await response.json(); } catch {}
  } catch {
    say("It didn't get through. Try again.");
    button.disabled = false;
    return;
  }
  body.fill(0);
  if (status === 200) {
    value.value = "";
    file.value = "";
    form.hidden = true;
    say("Received and stored on the bot's machine. Nobody can read it back from here. You can close this page.");
    return;
  }
  say(answer.error || ("It failed (" + status + ")."));
  if (status !== 409 && status !== 410 && status !== 403) { button.disabled = false; }
});
`;

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

/** Headers every page of a link carries: nothing cached, no referrer (the URL holds the token). */
function pageHeaders(nonce?: string): Record<string, string> {
  return {
    "cache-control": "no-store",
    "content-security-policy":
      `default-src 'none'; style-src 'unsafe-inline'; connect-src 'self'; ` +
      `${nonce === undefined ? "" : `script-src 'nonce-${nonce}'; `}` +
      "base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
    "x-robots-tag": "noindex",
  };
}

function shell(title: string, body: string, attributes = "", script?: string): EndpointAnswer {
  const nonce = script === undefined ? undefined : randomBytes(16).toString("base64");
  return {
    status: 200,
    contentType: "text/html; charset=utf-8",
    headers: pageHeaders(nonce),
    body:
      `<!doctype html><html lang="en"><meta charset="utf-8">` +
      `<meta name="viewport" content="width=device-width,initial-scale=1">` +
      `<meta name="referrer" content="no-referrer"><meta name="robots" content="noindex">` +
      `<title>${escapeHtml(title)}</title><style>${STYLE}</style>` +
      `<body${attributes}>${body}` +
      (script === undefined ? "" : `<script nonce="${nonce}">${script}</script>`) +
      "</body></html>",
  };
}

/** A short page saying why the link can't be used (status as given). */
export function messagePage(status: number, message: string): EndpointAnswer {
  return {
    ...shell("teleclaude", `<p>${escapeHtml(message)}</p>`),
    status,
  };
}

/** The secret page: a masked field, or a small file such as a key file. */
export function secretPage(view: {
  label: string;
  maxBytes: number;
  expiresText: string;
}): EndpointAnswer {
  return shell(
    view.label,
    `<h1>${escapeHtml(view.label)}</h1>` +
      `<p>Enter it here, not in the chat. It goes straight to the bot's machine, never through ` +
      `Telegram, and is stored in a file only that machine's owner can read; nobody, the bot ` +
      `included, shows it back. The link works once, until ${escapeHtml(view.expiresText)}.</p>` +
      `<form id="form" autocomplete="off">` +
      `<input id="value" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" ` +
      `style="width:100%;font:inherit;padding:.4em" aria-label="The secret">` +
      `<label class="small"><input id="show" type="checkbox"> Show</label>` +
      `<p class="small">Or a file, such as a key file (up to 64 KB): <input id="file" type="file"></p>` +
      `<button type="submit">Send it</button></form><p id="result" role="status"></p>`,
    ` data-max="${view.maxBytes}"`,
    SECRET_SCRIPT,
  );
}

/** The upload page: label, limits and a file picker. */
export function uploadPage(view: {
  label: string;
  maxBytes: number;
  maxText: string;
  expiresText: string;
}): EndpointAnswer {
  return shell(
    view.label,
    `<h1>${escapeHtml(view.label)}</h1>` +
      `<p>Pick a file to send. Files up to ${escapeHtml(view.maxText)}; the link works once, ` +
      `until ${escapeHtml(view.expiresText)}.</p>` +
      `<form id="form"><input id="file" type="file" required><br><button type="submit">Upload</button></form>` +
      `<progress id="bar" value="0" max="1" hidden></progress><p id="result" role="status"></p>` +
      `<p class="small">The file goes to the bot's machine, not through Telegram.</p>`,
    ` data-max="${view.maxBytes}"`,
    UPLOAD_SCRIPT,
  );
}
