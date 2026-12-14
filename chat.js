// A small, self-contained mock chat: one renderer fed by data.
//
// Markup: <ol class="chat" data-chat="<id>"></ol> plus
// <script type="application/json" id="<id>">[ ...messages ]</script>.
// A message: { "from": "me" | "bot", "who"?: "session name", "text": "…",
//   "kind"?: "draft" | "sys" | "typing", "buttons"?: ["Allow", "Deny"] }.
// `code` in backticks renders as <code>. Text is set as text, never as HTML.
// Messages appear one by one; all at once when motion is reduced.
(() => {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const inline = (el, text) => {
    text.split(/(`[^`]+`)/).forEach((part) => {
      if (part.startsWith("`") && part.endsWith("`") && part.length > 1) {
        const c = document.createElement("code");
        c.textContent = part.slice(1, -1);
        el.append(c);
      } else if (part) {
        el.append(part);
      }
    });
  };

  const bubble = (m) => {
    const li = document.createElement("li");
    li.className = [m.from === "me" ? "me" : "bot", m.kind ?? ""].join(" ").trim();
    if (m.kind === "typing") {
      li.setAttribute("aria-hidden", "true");
      for (let i = 0; i < 3; i++) li.append(document.createElement("span"));
      return li;
    }
    if (m.who) {
      const b = document.createElement("b");
      b.textContent = m.who;
      li.append(b);
    }
    inline(li, m.text ?? "");
    if (m.kind === "draft") {
      const caret = document.createElement("span");
      caret.className = "caret";
      caret.setAttribute("aria-hidden", "true");
      li.append(caret);
    }
    if (m.buttons?.length) {
      const row = document.createElement("span");
      row.className = "btns";
      for (const t of m.buttons) {
        const s = document.createElement("span");
        s.textContent = t;
        row.append(s);
      }
      li.append(row);
    }
    return li;
  };

  for (const list of document.querySelectorAll("ol.chat[data-chat]")) {
    const src = document.getElementById(list.dataset.chat);
    if (!src) continue;
    let messages;
    try {
      messages = JSON.parse(src.textContent);
    } catch (e) {
      console.error("chat: bad data in #" + list.dataset.chat, e);
      continue;
    }
    const items = messages.map(bubble);
    list.append(...items);
    if (reduce) continue;
    list.classList.add("animate");
    let i = 0;
    const step = () => {
      if (i < items.length) {
        items[i++].classList.add("on");
        setTimeout(step, i === 1 ? 400 : 1100);
      }
    };
    step();
  }
})();
