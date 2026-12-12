import { createHash } from "node:crypto";

/**
 * A fake GitHub for sign-in tests (never the real network): the authorize
 * step (`authorize(url)` plays the person tapping Authorize), the token
 * endpoint with PKCE S256 and rotating refresh tokens that refuse reuse,
 * `/user`, a repository's permissions and grant deletion.
 */
export class FakeGithub {
  readonly calls: { method: string; url: string }[] = [];
  readonly revoked: string[] = [];
  /** Answer the token endpoint with this instead (e.g. to fail). */
  tokenFailure: Response | undefined;
  push = true;
  now: () => number;
  #codes = new Map<string, { challenge: string; redirect: string; user: number }>();
  #access = new Map<string, number>();
  #refresh = new Map<string, number>();
  #counter = 0;

  constructor(now: () => number) {
    this.now = now;
  }

  /** The person authorizes: the callback query GitHub would redirect with. */
  authorize(url: string, user = 7001): { code: string; state: string; redirect: string } {
    const parsed = new URL(url);
    if (parsed.origin !== "https://github.com" || parsed.pathname !== "/login/oauth/authorize") {
      throw new Error(`not GitHub's authorize URL: ${url}`);
    }
    const query = parsed.searchParams;
    if (query.get("code_challenge_method") !== "S256") {
      throw new Error("no S256 challenge");
    }
    const code = `code-${++this.#counter}`;
    this.#codes.set(code, {
      challenge: query.get("code_challenge") ?? "",
      redirect: query.get("redirect_uri") ?? "",
      user,
    });
    return { code, state: query.get("state") ?? "", redirect: query.get("redirect_uri") ?? "" };
  }

  /** Every token the fake handed out and still honours. */
  get liveTokens(): string[] {
    return [...this.#access.keys(), ...this.#refresh.keys()];
  }

  readonly fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    this.calls.push({ method, url: url.toString() });
    const auth = new Headers(init?.headers).get("authorization") ?? "";
    if (url.origin === "https://github.com" && url.pathname === "/login/oauth/access_token") {
      if (this.tokenFailure !== undefined) {
        return this.tokenFailure;
      }
      const form = new URLSearchParams(String(init?.body ?? ""));
      if (form.get("client_secret") !== "fake-client-secret") {
        return json({ error: "incorrect_client_credentials" });
      }
      if (form.get("grant_type") === "refresh_token") {
        const token = form.get("refresh_token") ?? "";
        const user = this.#refresh.get(token);
        if (user === undefined) {
          return json({ error: "bad_refresh_token" });
        }
        this.#refresh.delete(token);
        return json(this.#pair(user));
      }
      const code = this.#codes.get(form.get("code") ?? "");
      this.#codes.delete(form.get("code") ?? "");
      const verifier = form.get("code_verifier") ?? "";
      if (
        code === undefined ||
        createHash("sha256").update(verifier).digest("base64url") !== code.challenge ||
        form.get("redirect_uri") !== code.redirect
      ) {
        return json({ error: "bad_verification_code" });
      }
      return json(this.#pair(code.user));
    }
    if (url.origin === "https://api.github.com") {
      if (method === "DELETE" && url.pathname.startsWith("/applications/")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { access_token?: string };
        if (!auth.startsWith("Basic ")) {
          return new Response(null, { status: 401 });
        }
        this.revoked.push(body.access_token ?? "");
        const owner = this.#access.get(body.access_token ?? "");
        for (const map of [this.#access, this.#refresh]) {
          for (const [token, user] of [...map]) {
            if (user === owner) {
              map.delete(token);
            }
          }
        }
        return new Response(null, { status: 204 });
      }
      const user = this.#access.get(auth.replace(/^Bearer /, ""));
      if (user === undefined) {
        return json({ message: "Bad credentials" }, 401);
      }
      if (url.pathname === "/user") {
        return json({
          id: user,
          login: `octo${user}`,
          avatar_url: `https://avatars.example.test/${user}`,
        });
      }
      if (url.pathname === "/repos/zmij/teleclaude") {
        return json({ full_name: "zmij/teleclaude", permissions: { push: this.push } });
      }
    }
    return json({ message: "Not Found" }, 404);
  }) as typeof fetch;

  #pair(user: number): Record<string, unknown> {
    const n = ++this.#counter;
    const access = `ghu_fake_access_${n}`;
    const refresh = `ghr_fake_refresh_${n}`;
    this.#access.set(access, user);
    this.#refresh.set(refresh, user);
    return {
      access_token: access,
      expires_in: 28800,
      refresh_token: refresh,
      refresh_token_expires_in: 15897600,
      token_type: "bearer",
      scope: "",
    };
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}
