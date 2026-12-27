/**
 * `/github_app` as a pre-filled form (docs/design/github-app-form.md), on the
 * switchboard's form engine as `/spawn` is: the fields (name, owner, purpose,
 * "For", repositories, webhook, sign-in apps, mode), the name check, the
 * arguments, and the progress after the action (waiting for GitHub, created,
 * installed, restart). The manifest flow itself is AppCreator's (app-create.ts),
 * whose secret handling this never sees: the form shows names, ids, paths and
 * links only. Names people wrote (roles, Mini Apps) are escaped when shown.
 */

import {
  escapeHtml as esc,
  type FormButton,
  type FormContext,
  type FormDefinition,
  type FormField,
  type FormLive,
  type FormView,
  pagedRows,
  pageOf,
  pager,
  type TypedField,
  type ViewRef,
} from "../../src/extension-sdk/index.js";
import { GITHUB_REPO } from "./access.js";
import {
  APP_MODES,
  type AppCreator,
  type AppMode,
  type CreatedSummary,
  CreateRefusal,
  type FlowState,
  type Started,
} from "./app-create.js";
import { describeTarget, type ExistingApps, type ExistingTarget } from "./app-existing.js";
import { DEFAULT_PRESET, PERMISSION_PRESETS } from "./app-manifest.js";
import { type NameCheck, nameFormProblem, suggestNames } from "./app-name.js";
import type { AppBinding, BotSetup } from "./config-edit.js";

/** What the form needs from the extension. */
/** The ways to create an App, as the form names and explains them. */
const MODE_LABELS: Readonly<Record<AppMode, { button: string; label: string; about: string }>> = {
  exposed: {
    button: "Through the bot",
    label: "through the bot",
    about:
      "the bot opens GitHub's page for you; GitHub sends the new App back to the bot's public URL, and the bot saves its key itself.",
  },
  local: {
    button: "Browser on its machine",
    label: "in a browser on the bot's machine",
    about:
      "for when you sit at the machine the bot runs on: a browser there opens GitHub's page, and GitHub comes back to it.",
  },
  manual: {
    button: "By hand",
    label: "by hand",
    about:
      "the bot gives you a form file; you create the App on GitHub with it and send the bot the App's key file.",
  },
};

export interface AppFormDeps {
  /** The bot's name: the default App name starts with it. */
  bot: string;
  creator: Pick<
    AppCreator,
    "start" | "cancel" | "checkInstallation" | "modeFor" | "modeProblem" | "hasPublicUrl"
  >;
  /** The bot's setup as its config files have it; undefined: no section to write (a managed bot). */
  setup: () => Promise<BotSetup | undefined>;
  /** The whole name check (the form, the config, GitHub), for the account that will own it. */
  checkName: (name: string, owner: string | undefined) => Promise<NameCheck>;
  /** The owner's GitHub login, when they signed in to GitHub through the bot. */
  ownerLogin: () => string | undefined;
  /** The organizations the owner's sign-in may read (none without one). */
  ownerOrgs: () => Promise<string[]>;
  /** Whether a login is an organization, as GitHub says (undefined: couldn't ask). */
  isOrganization: (login: string) => Promise<boolean | undefined>;
  /** The bot's Mini Apps, for sign-in callbacks. */
  miniApps: () => { id: string; title: string }[];
  /** Using an App that already exists (app-existing.ts); none: the form only creates. */
  existing?: Pick<ExistingApps, "resolve" | "sendLink">;
}

/** "For" as `for:<role>` or the tool's `for` names it: a role, defined or new. */
export interface ForSpec {
  role: string;
}

/** A role's name, as `roles:` writes it. */
export const ROLE_NAME = /^[a-z][a-z0-9-]{0,31}$/;

/** What `/github_app <args>` gives the form. */
export interface AppPrefill {
  name?: string;
  presets?: string[];
  org?: string;
  mode?: AppMode;
  signInApps?: string[];
  for?: ForSpec;
  repos?: string[];
  /** `use:<name|link|id>`: an existing App to use instead (the form opens on it). */
  use?: string;
  /** What couldn't be taken, for the owner. */
  notes: string[];
}

/** The form's input: a bare `/github_app`, or its arguments. */
export interface AppFormInput {
  prefill?: AppPrefill;
}

/** The form's own check state of the name: the check's, or GitHub's refusal after it. */
type NameState = NameCheck | { status: "late"; reason: string };

export interface AppFormState {
  name?: string;
  /** Typed or given: a change of "For" doesn't replace it. */
  nameGiven?: boolean;
  nameState?: NameState;
  /** The account that will own it: the owner's own, or an organization. */
  owner: { kind: "me" } | { kind: "org"; org: string };
  /** The owner's GitHub login: their sign-in's, or typed. */
  login?: string;
  presets: string[];
  target: AppBinding;
  /** The repositories picked, lower-case. */
  repos: string[];
  /** Configured repositories the owner chose to remove from the config. */
  remove: string[];
  /** Repositories typed in, offered beside the configured ones. */
  typedRepos: string[];
  webhook: boolean;
  signInApps: string[];
  mode: AppMode;
  setup: BotSetup;
  /** The flow the action started, and where it is. */
  flow?: Started;
  flowState?: FlowState;
  /** Why the installation couldn't be checked. */
  installError?: string;
  /** An existing App to use instead (looked up on GitHub), until it is confirmed. */
  existing?: ExistingTarget;
}

const head = (title: string): string => `🐙 <b>${title}</b>`;
const code = (text: string): string => `<code>${esc(text)}</code>`;
const PRESETS = Object.keys(PERMISSION_PRESETS);

