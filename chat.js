// A small, self-contained chat component: one renderer fed by data, so real conversations can
// be dropped in later without touching the markup.
//
// Markup: <ol class="chat" data-chat="<id>"></ol> plus
// <script type="application/json" id="<id>">[ ...messages ]</script>.
// Add data-static to the <ol> to show everything at once (no one-by-one reveal).
//
// A message:
// {
//   "from": "me" | "bot" | "peer",      who sent it: you, the bot (a session), another person or bot
//   "who"?: "session name",             the session (or person) it is attributed to
//   "via"?: "@bot",                     which bot carried it, when there are several
//   "text"?: "…",                       `code` in backticks renders as <code>
//   "kind"?: "draft" | "sys" | "typing" | "ask" | "voice" | "topic",
//   "len"?: "0:07",                     a voice note's length (kind: voice; text is its transcript)
//   "buttons"?: ["Allow", "Deny"] or [{ "text": "Go", "owner": true }],  owner: only the owner's press counts
//   "reactions"?: ["👌"],
//   "badge"?: "admin",                  a tag beside the sender's name
//   "tone"?: 0 | 1 | 2,                 colour of the sender's name, to tell senders apart
//   "time"?: "02:33"
// }
// Add data-issues="https://github.com/<owner>/<repo>/issues/" to the <ol> to link #123.
// Multi-line text keeps its line breaks.
// kind "topic" draws a divider naming a forum topic (text is its name).
// Text is set as text, never as HTML. Messages appear one by one and the chat plays again after
// a pause while it stays in view; all at once when motion is reduced or the list is static.
(() => {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const HOLD = 6000; // how long a played chat stays whole before it plays again
  const CLEAR = 700; // the pause between clearing it and the first message

  // `code` becomes <code>; with an issue base, #123 becomes a link to that issue.
  let issueBase = "";
  const inline = (el, text) => {
    for (const part of text.split(/(`[^`]+`|#\d+\b)/)) {
      if (part.startsWith("`") && part.endsWith("`") && part.length > 1) {
        const c = document.createElement("code");
        c.textContent = part.slice(1, -1);
        el.append(c);
      } else if (issueBase && /^#\d+$/.test(part)) {
        const a = document.createElement("a");
        a.href = issueBase + part.slice(1);
        a.textContent = part;
        el.append(a);
      } else if (part) {
        el.append(part);
      }
    }
  };

  const span = (cls, text) => {
    const s = document.createElement("span");
    s.className = cls;
    if (text !== undefined) s.textContent = text;
    return s;
  };

  const bubble = (m) => {
    const li = document.createElement("li");
    const side = m.from === "me" ? "me" : m.from === "peer" ? "peer" : "bot";
    li.className = [side, m.kind ?? ""].join(" ").trim();
    if (m.kind === "typing") {
      li.setAttribute("aria-hidden", "true");
      for (let i = 0; i < 3; i++) li.append(document.createElement("span"));
      return li;
    }
    if (m.kind === "topic") {
      li.className = "topic";
      li.append(span("t", `# ${m.text ?? ""}`));
      return li;
    }
    if (m.who || m.via || m.badge) {
      const b = document.createElement("b");
      if (m.tone !== undefined) b.className = `tone${m.tone}`;
      b.append(m.who ?? "");
      if (m.via) b.append(span("via", ` via ${m.via}`));
      if (m.badge) b.append(span("badge", m.badge));
      li.append(b);
    }
    if (m.kind === "voice") {
      const v = span("wave");
      v.setAttribute("aria-hidden", "true");
      for (let i = 0; i < 14; i++) v.append(document.createElement("i"));
      li.append(span("play", "▶"), v, span("len", m.len ?? ""));
      if (m.text) {
        const t = span("transcript");
        inline(t, m.text);
        li.append(t);
      }
    } else {
      inline(li, m.text ?? "");
    }
    if (m.kind === "draft") {
      const caret = span("caret");
      caret.setAttribute("aria-hidden", "true");
      li.append(caret);
    }
    if (m.buttons?.length) {
      const row = span("btns");
      for (const raw of m.buttons) {
        const btn = typeof raw === "string" ? { text: raw } : raw;
        const s = span(btn.owner ? "owner" : "", btn.text);
        if (btn.owner) s.title = "only the owner's press counts";
        row.append(s);
      }
      li.append(row);
    }
    if (m.reactions?.length) li.append(span("react", m.reactions.join(" ")));
    if (m.time) li.append(span("time", m.time));
    return li;
  };

  for (const list of document.querySelectorAll("ol.chat[data-chat]")) {
    const src = document.getElementById(list.dataset.chat);
    if (!src) continue;
    let messages;
    try {
      messages = JSON.parse(src.textContent);
    } catch (e) {
      console.error(`chat: bad data in #${list.dataset.chat}`, e);
      continue;
    }
    issueBase = list.dataset.issues ?? "";
    const items = messages.map(bubble);
    list.append(...items);
    if (reduce || "static" in list.dataset) continue;
    list.classList.add("animate");
    // Reveal when the chat scrolls into view, not all at page load; once it has played, hold it
    // for a while, clear it and play it again, for as long as it stays in view.
    let visible = false;
    let timer = 0;
    const later = (fn, ms) => {
      timer = setTimeout(fn, ms);
    };
    const play = () => {
      let i = 0;
      const step = () => {
        if (i < items.length) {
          items[i++].classList.add("on");
          later(step, i === 1 ? 300 : 900);
        } else {
          later(restart, HOLD);
        }
      };
      step();
    };
    const restart = () => {
      timer = 0;
      if (!visible) return; // plays again when it comes back into view
      for (const item of items) item.classList.remove("on");
      later(play, CLEAR);
    };
    if ("IntersectionObserver" in window) {
      let started = false;
      const io = new IntersectionObserver(
        (entries) => {
          visible = entries.some((e) => e.isIntersecting);
          if (visible && !started) {
            started = true;
            play();
          } else if (visible && timer === 0) {
            restart();
          }
        },
        { threshold: 0.25 },
      );
      io.observe(list);
    } else {
      visible = true;
      play();
    }
  }
})();
