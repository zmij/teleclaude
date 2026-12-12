#!/usr/bin/env node
// Prints a short-lived installation token of a GitHub App, limited to one repository and to
// read-only permissions, for teleclaude's `github.token-command` (see docs/apps.md, "GitHub
// routes"). No dependencies; Node 22 or later.
//
//   node github-app-token.mjs <app-id> <private-key.pem> <owner/name> [--permissions=a,b,...]
//
// --permissions lists the repository permissions to ask for, each read-only; default
// metadata,issues,pull_requests (add contents if the app has it and a route reads files).
// The token goes to stdout and nothing else does; errors go to stderr and never carry the key,
// the signed request or a token.
import { createPrivateKey, createSign } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_PERMISSIONS = ["metadata", "issues", "pull_requests"];
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const PERMISSION = /^[a-z_]+$/;
const API = "https://api.github.com";

export class TokenError extends Error {}

/** `~/x` → the home folder's `x`; other paths resolve against the working folder. */
export function expandHome(file) {
  return file === "~" || file.startsWith("~/")
    ? path.join(homedir(), file.slice(1))
    : path.resolve(file);
}

/** Reads the PEM key, refusing one that people other than its owner may read. */
export function readPrivateKey(file, { stat = statSync, read = readFileSync } = {}) {
  let info;
  try {
    info = stat(file);
  } catch {
    throw new TokenError(`cannot read the private key file ${file}`);
  }
  if (!info.isFile()) {
    throw new TokenError(`${file} is not a file`);
  }
  if ((info.mode & 0o077) !== 0) {
    throw new TokenError(`${file} may be read by others; chmod 600 it`);
  }
  try {
    return createPrivateKey(read(file));
  } catch {
    throw new TokenError(`${file} is not a PEM private key`);
  }
}

/** The app's JSON Web Token: valid ten minutes, back-dated a minute for clock drift. */
export function appJwt(appId, key, now = Date.now()) {
  const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const seconds = Math.floor(now / 1000);
  const unsigned = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({
    iat: seconds - 60,
    exp: seconds + 540,
    iss: appId,
  })}`;
  return `${unsigned}.${createSign("RSA-SHA256").update(unsigned).sign(key, "base64url")}`;
}

/**
 * Asks GitHub for an installation token of the app installed on `repo`, narrowed to that
 * repository and to read access of `permissions`.
 */
export async function installationToken({
  appId,
  key,
  repo,
  permissions = DEFAULT_PERMISSIONS,
  fetch = globalThis.fetch,
  now = Date.now(),
}) {
  if (!/^\d+$/.test(String(appId))) {
    throw new TokenError("the app id must be the GitHub App's numeric id");
  }
  if (!REPO.test(repo)) {
    throw new TokenError(`${JSON.stringify(repo)} is not owner/name`);
  }
  if (permissions.length === 0 || permissions.some((p) => !PERMISSION.test(p))) {
    throw new TokenError("permissions must be names such as metadata,issues,pull_requests");
  }
  const jwt = appJwt(String(appId), key, now);
  const call = async (url, init = {}) => {
    let response;
    try {
      response = await fetch(`${API}${url}`, {
        ...init,
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${jwt}`,
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "teleclaude-github-app-token",
          ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
        },
      });
    } catch (error) {
      throw new TokenError(
        `cannot reach GitHub: ${error instanceof Error ? error.message : error}`,
      );
    }
    if (!response.ok) {
      throw new TokenError(explain(response.status, url, repo));
    }
    return response.json();
  };
  const installation = await call(`/repos/${repo}/installation`);
  const answer = await call(`/app/installations/${installation.id}/access_tokens`, {
    method: "POST",
    body: JSON.stringify({
      repositories: [repo.split("/")[1]],
      permissions: Object.fromEntries(permissions.map((p) => [p, "read"])),
    }),
  });
  if (typeof answer.token !== "string" || answer.token === "") {
    throw new TokenError("GitHub answered without a token");
  }
  return answer.token;
}

function explain(status, url, repo) {
  if (url.endsWith("/installation")) {
    if (status === 404) {
      return `the app is not installed on ${repo} (GitHub answered 404): install it there`;
    }
    if (status === 401) {
      return "GitHub refused the app's signature (401): check the app id, the key and the clock";
    }
  }
  if (status === 422) {
    return "GitHub refused the permissions (422): ask only for permissions the app has";
  }
  return `GitHub answered ${status} on ${url.replace(/\/\d+\//, "/<id>/")}`;
}

/** The command line: parses arguments, prints the token or an error, and sets the exit code. */
export async function main(
  argv,
  { fetch = globalThis.fetch, out = process.stdout, err = process.stderr } = {},
) {
  const flags = argv.filter((arg) => arg.startsWith("--"));
  const args = argv.filter((arg) => !arg.startsWith("--"));
  let permissions = DEFAULT_PERMISSIONS;
  for (const flag of flags) {
    if (flag.startsWith("--permissions=")) {
      permissions = flag.slice("--permissions=".length).split(",").filter(Boolean);
    } else {
      err.write(`unknown option ${flag}\n`);
      return 2;
    }
  }
  if (args.length !== 3) {
    err.write(
      "usage: github-app-token.mjs <app-id> <private-key.pem> <owner/name> [--permissions=a,b]\n",
    );
    return 2;
  }
  const [appId, keyFile, repo] = args;
  try {
    const key = readPrivateKey(expandHome(keyFile));
    const token = await installationToken({ appId, key, repo, permissions, fetch });
    out.write(`${token}\n`);
    return 0;
  } catch (error) {
    if (error instanceof TokenError) {
      err.write(`github-app-token: ${error.message}\n`);
      return 1;
    }
    throw error;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