/** "For" in words. */
function targetLabel(state: AppFormState, target: AppBinding = state.target): string {
  if (target.kind === "bot") {
    return "the bot";
  }
  return `the role ${esc(target.role)}${target.create === true ? " (new)" : ""}`;
}

/** The repositories "For" starts with: the bot's (a role's sessions get tokens for the bot's). */
export function defaultRepos(setup: BotSetup, _target: AppBinding): string[] {
  return [...setup.repos];
}

/** The repositories configured: unticking one asks before it leaves the config. */
function configuredRepos(setup: BotSetup): string[] {
  return [...setup.repos];
}

/** The default name for "For". */
function suggestionsFor(deps: AppFormDeps, state: AppFormState): string[] {
  const target = state.target;
  return suggestNames(
    deps.bot,
    target.kind === "role" ? { role: target.role } : {},
    state.setup.apps,
  );
}

/** The account GitHub will make it for: an org's name, the owner's login, or undefined (not known). */
export function expectedAccount(state: AppFormState): string | undefined {
  return state.owner.kind === "org" ? state.owner.org : state.login;
}

/** The sentence said before the jump to GitHub. */
function signedInAs(state: AppFormState): string {
  if (state.owner.kind === "org") {
    return `GitHub will ask you to be signed in as an admin of ${code(state.owner.org)}.`;
  }
  return state.login === undefined
    ? "GitHub will ask you to be signed in as the account that will own the App (your own)."
    : `GitHub will ask you to be signed in as ${code(state.login)}.`;
}

/** "For" from its spec (a role's name): the binding (a new role when the bot has none so named), or why not. */
export function resolveFor(setup: BotSetup, spec: ForSpec): AppBinding | string {
  const role = spec.role.trim();
  if (role === "generic") {
    return "generic means no role: pick a role, or the bot";
  }
  if (!ROLE_NAME.test(role)) {
    return `${role.slice(0, 40)} isn't a role's name (lower-case letters, digits and dashes, from a letter, up to 32)`;
  }
  const defined = role === "front-desk" || setup.roles.some((entry) => entry.name === role);
  return { kind: "role", role, ...(!defined && { create: true }) };
}

/**
 * `/github_app <name> [preset ...] [org:<org>] [mode:<mode>] [apps:<id>,...]
 * [for:<role>] [repo:<owner/name> ...]` (untrusted text): what
 * each word fills in, with a note for each the owner must look at.
 */
export function parseAppCommand(args: string): AppPrefill | undefined {
  const words = args
    .trim()
    .split(/\s+/)
    .filter((word) => word !== "");
  if (words.length === 0) {
    return undefined;
  }
  const prefill: AppPrefill = { notes: [] };
  const [first, ...rest] = words;
  const all = first?.includes(":") ? words : rest;
  if (first !== undefined && !first.includes(":")) {
    prefill.name = first;
  }
  const presets: string[] = [];
  const repos: string[] = [];
  for (const word of all) {
    const colon = word.indexOf(":");
    const key = colon === -1 ? "" : word.slice(0, colon);
    const value = word.slice(colon + 1);
    const shown = word.slice(0, 60);
    if (colon === -1) {
      if (PRESETS.includes(word)) {
        presets.push(word);
      } else {
        prefill.notes.push(`${shown} isn't a purpose (${PRESETS.join(", ")}).`);
      }
    } else if (key === "org") {
      if (/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(value)) {
        prefill.org = value;
      } else {
        prefill.notes.push(`${shown}: not an organization's login.`);
      }
    } else if (key === "mode") {
      if ((APP_MODES as readonly string[]).includes(value)) {
        prefill.mode = value as AppMode;
      } else {
        prefill.notes.push(`mode is one of ${APP_MODES.join(", ")}.`);
      }
    } else if (key === "apps") {
      prefill.signInApps = value.split(",").filter((id) => id !== "");
    } else if (key === "for") {
      if (!ROLE_NAME.test(value) || value === "generic") {
        prefill.notes.push(`${shown}: for:<role>, a role's name (an existing one or a new one).`);
      } else {
        prefill.for = { role: value };
      }
    } else if (key === "use") {
      prefill.use = value;
    } else if (key === "repo") {
      if (GITHUB_REPO.test(value)) {
        repos.push(value.toLowerCase());
      } else {
        prefill.notes.push(`${shown}: a repository is owner/name.`);
      }
    } else {
      prefill.notes.push(`Unknown ${key.slice(0, 20)}: (org:, mode:, apps:, for:, repo:, use:).`);
    }
  }
  if (presets.length > 0) {
    prefill.presets = [...new Set(presets)];
  }
  if (repos.length > 0) {
    prefill.repos = [...new Set(repos)];
  }
  return prefill;
}

