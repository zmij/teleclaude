import { describe, expect, it } from "vitest";
import {
  buildManifest,
  installLink,
  manifestFormAction,
  manifestPage,
  presetPermissions,
} from "./app-manifest.js";
import { STYLE_SRC } from "./page.js";

const REDIRECT = "https://example.com/tlc/github/app/created";

describe("buildManifest", () => {
  it("gives the sessions preset by default, with no webhook without a public URL", () => {
    const manifest = buildManifest({ name: "slave", presets: [], redirectUrl: REDIRECT });
    expect(manifest).toEqual({
      name: "slave",
      url: "https://github.com/zmij/teleclaude",
      redirect_url: REDIRECT,
      public: false,
      default_permissions: {
        contents: "write",
        pull_requests: "write",
        issues: "write",
        metadata: "read",
      },
    });
  });

  it("adds the webhook and the events its permissions allow with a public URL", () => {
    const manifest = buildManifest({
      name: "reader",
      presets: ["read"],
      redirectUrl: REDIRECT,
      publicUrl: "https://example.com/tlc",
    });
    expect(manifest.hook_attributes).toEqual({
      // Its own path: its deliveries are verified with its own secret.
      url: "https://example.com/tlc/webhooks/github/reader",
      active: true,
    });
    expect(manifest.default_events).toEqual(["issues", "pull_request", "release"]);
    expect(manifest.default_permissions).toEqual({
      contents: "read",
      pull_requests: "read",
      issues: "read",
      metadata: "read",
    });
  });

  it("combines presets at the highest level, and sign-in adds the callbacks", () => {
    const manifest = buildManifest({
      name: "both",
      presets: ["read", "sign-in"],
      redirectUrl: REDIRECT,
      publicUrl: "https://example.com/tlc",
      callbackUrls: [
        "https://example.com/tlc/board/_tc/github/callback",
        "https://example.com/tlc/board/_tc/github/callback",
      ],
    });
    expect(manifest.default_permissions.pull_requests).toBe("write");
    expect(manifest.default_permissions.contents).toBe("read");
    expect(manifest.callback_urls).toEqual(["https://example.com/tlc/board/_tc/github/callback"]);
    expect(manifest.request_oauth_on_install).toBe(false);
  });

  it("subscribes only to events the App may read", () => {
    const manifest = buildManifest({
      name: "signin",
      presets: ["sign-in"],
      redirectUrl: REDIRECT,
      publicUrl: "https://example.com/tlc",
    });
    expect(manifest.default_events).toEqual(["issues", "pull_request"]);
    expect(manifest.callback_urls).toBeUndefined();
  });

  it("refuses an unknown preset", () => {
    expect(presetPermissions(["admin"])).toMatch(/no preset "admin"/);
    expect(() => buildManifest({ name: "x", presets: ["admin"], redirectUrl: REDIRECT })).toThrow(
      /no preset/,
    );
    expect(presetPermissions(["constructor"])).toMatch(/no preset/);
  });
});

describe("the manifest's form", () => {
  it("posts to the account's or the organization's new-App page, with the state", () => {
    expect(manifestFormAction(undefined, "s1")).toBe(
      "https://github.com/settings/apps/new?state=s1",
    );
    expect(manifestFormAction("acme", "s/2")).toBe(
      "https://github.com/organizations/acme/settings/apps/new?state=s%2F2",
    );
  });

  it("escapes the manifest into the form and posts it only to GitHub", () => {
    const manifest = buildManifest({ name: 'a"<b>', presets: [], redirectUrl: REDIRECT });
    const page = manifestPage(manifest, manifestFormAction(undefined, "s"), "n0nce", "Bot");
    expect(page.body).not.toContain('a"<b>');
    expect(page.body).toContain("&quot;name&quot;:&quot;a\\&quot;&lt;b&gt;&quot;");
    expect(page.body).toContain('<script nonce="n0nce">');
    expect(page.headers["content-security-policy"]).toContain("form-action https://github.com");
    expect(page.body).toContain('http-equiv="Content-Security-Policy"');
    expect(page.headers["content-security-policy"]).toContain(`style-src ${STYLE_SRC}`);
  });

  it("links the App's installation", () => {
    expect(installLink("my-app")).toBe("https://github.com/apps/my-app/installations/new");
  });
});
