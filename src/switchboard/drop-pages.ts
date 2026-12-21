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
:root{--bg:#f2f2f7;--card:#fff;--text:#1c1c1e;--muted:#6e6e73;--line:#d1d1d6;--accent:#2a8bf2;--accent-soft:rgba(42,139,242,.1);--ok:#34c759;--bad:#ff3b30;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--bg:#000;--card:#1c1c1e;--text:#f2f2f7;--muted:#98989f;--line:#3a3a3c;--accent:#4ea1ff;--accent-soft:rgba(78,161,255,.14)}}
*{box-sizing:border-box}
body{font:16px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,system-ui,sans-serif;margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:1rem;color:var(--text);background:var(--bg)}
main{width:100%;max-width:30rem;background:var(--card);border-radius:1.25rem;padding:1.5rem;box-shadow:0 1px 3px rgba(0,0,0,.08),0 8px 24px rgba(0,0,0,.06)}
h1{font-size:1.3rem;line-height:1.25;margin:0 0 .35rem;overflow-wrap:anywhere}
.sub{color:var(--muted);font-size:.9rem;margin:0 0 1.25rem}
.drop{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:.35rem;text-align:center;min-height:11rem;padding:1.5rem 1rem;border:2px dashed var(--line);border-radius:1rem;cursor:pointer;transition:border-color .15s,background .15s}
.drop:hover,.drop.over{border-color:var(--accent);background:var(--accent-soft)}
.drop.small{min-height:5.5rem;padding:1rem}
.drop svg{width:2.5rem;height:2.5rem;color:var(--accent)}
.drop strong{font-size:1.05rem}
.drop span{color:var(--muted);font-size:.9rem}
.visually-hidden{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.file{display:flex;align-items:center;gap:.75rem;padding:.85rem 1rem;border:1px solid var(--line);border-radius:1rem}
.file svg{flex:none;width:2rem;height:2rem;color:var(--accent)}
.file .meta{flex:1;min-width:0}
.file .name{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.file .size{color:var(--muted);font-size:.85rem}
.link{font:inherit;font-size:.9rem;color:var(--accent);background:none;border:0;padding:.25rem;cursor:pointer}
.primary{display:block;width:100%;margin-top:1rem;font:inherit;font-weight:600;font-size:1.05rem;padding:.85rem;border:0;border-radius:.85rem;color:#fff;background:var(--accent);cursor:pointer}
.primary:disabled{opacity:.45;cursor:default}
.secondary{display:block;width:100%;margin-top:.6rem;font:inherit;padding:.7rem;border:1px solid var(--line);border-radius:.85rem;color:var(--text);background:none;cursor:pointer}
.track{height:.6rem;margin-top:1rem;border-radius:.3rem;background:var(--line);overflow:hidden}
.fill{height:100%;width:0;border-radius:.3rem;background:var(--accent);transition:width .2s}
.stats{display:flex;justify-content:space-between;gap:1rem;margin-top:.5rem;color:var(--muted);font-size:.85rem;font-variant-numeric:tabular-nums}
.stats b{color:var(--text)}
.msg{margin-top:1rem;padding:.75rem 1rem;border-radius:.85rem;font-size:.95rem}
.msg.bad{color:var(--bad);background:rgba(255,59,48,.1)}
.done{text-align:center;padding:1rem 0 .5rem}
.done svg{width:3.5rem;height:3.5rem;color:var(--ok)}
.done h2{font-size:1.2rem;margin:.5rem 0 .25rem}
.done p{color:var(--muted);margin:0;overflow-wrap:anywhere}
.field{position:relative;margin-top:.25rem}
.field input{width:100%;font:inherit;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;padding:.8rem 3.2rem .8rem 1rem;border:1px solid var(--line);border-radius:.85rem;color:var(--text);background:none}
.field input:focus{outline:2px solid var(--accent);outline-offset:-1px;border-color:transparent}
.field button{position:absolute;right:.4rem;top:50%;transform:translateY(-50%);width:2.4rem;height:2.4rem;border:0;border-radius:.6rem;background:none;color:var(--muted);cursor:pointer}
.field button svg{width:1.3rem;height:1.3rem}
.or{display:flex;align-items:center;gap:.75rem;margin:1rem 0;color:var(--muted);font-size:.85rem}
.or::before,.or::after{content:"";flex:1;height:1px;background:var(--line)}
.foot{display:flex;gap:.5rem;align-items:flex-start;margin:1.25rem 0 0;color:var(--muted);font-size:.8rem}
.foot svg{flex:none;width:1rem;height:1rem;margin-top:.1rem}
[hidden]{display:none!important}
`;

const ICON_UPLOAD = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 16V4m0 0-4.5 4.5M12 4l4.5 4.5"/><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/></svg>`;
const ICON_FILE = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>`;
const ICON_DONE = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="m7.5 12.5 3 3 6-6.5"/></svg>`;
const ICON_LOCK = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><rect x="4.5" y="10.5" width="15" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/></svg>`;
const ICON_EYE = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>`;

/** Shared by both scripts: sizes, the expiry in the reader's own time, and dropping files. */
const COMMON_SCRIPT = `
const $ = (id) => document.getElementById(id);
const size = (n) => {
  const units = ["bytes", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return (i === 0 || n >= 10 || Number.isInteger(n) ? Math.round(n) : n.toFixed(1)) + " " + units[i];
};
const expires = Number(document.body.dataset.expires);
if (expires) {
  const at = new Date(expires);
  const sameDay = at.toDateString() === new Date().toDateString();
  $("expires").textContent = (sameDay ? "today at " : "") + at.toLocaleString(undefined, sameDay ? { hour: "2-digit", minute: "2-digit" } : { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}
const dropOn = (zone, pick) => {
  let depth = 0;
  const over = (on) => zone.classList.toggle("over", on);
  // Anywhere on the page: a file dropped next to the zone must not open in the browser.
  addEventListener("dragover", (e) => { e.preventDefault(); });
  addEventListener("drop", (e) => { e.preventDefault(); depth = 0; over(false); const f = e.dataTransfer && e.dataTransfer.files[0]; if (f && !zone.closest("[hidden]")) pick(f); });
  addEventListener("dragenter", (e) => { e.preventDefault(); depth++; over(true); });
  addEventListener("dragleave", () => { if (--depth <= 0) { depth = 0; over(false); } });
};
const problem = (text) => { const m = $("problem"); m.textContent = text; m.hidden = !text; };
`;

/** The upload page's script: drop or pick, then the file goes up as the request body, with progress. */
const UPLOAD_SCRIPT = `
const max = Number(document.body.dataset.max);
const input = $("file");
let picked = null;
let xhr = null;
const choose = (f) => {
  problem("");
  if (f.size === 0) { problem("That file is empty."); return; }
  if (f.size > max) { problem(f.name + " is " + size(f.size) + "; this link takes up to " + size(max) + "."); return; }
  picked = f;
  $("name").textContent = f.name;
  $("name").title = f.name;
  $("size").textContent = size(f.size);
  $("send").textContent = "Upload " + size(f.size);
  $("drop").hidden = true;
  $("picked").hidden = false;
  $("send").disabled = false;
};
input.addEventListener("change", () => { if (input.files[0]) choose(input.files[0]); input.value = ""; });
dropOn($("drop"), choose);
$("change").addEventListener("click", () => input.click());
const idle = () => {
  xhr = null;
  $("progress").hidden = true;
  $("cancel").hidden = true;
  $("send").hidden = false;
  $("change").hidden = false;
  onbeforeunload = null;
};
$("cancel").addEventListener("click", () => { if (xhr) xhr.abort(); });
$("send").addEventListener("click", () => {
  if (!picked) return;
  problem("");
  $("send").hidden = true;
  $("change").hidden = true;
  $("progress").hidden = false;
  $("cancel").hidden = false;
  onbeforeunload = (e) => { e.preventDefault(); return ""; };
  const started = performance.now();
  xhr = new XMLHttpRequest();
  xhr.open("POST", location.pathname);
  xhr.setRequestHeader("X-Teleclaude", "1");
  xhr.setRequestHeader("X-Filename", encodeURIComponent(picked.name));
  xhr.setRequestHeader("Content-Type", "application/octet-stream");
  xhr.upload.onprogress = (e) => {
    if (!e.lengthComputable) return;
    const share = e.loaded / e.total;
    $("fill").style.width = (share * 100).toFixed(1) + "%";
    $("percent").textContent = Math.floor(share * 100) + "%";
    const seconds = (performance.now() - started) / 1000;
    const rate = seconds > 0.5 ? e.loaded / seconds : 0;
    let left = "";
    if (rate > 0 && e.loaded < e.total) {
      const s = (e.total - e.loaded) / rate;
      left = s < 60 ? Math.max(1, Math.round(s)) + " s left" : s < 3600 ? Math.round(s / 60) + " min left" : (s / 3600).toFixed(1) + " h left";
    }
    $("rate").textContent = size(e.loaded) + " of " + size(e.total) + (rate ? " · " + size(rate) + "/s" : "") + (left ? " · " + left : "");
  };
  xhr.onload = () => {
    let answer = {};
    try { answer = JSON.parse(xhr.responseText); } catch {}
    const status = xhr.status;
    idle();
    if (status === 200) {
      $("form").hidden = true;
      $("doneText").textContent = (answer.name || picked.name) + " · " + size(answer.size || picked.size);
      $("done").hidden = false;
      return;
    }
    problem(answer.error || ("The upload failed (" + status + ")."));
    if (status === 409 || status === 410 || status === 403) { $("send").disabled = true; $("change").hidden = true; }
  };
  xhr.onerror = () => { idle(); problem("The upload was cut off. Try again."); };
  xhr.onabort = () => { idle(); problem("Upload cancelled. The link still works."); };
  xhr.send(picked);
});
`;

/**
 * The secret page's script: the typed value, or a small file's bytes, goes up
 * as the request body; the field is cleared once it has arrived. Nothing is
 * kept in the page or the browser's storage.
 */
const SECRET_SCRIPT = `
const max = Number(document.body.dataset.max);
const value = $("value");
const input = $("file");
let picked = null;
$("show").addEventListener("click", () => {
  const shown = value.type === "password";
  value.type = shown ? "text" : "password";
  $("show").setAttribute("aria-pressed", String(shown));
  $("show").title = shown ? "Hide" : "Show";
});
const choose = (f) => {
  problem("");
  if (f.size === 0) { problem("That file is empty."); return; }
  if (f.size > max) { problem(f.name + " is too large for a secret (" + size(max) + " at most)."); return; }
  picked = f;
  $("name").textContent = f.name;
  $("size").textContent = size(f.size);
  $("drop").hidden = true;
  $("picked").hidden = false;
  value.disabled = true;
};
input.addEventListener("change", () => { if (input.files[0]) choose(input.files[0]); input.value = ""; });
dropOn($("drop"), choose);
$("clear").addEventListener("click", () => { picked = null; $("picked").hidden = true; $("drop").hidden = false; value.disabled = false; });
$("form").addEventListener("submit", async (event) => {
  event.preventDefault();
  problem("");
  let body;
  let kind;
  if (picked) {
    body = new Uint8Array(await picked.arrayBuffer());
    kind = "file";
  } else {
    body = new TextEncoder().encode(value.value);
    kind = "text";
  }
  if (body.length === 0) { problem("Type it in, or drop a file."); return; }
  if (body.length > max) { body.fill(0); problem("That is too long for a secret (" + size(max) + " at most)."); return; }
  const button = $("send");
  button.disabled = true;
  button.textContent = "Sending…";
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
    body.fill(0);
    problem("It didn't get through. Try again.");
    button.disabled = false;
    button.textContent = "Send securely";
    return;
  }
  body.fill(0);
  if (status === 200) {
    value.value = "";
    picked = null;
    $("form").hidden = true;
    $("done").hidden = false;
    return;
  }
  problem(answer.error || ("It failed (" + status + ")."));
  button.textContent = "Send securely";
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
      `<body${attributes}><main>${body}</main>` +
      (script === undefined ? "" : `<script nonce="${nonce}">${COMMON_SCRIPT}${script}</script>`) +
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

/** The line under the title: what the link takes, and until when (the page shows it in local time). */
function subLine(what: string, expiresText: string): string {
  return (
    `<p class="sub">${escapeHtml(what)} · works once · expires ` +
    `<span id="expires">${escapeHtml(expiresText)}</span></p>`
  );
}

const PROBLEM = `<div id="problem" class="msg bad" role="alert" hidden></div>`;

/** The secret page: a masked field, or a small file such as a key file. */
export function secretPage(view: {
  label: string;
  maxBytes: number;
  expiresText: string;
  expiresAt?: number;
}): EndpointAnswer {
  return shell(
    view.label,
    `<h1>${escapeHtml(view.label)}</h1>` +
      subLine("Enter a secret", view.expiresText) +
      `<form id="form" autocomplete="off">` +
      `<label class="visually-hidden" for="value">The secret</label>` +
      `<div class="field"><input id="value" type="password" autocomplete="off" autocapitalize="off" ` +
      `spellcheck="false" placeholder="Paste or type it here" autofocus>` +
      `<button type="button" id="show" title="Show" aria-pressed="false">${ICON_EYE}</button></div>` +
      `<div class="or">or a key file</div>` +
      `<label id="drop" class="drop small" for="file"><strong>Drop a file here</strong>` +
      `<span>or tap to choose · up to ${escapeHtml(sizeText(view.maxBytes))}</span></label>` +
      `<input id="file" class="visually-hidden" type="file">` +
      `<div id="picked" class="file" hidden>${ICON_FILE}<div class="meta"><div id="name" class="name"></div>` +
      `<div id="size" class="size"></div></div><button type="button" id="clear" class="link">Remove</button></div>` +
      PROBLEM +
      `<button id="send" class="primary" type="submit">Send securely</button></form>` +
      `<div id="done" class="done" hidden>${ICON_DONE}<h2>Received</h2>` +
      `<p>It's stored on the bot's machine. Nobody can read it back from here. You can close this page.</p></div>` +
      `<p class="foot">${ICON_LOCK}<span>It goes straight to the bot's machine, never through Telegram, ` +
      `into a file only its owner can read. Please don't send secrets in the chat.</span></p>`,
    ` data-max="${view.maxBytes}"${view.expiresAt === undefined ? "" : ` data-expires="${view.expiresAt}"`}`,
    SECRET_SCRIPT,
  );
}

/**
 * The envoy login page's script (a Mini App page): the launch data Telegram put in the URL's
 * fragment goes along as `X-Init-Data`, so the switchboard knows the owner opened it in Telegram;
 * the typed answer goes up as the body, and the field is cleared once it has arrived. Opened
 * outside Telegram, it says so and sends nothing.
 */
const ENVOY_SCRIPT = `
const value = $("value");
const launch = /[#&]tgWebAppData=([^&]*)/.exec(location.hash);
const tg = window.Telegram && window.Telegram.WebApp;
if (tg) { try { tg.ready(); } catch {} }
if (!launch) {
  $("form").hidden = true;
  problem("Open this page from its button in your chat with the bot.");
}
if ($("show")) {
  $("show").addEventListener("click", () => {
    const shown = value.type === "password";
    value.type = shown ? "text" : "password";
    $("show").setAttribute("aria-pressed", String(shown));
    $("show").title = shown ? "Hide" : "Show";
  });
}
$("form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!launch) return;
  problem("");
  const body = new TextEncoder().encode(value.value.trim());
  if (body.length === 0) { problem("Type it in first."); return; }
  const button = $("send");
  button.disabled = true;
  button.textContent = "Sending…";
  let answer = {};
  let status = 0;
  try {
    const response = await fetch(location.pathname, {
      method: "POST",
      headers: { "X-Teleclaude": "1", "X-Init-Data": decodeURIComponent(launch[1]), "Content-Type": "text/plain; charset=utf-8" },
      body,
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
    status = response.status;
    try { answer = await response.json(); } catch {}
  } catch {
    body.fill(0);
    problem("It didn't get through. Try again.");
    button.disabled = false;
    button.textContent = "Send";
    return;
  }
  body.fill(0);
  if (status === 200) {
    value.value = "";
    $("form").hidden = true;
    $("done").hidden = false;
    if (tg) { setTimeout(() => { try { tg.close(); } catch {} }, 1500); }
    return;
  }
  problem(answer.error || ("It failed (" + status + ")."));
  button.textContent = "Send";
  if (status !== 409 && status !== 410 && status !== 403) { button.disabled = false; }
});
`;

/** What each question of an envoy login says, and how its field reads. */
const ENVOY_ASKS: Record<
  "api-hash" | "phone" | "code" | "password",
  { what: string; help: string; type: string; mode: string; placeholder: string }
> = {
  "api-hash": {
    what: "The api_hash of your app",
    help: "From my.telegram.org, API development tools: 32 letters and digits. It is kept on the bot's machine, for the envoy alone.",
    type: "password",
    mode: "text",
    placeholder: "0123456789abcdef…",
  },
  phone: {
    what: "The account's phone number",
    help: "In international form, with the country code. Telegram sends the login code to the account's other devices.",
    type: "tel",
    mode: "tel",
    placeholder: "+44 20 7946 0000",
  },
  code: {
    what: "The login code",
    help: "Telegram sent it to the account's other devices (a message from Telegram). Type it here only: never send it in a chat, where Telegram invalidates it.",
    type: "text",
    mode: "numeric",
    placeholder: "12345",
  },
  password: {
    what: "Your two-step verification password",
    help: "The account's cloud password. It goes to the envoy for this login and is never stored.",
    type: "password",
    mode: "text",
    placeholder: "Password",
  },
};

/**
 * The page of an envoy login's question (drops.ts, `mintEnvoy`): a Mini App page opened from the
 * owner's private chat, one field. The answer goes to the envoy only.
 */
export function envoyPage(view: {
  label: string;
  ask: "api-hash" | "phone" | "code" | "password";
  hint?: string;
  retry: boolean;
  expiresText: string;
  expiresAt?: number;
}): EndpointAnswer {
  const ask = ENVOY_ASKS[view.ask];
  const masked = ask.type === "password";
  const hint =
    view.hint === undefined
      ? ""
      : view.ask === "password"
        ? `<p class="sub">Its hint: ${escapeHtml(view.hint)}</p>`
        : "";
  return shell(
    view.label,
    `<h1>${escapeHtml(view.label)}</h1>` +
      subLine(ask.what, view.expiresText) +
      (view.retry ? `<div class="msg bad">That wasn't right: try again.</div>` : "") +
      hint +
      `<form id="form" autocomplete="off">` +
      `<label class="visually-hidden" for="value">${escapeHtml(ask.what)}</label>` +
      `<div class="field"><input id="value" type="${ask.type}" inputmode="${ask.mode}" autocomplete="off" ` +
      `autocapitalize="off" spellcheck="false" placeholder="${escapeHtml(ask.placeholder)}" autofocus>` +
      (masked
        ? `<button type="button" id="show" title="Show" aria-pressed="false">${ICON_EYE}</button>`
        : "") +
      `</div>` +
      PROBLEM +
      `<button id="send" class="primary" type="submit">Send</button></form>` +
      `<div id="done" class="done" hidden>${ICON_DONE}<h2>Passed on</h2>` +
      `<p>The envoy has it. You can close this page.</p></div>` +
      `<p class="foot">${ICON_LOCK}<span>${escapeHtml(ask.help)} It goes straight to the bot's machine ` +
      `and on to the envoy, never through a chat, a session or a log.</span></p>`,
    view.expiresAt === undefined ? "" : ` data-expires="${view.expiresAt}"`,
    ENVOY_SCRIPT,
  );
}

/** The upload page: a drop zone (or picker), the picked file, and progress. */
export function uploadPage(view: {
  label: string;
  maxBytes: number;
  maxText: string;
  expiresText: string;
  expiresAt?: number;
}): EndpointAnswer {
  return shell(
    view.label,
    `<h1>${escapeHtml(view.label)}</h1>` +
      subLine(`Up to ${sizeText(view.maxBytes)}`, view.expiresText) +
      `<div id="form">` +
      `<label id="drop" class="drop" for="file">${ICON_UPLOAD}<strong>Drop a file here</strong>` +
      `<span>or tap to choose one</span></label>` +
      `<input id="file" class="visually-hidden" type="file">` +
      `<div id="picked" class="file" hidden>${ICON_FILE}<div class="meta"><div id="name" class="name"></div>` +
      `<div id="size" class="size"></div></div><button type="button" id="change" class="link">Change</button></div>` +
      `<div id="progress" hidden><div class="track"><div id="fill" class="fill"></div></div>` +
      `<div class="stats"><b id="percent">0%</b><span id="rate"></span></div></div>` +
      PROBLEM +
      `<button id="send" class="primary" type="button" disabled>Upload</button>` +
      `<button id="cancel" class="secondary" type="button" hidden>Cancel</button></div>` +
      `<div id="done" class="done" hidden>${ICON_DONE}<h2>Uploaded</h2><p id="doneText"></p>` +
      `<p>You can close this page.</p></div>` +
      `<p class="foot">${ICON_LOCK}<span>The file goes straight to the bot's machine, not through Telegram.</span></p>`,
    ` data-max="${view.maxBytes}"${view.expiresAt === undefined ? "" : ` data-expires="${view.expiresAt}"`}`,
    UPLOAD_SCRIPT,
  );
}

/** A size as people say it: 2 GB, 64 KB, 1.5 MB. */
function sizeText(bytes: number): string {
  const units = ["bytes", "KB", "MB", "GB", "TB"];
  let n = bytes;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  const shown = i === 0 || n >= 10 || Number.isInteger(n) ? String(Math.round(n)) : n.toFixed(1);
  return `${shown} ${units[i]}`;
}