/** The form's definition. */
export function appForm(deps: AppFormDeps): FormDefinition<AppFormState, AppFormInput> {
  /** Checks a name for the form's state: the check, kept on the state. */
  const check = async (state: AppFormState, name: string): Promise<NameCheck> => {
    const result = await deps.checkName(name, expectedAccount(state));
    state.name = name;
    state.nameState = result;
    return result;
  };

  /** "For" changed: its repositories, and (unless one was given) its name. */
  const retarget = async (state: AppFormState, target: AppBinding): Promise<void> => {
    state.target = target;
    state.repos = defaultRepos(state.setup, target);
    state.remove = [];
    if (state.nameGiven !== true) {
      const name = suggestionsFor(deps, state)[0];
      if (name !== undefined) {
        await check(state, name);
      }
    }
  };

  const typedName: TypedField<AppFormState> = {
    ask: "The App's name: lower-case letters, digits and single dashes, up to 34 (GitHub's limit). It must be free on GitHub.",
    placeholder: "my-bot-sessions",
    take: async (text, ctx) => {
      const name = text.trim();
      const problem = nameFormProblem(name);
      if (problem !== undefined) {
        return problem;
      }
      const result = await check(ctx.state, name);
      if (result.status === "taken") {
        return `${result.reason} Pick another.`;
      }
      ctx.state.nameGiven = true;
      if (result.status === "unknown") {
        ctx.note(
          `Couldn't check ${name} on GitHub (${result.reason}): it may still be taken there.`,
        );
      }
      return undefined;
    },
  };

  const typedLogin: TypedField<AppFormState> = {
    ask: "Your GitHub login: the account that will own the App, as GitHub will expect you to be signed in.",
    placeholder: "octocat",
    take: (text, ctx) => {
      const login = text.trim();
      if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(login)) {
        return "That isn't a GitHub login.";
      }
      ctx.state.login = login;
      ctx.state.owner = { kind: "me" };
      return undefined;
    },
  };

  const typedOrg: TypedField<AppFormState> = {
    ask: "The organization that will own the App (its login). You must be an admin of it.",
    placeholder: "my-org",
    take: async (text, ctx) => {
      const org = text.trim();
      if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(org)) {
        return "That isn't an organization's login.";
      }
      if ((await deps.isOrganization(org)) === false) {
        return `${org} is a user's account, not an organization.`;
      }
      ctx.state.owner = { kind: "org", org };
      return undefined;
    },
  };

  const typedRepo: TypedField<AppFormState> = {
    ask: "A repository to install the App on: owner/name.",
    placeholder: "owner/name",
    take: (text, ctx) => {
      const repo = text.trim().toLowerCase();
      if (!GITHUB_REPO.test(repo)) {
        return "A repository is owner/name.";
      }
      const state = ctx.state;
      state.typedRepos = [...new Set([...state.typedRepos, repo])];
      state.repos = [...new Set([...state.repos, repo])];
      state.remove = state.remove.filter((entry) => entry !== repo);
      return undefined;
    },
  };

  const typedRole: TypedField<AppFormState> = {
    ask: "A role's name: lower-case letters, digits and dashes, from a letter (up to 32). A role the bot doesn't define yet is added to roles: with dispatch: first-available.",
    placeholder: "role",
    take: async (text, ctx) => {
      const resolved = resolveFor(ctx.state.setup, { role: text.trim() });
      if (typeof resolved === "string") {
        return resolved;
      }
      await retarget(ctx.state, resolved);
      ctx.home();
      return undefined;
    },
  };

  const typedExisting: TypedField<AppFormState> = {
    ask: "The existing App: its name, a link to it (`github.com/apps/...`, or its settings page) or its numeric ID (on the App's page, under About; for a private App).",
    placeholder: "github.com/apps/my-app",
    stay: true,
    take: async (text, ctx) => {
      const existing = deps.existing;
      if (existing === undefined) {
        return "This bot can't use an existing App from here.";
      }
      try {
        ctx.state.existing = await existing.resolve(text);
      } catch (error) {
        return (error as Error).message;
      }
      return undefined;
    },
  };

  const nameLine = (state: AppFormState): string => {
    const name = state.name === undefined ? "<i>not set</i>" : code(state.name);
    const status = state.nameState;
    const mark =
      status === undefined || state.name === undefined
        ? ""
        : status.status === "free"
          ? " ✅"
          : status.status === "unknown"
            ? ` ⚠️ couldn't check on GitHub (${esc(status.reason)})`
            : status.status === "late"
              ? ` ❌ taken on GitHub (${esc(status.reason)})`
              : ` ❌ ${esc(status.reason)}`;
    return `📛 <b>Name</b>: ${name}${mark}`;
  };

  const fields = (state: AppFormState): FormField<AppFormState>[] => {
    const signIn = state.presets.includes("sign-in");
    const owner =
      state.owner.kind === "org"
        ? `the organization ${code(state.owner.org)}`
        : state.login === undefined
          ? "your account"
          : `your account, ${code(state.login)}`;
    const repos =
      state.repos.length === 0 ? "<i>none</i>" : state.repos.map((repo) => code(repo)).join(", ");
    const removed =
      state.remove.length === 0
        ? ""
        : ` (removing from the config: ${state.remove.map((repo) => code(repo)).join(", ")})`;
    const modeProblem = deps.creator.modeProblem(state.mode);
    return [
      { button: "📛 Name", line: nameLine(state), open: { id: "name" } },
      {
        button: state.owner.kind === "org" ? `👤 Owner: ${state.owner.org}` : "👤 Owner: you",
        line: `👤 <b>Owner</b>: ${owner}${state.owner.kind === "org" ? "" : " <i>(or an organization you administer)</i>"}`,
        open: (ctx) => openOwner(ctx),
      },
      {
        button: "🎯 Purpose",
        line: `🎯 <b>Purpose</b>: ${state.presets.join(", ")}`,
        open: { id: "purpose" },
      },
      { button: "📦 For", line: `📦 <b>For</b>: ${targetLabel(state)}`, open: { id: "for" } },
      {
        button: "📚 Repositories",
        line: `📚 <b>Repositories</b>: ${repos}${removed}`,
        open: { id: "repos" },
      },
      {
        button: "🔔 Webhook",
        line: `🔔 <b>Webhook</b>: ${state.webhook ? "on (the bot's public URL)" : "off"}`,
        ...(deps.creator.hasPublicUrl
          ? {
              open: (ctx: FormContext<AppFormState>) => {
                ctx.state.webhook = !ctx.state.webhook;
              },
            }
          : {
              locked: "Off: the bot's listener has no public URL (webhooks: and apps.public-url).",
            }),
      },
      ...(signIn
        ? [
            {
              button: "🔑 Sign-in apps",
              line: `🔑 <b>Sign-in apps</b>: ${state.signInApps.length === 0 ? "<i>none</i>" : state.signInApps.map((id) => code(id)).join(", ")}`,
              open: { id: "apps" },
            },
          ]
        : []),
      {
        button: "🛠 How to create",
        line: `🛠 <b>How to create</b>: ${MODE_LABELS[state.mode].label}${modeProblem === undefined ? "" : ` ⚠️ ${esc(modeProblem)}`}`,
        open: { id: "mode" },
      },
    ];
  };

  /** The owner picker: the account, the organizations it can see, and typed ones. */
  const openOwner = async (ctx: FormContext<AppFormState>): Promise<void> => {
    const state = ctx.state;
    const fromRepos = [...state.setup.repos, ...state.setup.sandboxRepos].map(
      (repo) => repo.split("/")[0] as string,
    );
    let signedIn: string[] = [];
    try {
      signedIn = await deps.ownerOrgs();
    } catch {
      signedIn = []; // the sign-in couldn't say: the repositories' owners stay
    }
    const login = state.login?.toLowerCase();
    const candidates = [...new Set([...signedIn, ...fromRepos].map((name) => name.toLowerCase()))]
      .filter((name) => name !== login)
      .slice(0, 12);
    const kinds = await Promise.all(
      candidates.map(async (name) => ({ name, org: await deps.isOrganization(name) })),
    );
    ctx.open({ id: "owner", data: kinds });
  };

  const views: Record<string, (ctx: FormContext<AppFormState>) => FormView<AppFormState>> = {
    name: (ctx) => {
      const state = ctx.state;
      const suggestions = suggestionsFor(deps, state).filter((name) => name !== state.name);
      return {
        html: [
          `${head("The App's name")}`,
          "",
          nameLine(state),
          "",
          "A GitHub App's name is unique on GitHub. Pick one, or type your own: it is checked before you leave Telegram.",
        ].join("\n"),
        rows: [
          ...suggestions.map((name) => [
            {
              text: name,
              run: async (c: FormContext<AppFormState>) => {
                const result = await check(c.state, name);
                c.state.nameGiven = true;
                if (result.status === "taken") {
                  c.note(result.reason);
                  return;
                }
                c.home();
              },
            },
          ]),
          [{ text: "✍️ Type a name", run: (c) => c.ask(typedName) }],
        ],
      };
    },
    owner: (ctx) => {
      const state = ctx.state;
      const kinds = (ctx.view.data ?? []) as { name: string; org: boolean | undefined }[];
      const me = state.login === undefined ? "👤 Your account" : `👤 ${state.login} (you)`;
      const orgs: FormButton<AppFormState>[] = kinds.map((kind) => ({
        text: `🏢 ${kind.name}`,
        ...(kind.org === false
          ? {
              locked: `${kind.name} is a user's account: an App is made for your own account or an organization you administer.`,
            }
          : {
              run: (c: FormContext<AppFormState>) => {
                c.state.owner = { kind: "org", org: kind.name };
                c.home();
              },
            }),
      }));
      return {
        html: [
          head("Who owns the App"),
          "",
          "Your own account, or an organization you administer. GitHub's page must be signed in as that account (or an admin of it).",
          "",
          "An organization that isn't listed: press ✍️ Organization and type its login.",
          ...(state.login === undefined
            ? [
                "",
                "Your GitHub login isn't known (you haven't signed in to GitHub through the bot): type it, so the form can tell you which account GitHub expects.",
              ]
            : []),
        ].join("\n"),
        rows: [
          [
            {
              text: me,
              run: (c) => {
                c.state.owner = { kind: "me" };
                c.home();
              },
            },
            { text: "✍️ Organization", run: (c) => c.ask(typedOrg) },
          ],
          ...pagedRows(orgs, []),
          [{ text: "✍️ My login", run: (c) => c.ask(typedLogin) }],
        ],
      };
    },
    purpose: (ctx) => {
      const state = ctx.state;
      return {
        html: [
          head("What the App is for"),
          "",
          ...PRESETS.map(
            (name) =>
              `${state.presets.includes(name) ? "☑️" : "⬜️"} <b>${name}</b>: ${esc(PERMISSION_PRESETS[name]?.description ?? "")}`,
          ),
          "",
          "At least one. Sandboxes use sessions, like any session.",
        ].join("\n"),
        rows: [
          PRESETS.map((name) => ({
            text: `${state.presets.includes(name) ? "☑️" : "⬜️"} ${name}`,
            run: (c: FormContext<AppFormState>) => {
              const presets = c.state.presets;
              if (presets.includes(name)) {
                if (presets.length === 1) {
                  c.note("At least one purpose.");
                  return;
                }
                c.state.presets = presets.filter((preset) => preset !== name);
              } else {
                c.state.presets = PRESETS.filter(
                  (preset) => preset === name || presets.includes(preset),
                );
              }
            },
          })),
        ],
      };
    },
    for: (ctx) => {
      const state = ctx.state;
      type Choice = { label: string; target: AppBinding };
      const defined = [
        ...new Map(
          [{ name: "front-desk" }, ...state.setup.roles].map((role) => [role.name, role]),
        ).values(),
      ] as { name: string; githubApp?: string }[];
      const choices: Choice[] = [
        { label: "🤖 The bot (no role)", target: { kind: "bot" } },
        ...defined.map(
          (role): Choice => ({
            label: `🎭 ${role.name}${role.githubApp === undefined ? "" : ` (now ${role.githubApp})`}`,
            target: { kind: "role", role: role.name },
          }),
        ),
        ...(state.target.kind === "role" && state.target.create === true
          ? [{ label: `🆕 ${state.target.role}`, target: state.target }]
          : []),
      ];
      const page = pageOf(choices, ctx.view.page ?? 0);
      const same = (a: AppBinding, b: AppBinding): boolean =>
        a.kind === b.kind && (a.kind === "bot" || (b.kind === "role" && a.role === b.role));
      return {
        html: [
          head("Whom the App is for"),
          "",
          "The bot's sessions (no binding: the bot's default App where it is installed first), or a role: its github-app becomes this App, so every session holding the role acts as it on GitHub (sandbox sessions included, through the roles their profile and creator give them). A new role is added to roles: with dispatch: first-available.",
        ].join("\n"),
        rows: [
          ...pagedRows(
            page.items.map((choice) => ({
              text: `${same(choice.target, state.target) ? "✅ " : ""}${esc(choice.label)}`,
              run: async (c: FormContext<AppFormState>) => {
                await retarget(c.state, choice.target);
                c.home();
              },
            })),
            pager(page.page, page.pages, page.page + 1 < page.pages, (to, c) =>
              c.replace({ id: "for", page: to }),
            ),
          ),
          [{ text: "✍️ New role", run: (c) => c.ask(typedRole) }],
        ],
      };
    },
    repos: (ctx) => {
      const state = ctx.state;
      const all = [
        ...new Set([
          ...state.repos,
          ...state.setup.repos,
          ...state.setup.sandboxRepos,
          ...state.typedRepos,
        ]),
      ].sort();
      const page = pageOf(all, ctx.view.page ?? 0);
      const configured = configuredRepos(state.setup);
      return {
        html: [
          head("Repositories"),
          "",
          "Where the sessions work: the App's install page has them ticked, and they're added to the bot's extensions.github.repos.",
          ...(all.length === 0 ? ["", "<i>None configured: type one.</i>"] : []),
        ].join("\n"),
        rows: [
          ...pagedRows(
            page.items.map((repo) => ({
              text: `${state.repos.includes(repo) ? "☑️" : "⬜️"} ${repo}`,
              run: (c: FormContext<AppFormState>) => {
                const s = c.state;
                if (!s.repos.includes(repo)) {
                  s.repos = [...s.repos, repo];
                  s.remove = s.remove.filter((entry) => entry !== repo);
                  return;
                }
                if (configured.includes(repo)) {
                  c.open({ id: "remove", data: repo });
                  return;
                }
                s.repos = s.repos.filter((entry) => entry !== repo);
              },
            })),
            pager(page.page, page.pages, page.page + 1 < page.pages, (to, c) =>
              c.replace({ id: "repos", page: to }),
            ),
          ),
          [{ text: "✍️ Type one", run: (c) => c.ask(typedRepo) }],
        ],
      };
    },
    remove: (ctx) => {
      const repo = String(ctx.view.data ?? "");
      const where = "the bot's extensions.github.repos";
      const untick = (removing: boolean) => (c: FormContext<AppFormState>) => {
        c.state.repos = c.state.repos.filter((entry) => entry !== repo);
        if (removing) {
          c.state.remove = [...new Set([...c.state.remove, repo])];
        }
        c.back();
      };
      return {
        html: [
          head("Untick a configured repository"),
          "",
          `${code(repo)} is in ${where}. Leave it out of this App only, or also remove it from the config when the App is written?`,
        ].join("\n"),
        rows: [
          [{ text: "Only this App", run: untick(false) }],
          [{ text: "🗑 Also from the config", run: untick(true) }],
        ],
      };
    },
    apps: (ctx) => {
      const state = ctx.state;
      const apps = deps.miniApps();
      const page = pageOf(apps, ctx.view.page ?? 0);
      return {
        html: [
          head("Sign-in apps"),
          "",
          "The Mini Apps people sign in to GitHub through (their sign-in callbacks go into the App).",
          ...(apps.length === 0 ? ["", "<i>The bot has no Mini Apps.</i>"] : []),
        ].join("\n"),
        rows: pagedRows(
          page.items.map((app) => ({
            text: `${state.signInApps.includes(app.id) ? "☑️" : "⬜️"} ${app.title}`,
            run: (c: FormContext<AppFormState>) => {
              const s = c.state;
              s.signInApps = s.signInApps.includes(app.id)
                ? s.signInApps.filter((id) => id !== app.id)
                : [...s.signInApps, app.id];
            },
          })),
          pager(page.page, page.pages, page.page + 1 < page.pages, (to, c) =>
            c.replace({ id: "apps", page: to }),
          ),
        ),
      };
    },
    mode: (ctx) => ({
      html: [
        head("How to create the App"),
        "",
        ...APP_MODES.map((mode) => {
          const problem = deps.creator.modeProblem(mode);
          const { label, about } = MODE_LABELS[mode];
          return `<b>${esc(label)}</b>: ${esc(about)}${problem === undefined ? "" : `\n🔒 <i>Not here: ${esc(problem)}.</i>`}`;
        }),
      ].join("\n\n"),
      rows: [
        APP_MODES.map((mode) => {
          const problem = deps.creator.modeProblem(mode);
          return {
            text: `${ctx.state.mode === mode ? "✅ " : ""}${MODE_LABELS[mode].button}`,
            ...(problem === undefined
              ? {
                  run: (c: FormContext<AppFormState>) => {
                    c.state.mode = mode;
                    c.home();
                  },
                }
              : { locked: `${MODE_LABELS[mode].label}: not here, ${problem}.` }),
          };
        }),
      ],
    }),
    existing: (ctx) => {
      const target = ctx.state.existing;
      const ask: FormButton<AppFormState> = {
        text: target === undefined ? "✍️ Name, link or ID" : "✍️ Another App",
        run: (c) => c.ask(typedExisting),
      };
      return {
        html: [
          head("Use an existing GitHub App"),
          "",
          "An App you already have on GitHub, instead of a new one. Give its name, a link to it, or its ID (a private App is found only by its ID).",
          "",
          "Then I send you a one-time private link to pick its private key file on (generate one on the App's page on GitHub, under Private keys): never through Telegram. I check with GitHub that it is this App's key, save it beside the config and add the App, which the bot uses at once.",
          ...(target === undefined ? [] : ["", `Use <b>${esc(describeTarget(target))}</b>?`]),
        ].join("\n"),
        rows: [
          ...(target === undefined
            ? []
            : [
                [
                  {
                    text: "✅ Use it",
                    run: async (c: FormContext<AppFormState>) => {
                      try {
                        await deps.existing?.sendLink(target);
                      } catch (error) {
                        c.note((error as Error).message);
                        return;
                      }
                      c.finish(
                        [
                          head("GitHub App"),
                          "",
                          `Using ${esc(describeTarget(target))}: I sent you a one-time private link for its private key. Once it comes, I check it with GitHub, add the App and tell you how it went.`,
                        ].join("\n"),
                      );
                    },
                  },
                ],
              ]),
          [ask],
        ],
      };
    },
    progress: (ctx) => progressView(ctx),
  };

  /** Back to the form after GitHub refused the name: marked, with the suggestions. */
  const nameTaken = (c: FormContext<AppFormState>, reason: string): void => {
    const s = c.state;
    s.nameState = { status: "late", reason };
    s.nameGiven = false;
    delete s.flow;
    delete s.flowState;
    c.home();
    c.open({ id: "name" });
  };

  const progressView = (ctx: FormContext<AppFormState>): FormView<AppFormState> => {
    const state = ctx.state;
    const flow = state.flow;
    const status = state.flowState;
    const name = code(state.name ?? "");
    const cancel: FormButton<AppFormState> = {
      text: "✖️ Cancel",
      run: (c) => {
        if (flow !== undefined) {
          deps.creator.cancel(flow.flow);
        }
        c.finish(`${head("GitHub App")}\n\nCancelled: no App was created.`);
      },
    };
    const backToForm: FormButton<AppFormState> = {
      text: "↩️ Back to the form",
      run: (c) => {
        delete c.state.flow;
        delete c.state.flowState;
        c.home();
      },
    };
    if (flow === undefined || status === undefined) {
      return { html: head("GitHub App"), rows: [], back: false };
    }
    switch (status.status) {
      case "waiting": {
        const until = status.expiresAt.slice(11, 16);
        const how =
          flow.mode === "exposed"
            ? "Open GitHub: it opens in your browser, where you're usually signed in. Or copy the link into another browser."
            : flow.mode === "local"
              ? `Open ${code(flow.link ?? flow.file ?? "")} in a browser on the bot's machine.`
              : "Follow the steps in the messages below: create the App from the form file, then send me its key.";
        const rows: FormButton<AppFormState>[][] = [];
        if (flow.mode === "exposed" && flow.link !== undefined) {
          rows.push([
            {
              text: status.opened === true ? "🔁 Open GitHub again" : "🌐 Open GitHub",
              ...(flow.openPage === undefined ? { url: flow.link } : { webApp: flow.openPage }),
            },
            { text: "📋 Copy the link", copy: flow.link },
          ]);
        }
        rows.push([
          {
            text: "🚫 GitHub said the name is taken",
            run: (c) => {
              deps.creator.cancel(flow.flow);
              nameTaken(c, "GitHub refused it");
            },
          },
        ]);
        rows.push([cancel]);
        return {
          html: [
            head(`Creating ${name}`),
            "",
            `⏳ Waiting for GitHub (${flow.mode} mode, until ${until} UTC).`,
            signedInAs(state),
            how,
            ...(flow.mode === "exposed"
              ? [
                  "",
                  "If GitHub sent you to sign in and came back without the form, open GitHub again: this flow still waits.",
                ]
              : []),
          ].join("\n"),
          rows,
          back: false,
        };
      }
      case "working":
        return {
          html: `${head(`Creating ${name}`)}\n\n⚙️ GitHub sent the App back: saving it…`,
          rows: [],
          back: false,
        };
      case "created": {
        const app = status.app;
        const needsRestart = restartNeeded(app);
        return {
          html: createdHtml(state, app),
          rows: [
            [
              { text: "📦 Install on GitHub", url: app.installLink },
              {
                text: "✅ Done",
                run: async (c) => {
                  try {
                    await deps.creator.checkInstallation(flow.flow);
                    delete c.state.installError;
                  } catch (error) {
                    c.state.installError = (error as Error).message;
                  }
                },
              },
            ],
            [
              ...(needsRestart
                ? [
                    {
                      text: "🔄 Restart",
                      // The message says "Restarted ✓" once the switchboard is back (core's notice).
                      run: (c: FormContext<AppFormState>) =>
                        c.restart(
                          `load the GitHub App ${state.name ?? ""}`,
                          [head(`Created ${name}`), "", ...app.lines.map((line) => esc(line))].join(
                            "\n",
                          ),
                          { app: state.name ?? "" },
                        ),
                    },
                  ]
                : []),
              {
                text: "Close",
                run: (c: FormContext<AppFormState>) =>
                  c.finish(
                    [head(`Created ${name}`), "", ...app.lines.map((line) => esc(line))].join("\n"),
                  ),
              },
            ],
          ],
          back: false,
        };
      }
      case "failed":
        return {
          html: `${head(`Creating ${name}`)}\n\n❌ ${esc(status.error)}\n\nWhat is left is yours to do by hand, or go back to the form and try again.`,
          rows: [
            [backToForm],
            [
              {
                text: "Close",
                run: (c) => c.finish(`${head("GitHub App")}\n\n❌ ${esc(status.error)}`),
              },
            ],
          ],
          back: false,
        };
      case "expired":
      case "cancelled":
        return {
          html: `${head(`Creating ${name}`)}\n\nThe flow ended without an App.`,
          rows: [[backToForm], [cancel]],
          back: false,
        };
    }
  };

  return {
    name: "github_app",
    loading: `${head("Create a GitHub App")}\n\n<i>Reading the bot's config…</i>`,
    cancelled: `${head("GitHub App")}\n\nCancelled: no App was created.`,
    title: (state) => [head("Create a GitHub App"), "", signedInAs(state)].join("\n"),
    fields,
    ...(deps.existing !== undefined && {
      extraRows: (): FormButton<AppFormState>[][] => [
        [{ text: "🔗 Use an existing App", run: (c) => c.open({ id: "existing" }) }],
      ],
    }),
    missing: (state) => {
      if (state.name === undefined) {
        return "Name the App.";
      }
      if (state.nameState?.status === "taken") {
        return state.nameState.reason;
      }
      if (state.nameState?.status === "late") {
        return "GitHub refused that name: pick another.";
      }
      return state.presets.length === 0 ? "Pick a purpose." : undefined;
    },
    view: (ref: ViewRef, ctx) => {
      const draw = views[ref.id];
      return draw === undefined ? { html: "?", rows: [] } : draw(ctx);
    },
    action: {
      button: "🐙 Create on GitHub",
      run: async (state, progress, live) => {
        const name = state.name as string;
        await progress(`${head(`Creating ${code(name)}`)}\n\n<i>Checking the name…</i>`);
        const checked = await check(state, name);
        if (checked.status === "taken") {
          return { retry: checked.reason };
        }
        let started: Started;
        try {
          // The owner's form takes over a flow of the same name still waiting (a session's, say).
          started = await deps.creator.start(requestOf(state), {
            watch: watcher(live),
            replace: true,
          });
        } catch (error) {
          if (error instanceof CreateRefusal) {
            return { retry: error.message };
          }
          throw error;
        }
        state.flow = started;
        state.flowState = {
          status: "waiting",
          mode: started.mode,
          expiresAt: started.expiresAt,
        };
        return { view: { id: "progress" } };
      },
    },
    init: async (input) => {
      let setup: BotSetup | undefined;
      try {
        setup = await deps.setup();
      } catch (error) {
        return {
          refuse: `${head("GitHub App")}\n\nThe config couldn't be read: ${esc((error as Error).message)}`,
        };
      }
      if (setup === undefined) {
        return {
          refuse: `${head("GitHub App")}\n\nThis bot's section isn't in the config file (a managed bot): add an App by hand.`,
        };
      }
      const prefill = input.prefill;
      const notes = [...(prefill?.notes ?? [])];
      const login = deps.ownerLogin();
      const state: AppFormState = {
        owner: prefill?.org === undefined ? { kind: "me" } : { kind: "org", org: prefill.org },
        ...(login !== undefined && { login }),
        presets: prefill?.presets ?? [DEFAULT_PRESET],
        target: { kind: "bot" },
        repos: [],
        remove: [],
        typedRepos: [],
        webhook: deps.creator.hasPublicUrl,
        signInApps: [],
        mode: deps.creator.modeFor(undefined),
        setup,
      };
      if (prefill?.mode !== undefined) {
        const problem = deps.creator.modeProblem(prefill.mode);
        if (problem === undefined) {
          state.mode = prefill.mode;
        } else {
          notes.push(`${prefill.mode} ${problem}.`);
        }
      }
      if (prefill?.signInApps !== undefined) {
        const known = new Set(deps.miniApps().map((app) => app.id));
        const unknown = prefill.signInApps.filter((id) => !known.has(id));
        if (unknown.length > 0) {
          notes.push(`The bot has no Mini App ${unknown.join(", ")}.`);
        }
        state.signInApps = prefill.signInApps.filter((id) => known.has(id));
        if (!state.presets.includes("sign-in")) {
          notes.push("apps: are for the sign-in purpose: add it, or leave them out.");
        }
      }
      let target: AppBinding = { kind: "bot" };
      if (prefill?.for !== undefined) {
        const resolved = resolveFor(setup, prefill.for);
        if (typeof resolved === "string") {
          notes.push(`For: ${resolved}.`);
        } else {
          target = resolved;
        }
      }
      if (prefill?.name !== undefined) {
        state.nameGiven = true;
        state.name = prefill.name;
      }
      await retarget(state, target);
      if (prefill?.repos !== undefined) {
        state.repos = [...prefill.repos];
        state.typedRepos = [...prefill.repos];
      }
      if (prefill?.name !== undefined) {
        const checked = await check(state, prefill.name);
        if (checked.status === "taken") {
          notes.push(checked.reason);
        } else if (checked.status === "unknown") {
          notes.push(
            `Couldn't check ${prefill.name} on GitHub (${checked.reason}): press Create if you're sure.`,
          );
        }
      }
      // `use:`: the existing App's view, with the App looked up.
      if (prefill?.use !== undefined && deps.existing !== undefined) {
        try {
          state.existing = await deps.existing.resolve(prefill.use);
        } catch (error) {
          notes.push((error as Error).message);
        }
        return {
          state,
          view: { id: "existing" },
          ...(notes.length > 0 && { note: notes.join("\n") }),
        };
      }
      // Clear: a name that passed the check, and nothing else to look at.
      const clear =
        prefill?.name !== undefined && state.nameState?.status === "free" && notes.length === 0;
      return {
        state,
        ...(notes.length > 0 && { note: notes.join("\n") }),
        ...(clear && { act: true as const }),
      };
    },
  };
}

