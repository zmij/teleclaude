/**
 * The environment a switchboard is started with: only what it and the tools it
 * runs need. A session's environment carries its own tokens and ids
 * (`CLAUDE_CODE_*` among them); a long-lived switchboard shared by sessions must
 * not hold on to them.
 */

/** Variables passed by name. */
const NAMES = new Set([
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "LANG",
  "LANGUAGE",
  "TZ",
  "TMPDIR",
  // systemd-run reaches the user manager through it.
  "DBUS_SESSION_BUS_ADDRESS",
  "OTEL_SERVICE_NAME",
  "OTEL_RESOURCE_ATTRIBUTES",
  // The network as the user set it up: Telegram, and pip for transcription.
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "ALL_PROXY",
  "http_proxy",
  "https_proxy",
  "no_proxy",
  "all_proxy",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "NODE_EXTRA_CA_CERTS",
  "REQUESTS_CA_BUNDLE",
  // The transcriber's GPU choice.
  "CUDA_VISIBLE_DEVICES",
]);

/** Variables passed by prefix: XDG dirs, locale, teleclaude's own, pip and Hugging Face settings. */
const PREFIXES = ["XDG_", "LC_", "TELECLAUDE_", "PIP_", "HF_"];

/** Never passed, whatever matches above. */
const EXCLUDED = new Set([
  // Set by the switchboard for its own re-launch.
  "TELECLAUDE_DETACHED",
  // A personal access token; models are public.
  "HF_TOKEN",
]);

export function switchboardEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined || EXCLUDED.has(name)) {
      continue;
    }
    if (NAMES.has(name) || PREFIXES.some((prefix) => name.startsWith(prefix))) {
      out[name] = value;
    }
  }
  return out;
}
