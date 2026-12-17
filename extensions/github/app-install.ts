/**
 * Installing a GitHub App the bot just created (docs/design/github-app-form.md#after-the-action):
 * the install link with the account and the repositories picked pre-selected,
 * where GitHub's install URL takes them, and what an installation covers, read
 * from GitHub's answers (`GET /app/installations`, an installation's
 * repositories) or from its `installation` webhook. Everything here reads
 * GitHub's JSON as untrusted input.
 */

/**
 * The App's install link: GitHub's install page, with the owner's account
 * (`suggested_target_id`) and the repositories (`repository_ids[]`) chosen when
 * their ids are known; GitHub ignores what it can't use, and the owner can
 * still change it there.
 */
export function installUrl(
  slug: string,
  targetId?: number,
  repositoryIds: readonly number[] = [],
): string {
  const base = `https://github.com/apps/${encodeURIComponent(slug)}/installations/new`;
  if (targetId === undefined) {
    return base;
  }
  const query = new URLSearchParams({ suggested_target_id: String(targetId) });
  for (const id of repositoryIds) {
    query.append("repository_ids[]", String(id));
  }
  return `${base}/permissions?${query.toString()}`;
}

/** An installation of the App: whose, and which repositories (all of the account's, or these). */
export interface InstallationSeen {
  id: number;
  account: string;
  repos: "all" | string[];
}

/** What the installations cover of the repositories picked. */
export interface InstallState {
  installations: InstallationSeen[];
  /** Picked, and on none of the installations. */
  missing: string[];
  /** The read-only checks of the App (docs/design/github-app-form.md#checking-the-new-app), in order. */
  checks?: AppCheck[];
  /** False when GitHub couldn't list the installations (`installations` is what was known before). */
  listed?: boolean;
}

/** One read-only check of a created App: passed or not, and a line saying what was seen (or GitHub's reason). */
export interface AppCheck {
  ok: boolean;
  line: string;
}

/** An installation from GitHub's JSON (`GET /app/installations`, a webhook's `installation`). */
export function installationOf(value: unknown):
  | (Omit<InstallationSeen, "repos"> & {
      selection: "all" | "selected";
      appId?: number;
    })
  | undefined {
  if (value === null || typeof value !== "object") {
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  const login = (raw.account as { login?: unknown } | null | undefined)?.login;
  if (typeof raw.id !== "number" || typeof login !== "string") {
    return undefined;
  }
  return {
    id: raw.id,
    account: login,
    selection: raw.repository_selection === "all" ? "all" : "selected",
    ...(typeof raw.app_id === "number" && { appId: raw.app_id }),
  };
}

/** `owner/name`s from a list of GitHub's repository objects, lower-case. */
export function repoNames(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((repo) => {
    const name = (repo as { full_name?: unknown } | null)?.full_name;
    return typeof name === "string" ? [name.toLowerCase()] : [];
  });
}

/** The picked repositories that none of the installations covers. */
export function missingFrom(
  picked: readonly string[],
  installations: readonly InstallationSeen[],
): string[] {
  return picked.filter((repo) => {
    const owner = repo.split("/")[0]?.toLowerCase();
    return !installations.some((installation) =>
      installation.repos === "all"
        ? installation.account.toLowerCase() === owner
        : installation.repos.includes(repo.toLowerCase()),
    );
  });
}