/** The flow's request from the form. */
export function requestOf(state: AppFormState): Parameters<AppCreator["start"]>[0] {
  const expected = expectedAccount(state);
  return {
    name: state.name as string,
    presets: state.presets,
    ...(state.owner.kind === "org" && { org: state.owner.org }),
    mode: state.mode,
    ...(state.presets.includes("sign-in") && { signInApps: state.signInApps }),
    ...(expected !== undefined && { expectedOwner: expected }),
    webhook: state.webhook,
    binding: state.target,
    repos: state.repos,
    ...(state.remove.length > 0 && { removeRepos: state.remove }),
  };
}

/** Whether a created App still needs a restart: the config was written and a reload didn't load it. */
function restartNeeded(app: CreatedSummary): boolean {
  return app.configWritten && app.loaded?.live !== true;
}

/** The created App as the form shows it: what was done, the installation and its checks. */
function createdHtml(state: AppFormState, app: CreatedSummary): string {
  const install = app.install;
  // The read-only checks, once they ran; else what is known of the installation.
  const installLines =
    install?.checks !== undefined
      ? [
          "<b>Checks</b>",
          ...install.checks.map((check) => `${check.ok ? "✅" : "❌"} ${esc(check.line)}`),
        ]
      : install === undefined
        ? [
            app.repos.length === 0
              ? "📦 Install it on the repositories its sessions work on, then press Done."
              : `📦 Install it: GitHub's page has ${app.unselected.length === app.repos.length ? "the account" : "the repositories"} picked${app.unselected.length > 0 && app.unselected.length < app.repos.length ? `; tick ${app.unselected.map((repo) => code(repo)).join(", ")} yourself` : app.unselected.length === app.repos.length ? `; tick ${app.unselected.map((repo) => code(repo)).join(", ")}` : ""}. Then press Done.`,
          ]
        : [
            install.installations.length === 0
              ? "📦 Not installed yet."
              : `✅ Installed on ${install.installations
                  .map(
                    (seen) =>
                      `${code(seen.account)} (${seen.repos === "all" ? "all its repositories" : seen.repos.map((repo) => code(repo)).join(", ") || "no repositories"})`,
                  )
                  .join(", ")}.`,
            ...(install.missing.length === 0
              ? []
              : [`Not on: ${install.missing.map((repo) => code(repo)).join(", ")}.`]),
          ];
  return [
    head(`Created ${code(state.name ?? "")}`),
    "",
    ...app.lines.map((line) => esc(line)),
    "",
    ...installLines,
    ...(state.installError === undefined
      ? []
      : [`⚠️ Couldn't check the installation: ${esc(state.installError)}`]),
    ...(restartNeeded(app)
      ? [
          "",
          `🔄 Restart the switchboard to load it${app.loaded?.error !== undefined ? ` (the config couldn't be reloaded: ${esc(app.loaded.error)})` : app.loaded !== undefined && app.loaded.restart.length > 0 ? ` (${esc(app.loaded.restart.join("; "))})` : ""}.`,
        ]
      : []),
  ].join("\n");
}

/**
 * Whether a created App needs nothing more from the form: installed on what
 * was asked, every check passed, and loaded without a restart. Its buttons
 * (Install, Done, Close) would only be stale then.
 */
export function createdComplete(state: AppFormState, app: CreatedSummary): boolean {
  const install = app.install;
  return (
    !restartNeeded(app) &&
    state.installError === undefined &&
    install?.checks !== undefined &&
    install.installations.length > 0 &&
    install.missing.length === 0 &&
    install.checks.every((check) => check.ok)
  );
}

/**
 * The flow's watcher: each change redraws the progress, and a flow that
 * ended without an App (the timeout) brings the form back with the name
 * marked, since GitHub may have refused it. A created App that needs
 * nothing more ends the form: its message keeps the summary, without buttons.
 */
function watcher(live: FormLive<AppFormState>): (state: FlowState) => boolean {
  return (flowState) =>
    live.update((ctx) => {
      ctx.state.flowState = flowState;
      if (flowState.status === "created" && createdComplete(ctx.state, flowState.app)) {
        ctx.finish(createdHtml(ctx.state, flowState.app));
        return;
      }
      if (flowState.status === "expired") {
        const s = ctx.state;
        s.nameState = {
          status: "late",
          reason: "no App came back from GitHub in time: GitHub may have refused the name",
        };
        s.nameGiven = false;
        delete s.flow;
        delete s.flowState;
        ctx.home();
        ctx.note("No App came back from GitHub. If GitHub said the name is taken, pick another.");
      }
    });
}
