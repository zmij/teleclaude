import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { openerPage } from "./app-create.js";
import { buildManifest, manifestPage, resultPage } from "./app-manifest.js";
import { layoutPage, pageHeading, STYLE_SRC } from "./page.js";
import { callbackPage } from "./routes.js";

const BOT = `Evil "<script>" & Co`;
const ESCAPED = "Evil &quot;&lt;script&gt;&quot; &amp; Co - GitHub";

describe("layoutPage", () => {
  it("heads the page with the bot's name, escaped, in the title and the header", () => {
    const html = layoutPage({ botName: BOT, body: "<p>hi</p>" });
    expect(pageHeading("Family Bot")).toBe("Family Bot - GitHub");
    expect(html).not.toContain("<script>");
    expect(html).toContain(`<title>${ESCAPED}</title>`);
    expect(html).toContain(`<span>${ESCAPED}</span>`);
    expect(html).toContain("<p>hi</p>");
  });

  it("inlines its style, whose hash the pages' policy names", () => {
    const html = layoutPage({ botName: "b", body: "" });
    const css = html.match(/<style>(.*?)<\/style>/s)?.[1] ?? "";
    expect(css).toContain("prefers-color-scheme:dark");
    expect(STYLE_SRC).toBe(`'sha256-${createHash("sha256").update(css).digest("base64")}'`);
    expect(html).not.toMatch(/https?:\/\/(?!github)/);
  });
});

describe("the GitHub pages", () => {
  const manifest = buildManifest({
    name: "my-app",
    presets: [],
    redirectUrl: "https://example.com/created",
  });
  const pages: Record<string, string> = {
    manifest: manifestPage(manifest, "https://github.com/settings/apps/new?state=s", "n", BOT).body,
    result: resultPage(
      BOT,
      "Created <x>",
      ["line <y>"],
      { text: "Install", url: "https://x" },
      "ok",
    ).body,
    opener: openerPage("my-app", "https://example.com/new?state=s", "n", BOT).body,
  };

  it.each(Object.keys(pages))("%s has the bot's header and title", (name) => {
    const body = pages[name] as string;
    expect(body).toContain(`<title>${ESCAPED}</title>`);
    expect(body).toContain(`<span>${ESCAPED}</span>`);
    expect(body).not.toContain('"<script>"');
  });

  it("escapes a result page's title and lines", () => {
    expect(pages.result).toContain("Created &lt;x&gt;");
    expect(pages.result).toContain("<p>line &lt;y&gt;</p>");
  });

  it("the sign-in callback page has the bot's header", async () => {
    const page = callbackPage(BOT);
    const answer = (await page.handle({
      app: { mountPath: "/tlc/board/", title: "Board <1>", url: "https://example.com/tlc/board/" },
    } as never)) as { body: string };
    expect(answer.body).toContain(`<title>${ESCAPED}</title>`);
    expect(answer.body).toContain("Board &lt;1&gt;");
  });
});
