/**
 * A GitHub App's manifest, for GitHub's manifest flow (README.md#creating-an-app):
 * the App's name, its permissions from presets, its webhook when the bot has a
 * tunnelled listener, the redirect back to teleclaude, and the sign-in
 * callbacks. The person can still change all of it on GitHub before creating
 * the App.
 */

import { GITHUB_WEBHOOK_PATH } from "../../src/shared/webhooks.js";
import { GITHUB_WEBHOOK_EVENTS } from "./poll.js";

/** A permission level GitHub takes in a manifest. */
export type PermissionLevel = "read" | "write";

/** A preset: what an App made for that use needs. */
export interface PermissionPreset {
  /** One line for help texts. */
  description: string;
  permissions: Record<string, PermissionLevel>;
  /** Adds the bot's Mini Apps' sign-in callbacks (people sign in through the App). */
  signIn?: boolean;
}

/**
 * The presets, by name. Kept as a list to grow: a new use adds an entry here.
 * Several presets combine (each permission at the highest level any asks).
 */
export const PERMISSION_PRESETS: Readonly<Record<string, PermissionPreset>> = {
  sessions: {
    description: "sessions push, open pull requests and work on issues as the App",
    permissions: {
      contents: "write",
      pull_requests: "write",
      issues: "write",
      metadata: "read",
    },
  },
  read: {
    description: "read-only, for Mini Apps' github routes (repository, issues, pulls, commits)",
    permissions: {
      contents: "read",
      pull_requests: "read",
      issues: "read",
      metadata: "read",
    },
  },
  "sign-in": {
    description:
      "people sign in through the App inside Mini Apps (github-user routes) and approve pull requests",
    permissions: { pull_requests: "write", metadata: "read" },
    signIn: true,
  },
};

/** The preset an App gets when none is named. */
export const DEFAULT_PRESET = "sessions";

/** The permission each webhook event needs (GitHub refuses events the App can't read). */
const EVENT_PERMISSION: Readonly<Record<string, string>> = {
  issues: "issues",
  pull_request: "pull_requests",
  release: "contents",
};

/** GitHub's limits: a name of up to 34 characters (the manifest flow's own limit). */
export const MAX_APP_NAME = 34;

export interface ManifestInput {
  /** The App's name on GitHub. */
  name: string;
  /** Preset names, from {@link PERMISSION_PRESETS}. */
  presets: readonly string[];
  /** Where GitHub sends the person back with the code. */
  redirectUrl: string;
  /** The listener's public URL (`apps.public-url`): the webhook goes there. */
  publicUrl?: string;
  /** The sign-in callbacks (`<app url>_tc/github/callback`) of the bot's Mini Apps. */
  callbackUrls?: readonly string[];
  /** The App's home page (GitHub requires one). */
  homepage?: string;
  description?: string;
}

/** A manifest as GitHub's manifest flow takes it (JSON). */
export interface AppManifest {
  name: string;
  url: string;
  description?: string;
  redirect_url: string;
  public: false;
  default_permissions: Record<string, PermissionLevel>;
  default_events?: string[];
  hook_attributes?: { url: string; active: boolean };
  callback_urls?: string[];
  request_oauth_on_install?: false;
}

/** The presets' permissions, combined; a string says which name is unknown. */
export function presetPermissions(
  presets: readonly string[],
): { permissions: Record<string, PermissionLevel>; signIn: boolean } | string {
  const permissions: Record<string, PermissionLevel> = {};
  let signIn = false;
  for (const name of presets) {
    const preset = Object.hasOwn(PERMISSION_PRESETS, name) ? PERMISSION_PRESETS[name] : undefined;
    if (preset === undefined) {
      return `no preset ${JSON.stringify(name)} (${Object.keys(PERMISSION_PRESETS).join(", ")})`;
    }
    for (const [permission, level] of Object.entries(preset.permissions)) {
      if (permissions[permission] !== "write") {
        permissions[permission] = level;
      }
    }
    signIn ||= preset.signIn === true;
  }
  return { permissions, signIn };
}

