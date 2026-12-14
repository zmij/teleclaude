// The footer shows the latest released version, read from the release branch's plugin
// manifest; the version written in the page stays if the fetch fails.
(() => {
  const el = document.getElementById("version");
  if (!el) return;
  fetch("https://raw.githubusercontent.com/zmij/teleclaude/release/.claude-plugin/plugin.json")
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .then((manifest) => {
      if (typeof manifest.version === "string" && /^\d+\.\d+\.\d+$/.test(manifest.version)) {
        el.textContent = manifest.version;
      }
    })
    .catch(() => {});
})();
