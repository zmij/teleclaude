import { createPublicKey, createVerify, generateKeyPairSync } from "node:crypto";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  appJwt,
  installationToken,
  main,
  readPrivateKey,
  TokenError,
} from "../scripts/github-app-token.mjs";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = privateKey.export({ type: "pkcs8", format: "pem" }) as string;
const FAKE_TOKEN = "ghs_fake_installation_token";

interface Call {
  url: string;
  method: string;
  body: unknown;
  auth: string | undefined;
}

function fakeGithub(answers: Record<string, { status: number; body: unknown }>): {
  fetch: typeof fetch;
  calls: Call[];
} {
  const calls: Call[] = [];
  const fake = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input).replace("https://api.github.com", "");
    const headers = new Headers(init?.headers);
    calls.push({
      url,
      method: init?.method ?? "GET",
      body: init?.body === undefined ? undefined : JSON.parse(String(init.body)),
      auth: headers.get("authorization") ?? undefined,
    });
    const answer = answers[url] ?? { status: 404, body: { message: "Not Found" } };
    return new Response(JSON.stringify(answer.body), { status: answer.status });
  };
  return { fetch: fake as typeof fetch, calls };
}

const OK = {
  "/repos/zmij/teleclaude/installation": { status: 200, body: { id: 42 } },
  "/app/installations/42/access_tokens": { status: 201, body: { token: FAKE_TOKEN } },
};

const dirs: string[] = [];
function keyFile(mode: number): string {
  const dir = mkdtempSync(path.join(tmpdir(), "gh-app-token-"));
  dirs.push(dir);
  const file = path.join(dir, "app.pem");
  writeFileSync(file, pem);
  chmodSync(file, mode);
  return file;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("appJwt", () => {
  it("signs RS256 with the app id as issuer, back-dated and short-lived", () => {
    const now = 1_700_000_000_000;
    const jwt = appJwt("6177466", privateKey, now);
    const [header, payload, signature] = jwt.split(".") as [string, string, string];
    expect(JSON.parse(Buffer.from(header, "base64url").toString())).toEqual({
      alg: "RS256",
      typ: "JWT",
    });
    expect(JSON.parse(Buffer.from(payload, "base64url").toString())).toEqual({
      iat: 1_700_000_000 - 60,
      exp: 1_700_000_000 + 540,
      iss: "6177466",
    });
    const ok = createVerify("RSA-SHA256")
      .update(`${header}.${payload}`)
      .verify(createPublicKey(privateKey), signature, "base64url");
    expect(ok).toBe(true);
  });
});

describe("installationToken", () => {
  it("asks for a token narrowed to the repository, with the installation's permissions", async () => {
    const github = fakeGithub(OK);
    const token = await installationToken({
      appId: "6177466",
      key: privateKey,
      repo: "zmij/teleclaude",
      fetch: github.fetch,
    });
    expect(token).toBe(FAKE_TOKEN);
    expect(github.calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "GET /repos/zmij/teleclaude/installation",
      "POST /app/installations/42/access_tokens",
    ]);
    // No permissions field: the token has every permission the installation grants, write too.
    expect(github.calls[1]?.body).toEqual({ repositories: ["teleclaude"] });
    expect(github.calls[0]?.auth).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
  });

  it("narrows the permissions when asked: a bare name reads, :write writes", async () => {
    const github = fakeGithub(OK);
    await installationToken({
      appId: 1,
      key: privateKey,
      repo: "zmij/teleclaude",
      permissions: ["metadata", "contents:write", "pull_requests:write", "issues:read"],
      fetch: github.fetch,
    });
    expect(github.calls[1]?.body).toEqual({
      repositories: ["teleclaude"],
      permissions: {
        metadata: "read",
        contents: "write",
        pull_requests: "write",
        issues: "read",
      },
    });
  });

  it("says the app is not installed when GitHub answers 404", async () => {
    const github = fakeGithub({});
    await expect(
      installationToken({
        appId: 1,
        key: privateKey,
        repo: "zmij/teleclaude",
        fetch: github.fetch,
      }),
    ).rejects.toThrow(/not installed on zmij\/teleclaude/);
  });

  it("refuses bad input before calling GitHub", async () => {
    const github = fakeGithub(OK);
    const call = (options: Partial<Parameters<typeof installationToken>[0]>) =>
      installationToken({
        appId: 1,
        key: privateKey,
        repo: "zmij/teleclaude",
        fetch: github.fetch,
        ...options,
      });
    await expect(call({ appId: "app" })).rejects.toBeInstanceOf(TokenError);
    await expect(call({ repo: "teleclaude" })).rejects.toBeInstanceOf(TokenError);
    await expect(call({ permissions: ["pull_requests:admin"] })).rejects.toBeInstanceOf(TokenError);
    await expect(call({ permissions: ["Contents"] })).rejects.toBeInstanceOf(TokenError);
    await expect(call({ permissions: [] })).rejects.toBeInstanceOf(TokenError);
    expect(github.calls).toEqual([]);
  });
});

describe("readPrivateKey", () => {
  it("reads a key only its owner may read", () => {
    expect(readPrivateKey(keyFile(0o600)).type).toBe("private");
  });

  it("refuses a key others may read", () => {
    expect(() => readPrivateKey(keyFile(0o644))).toThrow(/chmod 600/);
  });

  it("refuses a missing file without showing its contents", () => {
    expect(() => readPrivateKey("/nonexistent/app.pem")).toThrow(/cannot read/);
  });
});

describe("main", () => {
  function io() {
    let out = "";
    let err = "";
    return {
      out: { write: (text: string) => (out += text) },
      err: { write: (text: string) => (err += text) },
      get stdout() {
        return out;
      },
      get stderr() {
        return err;
      },
    };
  }

  it("prints only the token", async () => {
    const streams = io();
    const code = await main(["6177466", keyFile(0o600), "zmij/teleclaude"], {
      fetch: fakeGithub(OK).fetch,
      out: streams.out,
      err: streams.err,
    });
    expect(code).toBe(0);
    expect(streams.stdout).toBe(`${FAKE_TOKEN}\n`);
    expect(streams.stderr).toBe("");
  });

  it("reports errors on stderr without the key or a token", async () => {
    const streams = io();
    const code = await main(["6177466", keyFile(0o600), "zmij/teleclaude"], {
      fetch: fakeGithub({}).fetch,
      out: streams.out,
      err: streams.err,
    });
    expect(code).toBe(1);
    expect(streams.stdout).toBe("");
    expect(streams.stderr).toMatch(/not installed/);
    expect(streams.stderr).not.toContain("PRIVATE KEY");
  });

  it("prints usage for wrong arguments", async () => {
    const streams = io();
    expect(await main(["1"], { out: streams.out, err: streams.err })).toBe(2);
    expect(streams.stderr).toMatch(/usage/);
  });
});