/** The manifest; throws when a preset is unknown. */
export function buildManifest(input: ManifestInput): AppManifest {
  const combined = presetPermissions(input.presets.length === 0 ? [DEFAULT_PRESET] : input.presets);
  if (typeof combined === "string") {
    throw new Error(combined);
  }
  const { permissions, signIn } = combined;
  const events = GITHUB_WEBHOOK_EVENTS.filter((event) => {
    const needs = EVENT_PERMISSION[event];
    return needs !== undefined && permissions[needs] !== undefined;
  });
  const callbacks = signIn ? [...new Set(input.callbackUrls ?? [])] : [];
  return {
    name: input.name,
    url: input.homepage ?? "https://github.com/zmij/teleclaude",
    ...(input.description !== undefined && { description: input.description }),
    redirect_url: input.redirectUrl,
    // Installable only on the account that owns it: the bot's own App.
    public: false,
    default_permissions: permissions,
    ...(input.publicUrl !== undefined &&
      events.length > 0 && {
        hook_attributes: { url: `${input.publicUrl}${GITHUB_WEBHOOK_PATH}`, active: true },
        default_events: events,
      }),
    ...(callbacks.length > 0 && {
      callback_urls: callbacks.slice(0, 10),
      request_oauth_on_install: false,
    }),
  };
}

/** Where the manifest is posted: the person's account, or an organization's. */
export function manifestFormAction(org: string | undefined, state: string): string {
  const base =
    org === undefined
      ? "https://github.com/settings/apps/new"
      : `https://github.com/organizations/${encodeURIComponent(org)}/settings/apps/new`;
  return `${base}?state=${encodeURIComponent(state)}`;
}

/** The App's install link. */
export function installLink(slug: string): string {
  return `https://github.com/apps/${encodeURIComponent(slug)}/installations/new`;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("'", "&#39;");
}

/**
 * The page that posts the manifest to GitHub: a form submitted at once by a
 * script (with the page's nonce), and by its button where scripts don't run.
 */
export function manifestPage(
  manifest: AppManifest,
  action: string,
  nonce: string,
): { body: string; headers: Record<string, string> } {
  const csp = `default-src 'none'; script-src 'nonce-${nonce}'; form-action https://github.com; base-uri 'none'`;
  // The policy goes in the page too: as a local file it has no headers.
  const body =
    `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">` +
    `<meta http-equiv="Content-Security-Policy" content="${csp}">` +
    `<meta name="referrer" content="no-referrer">` +
    `<title>Create the GitHub App</title></head><body>` +
    `<form id="f" method="post" action="${escapeHtml(action)}">` +
    `<input type="hidden" name="manifest" value="${escapeHtml(JSON.stringify(manifest))}">` +
    `<p>Creating the GitHub App <b>${escapeHtml(manifest.name)}</b> on GitHub…</p>` +
    `<button type="submit">Continue to GitHub</button></form>` +
    `<script nonce="${nonce}">document.getElementById("f").submit();</script>` +
    `</body></html>`;
  return {
    body,
    headers: {
      "content-security-policy": `${csp}; frame-ancestors 'none'`,
      "referrer-policy": "no-referrer",
      "cache-control": "no-store",
    },
  };
}

/** A plain page: what happened, and where to go on. */
export function resultPage(
  title: string,
  lines: readonly string[],
  link?: { text: string; url: string },
): { body: string; headers: Record<string, string> } {
  const body =
    `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">` +
    `<title>${escapeHtml(title)}</title></head><body><h1>${escapeHtml(title)}</h1>` +
    lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("") +
    (link === undefined
      ? ""
      : `<p><a href="${escapeHtml(link.url)}">${escapeHtml(link.text)}</a></p>`) +
    `</body></html>`;
  return {
    body,
    headers: {
      "content-security-policy": "default-src 'none'; base-uri 'none'; frame-ancestors 'none'",
      "referrer-policy": "no-referrer",
      "cache-control": "no-store",
    },
  };
}
