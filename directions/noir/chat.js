// Reveals the mock conversation one message at a time; static when motion is reduced.
(() => {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduce) return;
  document.documentElement.classList.add("js");
  const items = [...document.querySelectorAll("#chat li")];
  let i = 0;
  const step = () => {
    if (i < items.length) {
      items[i++].classList.add("on");
      setTimeout(step, i === 1 ? 400 : 1100);
    }
  };
  step();
})();
