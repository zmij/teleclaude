// The complete story stays readable without JavaScript.
(() => {
  const acts = [...document.querySelectorAll("section.act")];
  const revealed = new Set();
  const toggles = acts.map((act, i) => {
    const label = act.querySelector(".act-k");
    const link = document.createElement("a");
    link.href = "#" + act.id;
    const name = label.firstChild.textContent.trim().replace(/^act (.+)$/i,
      (_, number) => "Act " + number.toUpperCase()).replace(/^interlude$/i, "Interlude");
    link.title = "Link to " + name;
    link.textContent = name;
    label.firstChild.replaceWith(link); // Leave release badges as separate links.

    const heading = act.querySelector(".act-h");
    const button = document.createElement("button");
    button.type = "button";
    button.append(...heading.childNodes);
    heading.append(button);

    const body = document.createElement("div");
    body.id = act.id + "-body";
    while (heading.nextSibling) body.append(heading.nextSibling);
    act.append(body);
    button.setAttribute("aria-controls", body.id);
    function expand(open) {
      body.hidden = !open;
      button.setAttribute("aria-expanded", String(open));
      act.classList.toggle("compact", !open);
    }
    expand(i === 0 || i === acts.length - 1);
    button.addEventListener("click", () => {
      revealed.add(act);
      expand(body.hidden);
    });
    return { button, expand, name };
  });

  function divider(start, end) {
    const first = toggles[start].name;
    const last = toggles[end].name;
    const range = first.startsWith("Act ") && last.startsWith("Act ")
      ? "Acts " + first.slice(4) + "–" + last.slice(4)
      : first + " – " + last;
    const more = document.createElement("button");
    more.type = "button";
    more.className = "act-range";
    more.textContent = "··· " + range + " ···";
    more.setAttribute("aria-label", "Show " + range);
    more.addEventListener("click", () => {
      for (const act of acts.slice(start, end + 1)) {
        revealed.add(act);
        act.hidden = false;
      }
      more.remove();
      toggles[start].button.focus({ preventScroll: true });
    });
    acts[start].before(more);
  }

  function layout(target) {
    const index = acts.indexOf(target);
    if (index !== -1) toggles[index].expand(true);
    document.querySelectorAll(".act-range").forEach(el => el.remove());
    // Keep the opening, the latest three and the neighbours of a deep link.
    let start = 0;
    acts.forEach((act, i) => {
      const nearby = index > 0 && Math.abs(i - index) <= 1;
      act.hidden = i > 0 && i < acts.length - 3 && !nearby && !revealed.has(act);
      if (i > 0 && i < acts.length - 1 && i !== index && !revealed.has(act)) {
        toggles[i].expand(false);
      }
      if (act.hidden) return;
      if (i - start === 1) acts[start].hidden = false;
      if (i - start > 1) divider(start, i - 1);
      start = i + 1;
    });
  }

  const current = () => document.getElementById(location.hash.slice(1));
  layout(current());
  window.addEventListener("hashchange", () => {
    const target = current();
    if (!acts.includes(target)) return;
    layout(target);
    target.scrollIntoView();
    target.querySelector("button").focus({ preventScroll: true });
  });
  // Following the same fragment again won't fire hashchange.
  document.addEventListener("click", event => {
    const link = event.target.closest("a");
    if (link && link.href === location.href && acts.includes(current()) &&
        !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
      layout(current());
    }
  });
})();
