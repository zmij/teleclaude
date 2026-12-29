# The GitHub extension

teleclaude's GitHub support, as an extension of the switchboard ([the design of
extensions](../../docs/design/extensions.md)): repository watches, the webhook endpoints
`<base-path>/webhooks/github` and each App's `<base-path>/webhooks/github/<app>`, the `github` and `github-user` app route types, the Approve button,
and GitHub access for sessions.
Its commands are listed in [GitHub commands](../../docs/github-commands.md).

## Config

Everything is per bot:

- `extensions.github`, in the private config file only: the bot's GitHub Apps (`apps`, a list of
  `{name, app-id, key, client-id?, client-secret-file?, webhook-secret-file?}`, the one place an App is described;
  an entry without `key` is a [sign-in-only App](#sign-in-only-apps)), a
  token of the owner's choosing for a bot without Apps (`token-env`, `token-file` or
  `token-command`), `repos`, `user-auth` (`key-file`, `actions` and `comments`), and `slug` (the triage
  helper's `model` for an issue branch's slug, or `false`). It was the bot's `github:`,
  which is still read, with a warning in status and doctor saying where it moved. There is no
  top-level `github:`: a config with one is refused, naming `extensions.github.apps`. The older
  `user-auth.client-id` and `client-secret-file` are still read, with a warning to move them to the
  App's entry;
- `watch.github`, with its repositories, `budget`, `interval` and `approve-button`. Its events are
  issues and pull requests (`poll.ts`, one request per poll) and, when a watch names
  `release-published`, releases (a second request, its own cursor under `releases:<repo>`);
  webhooks take `issues`, `pull_request` and `release` deliveries;
- `webhooks.github`, with its secret: the shared path's. An App's own path is verified with its
  `webhook-secret-file`, else `<key without .pem>.webhook-secret` beside its key (see
  [Webhook paths](#webhook-paths));
- the apps' `github` and `github-user` route types.

The extension is on for a bot when one of these is present in that bot's config:
`extensions.github` (or `github:`), `watch.github` or `webhooks.github`. A mistake in
`extensions.github` turns only the extension off, shown in status and doctor.

Apps and a token source are both optional: with neither (`extensions: { github: {} }`, or only
`repos`), the extension runs with **no GitHub access yet**. Creating an App and handing over a token
work then; what needs access says why it has none (`NO_GITHUB_ACCESS` in `access.ts`: "no GitHub
access yet: give the bot a token (/github_token ...) or a GitHub App (/github_app ...), or set
token-env, token-file or token-command ..."): `github_token` and `teleclaude git-credential`, the
`github` routes (503), and the status line. Watches poll public repositories without a token, so
they need none. The proxy and the session tokens are always made, with whatever access the config
gives, so a reload that adds Apps or a token source gives access at once, and one that takes them
away takes it away, with no restart. At most one token source stays the rule.

These keys are the extension's config section. The extension parses `extensions.github` itself
(`config.ts`), with the checks that tie it to `approve-button` on watches. `watch.github` and
`webhooks.github` are parsed with the rest of `watch:` and `webhooks:`, since their routes are the
core's and the anonymous budget is shared by all bots' polls; they reach the extension parsed.

## Tools

- `github_post_approve` posts a message with an Approve button for a pull request
  ([Approve buttons](../../docs/apps.md#approve-buttons)); it may post only where `send` may.
  Approve buttons sent by the core before GitHub moved here keep working.
- `github_token` gives the calling session a GitHub token ([Whom sessions act
as](#whom-sessions-act-as); the guide is [GitHub tokens for sessions](../../docs/github-tokens.md)).
  Its answer carries the token as data too, which `teleclaude git-credential`, `teleclaude
  github-token` and `ctl github-token` read. It is there whenever the bot has `extensions.github`.
- `github_token_link` sends the owner a one-time secret link for the bot's token
  ([A token through a secret link](#a-token-through-a-secret-link)); the owner's own sessions only.
  `/github_token` in Telegram and `teleclaude github-app token` do the same.
- `github_app_use` adds a GitHub App that already exists, by its name, a link or its ID
  ([Using an existing App](#using-an-existing-app)); the owner's own sessions only, the owner
  confirming it in Telegram. "Use an existing App" in `/github_app` and `teleclaude github-app use`
  do the same.
- The [settings tools](#settings-tools), `github_app_bind`, `github_app_unbind`, `github_repos` and
  `github_app_bindings`, for sessions holding a role with `settings: true` only.

### Settings tools

Built on the core's settings API (`sdk.settings.edit`,
[docs/design/extensions.md](../../docs/design/extensions.md#editing-settings)), for sessions
holding a role with `settings: true`; other sessions don't get them, and the host refuses them a
call:

- `github_app_bind {role, app, create?}`: writes `roles.<role>.github-app`, so every session
  holding the role acts as that App. The App must be one of the bot's; a role the bot doesn't define
  is refused unless `create: true`, which adds it with `dispatch: first-available`.
- `github_app_unbind {role}`: removes the role's `github-app`; its holders get the bot's default App.
- `github_repos {set}` or `{add, remove}`: the bot's `extensions.github.repos`.
- `github_app_bindings`: the bot's Apps, the roles bound to them, the roles that may edit settings,
  and the repositories.

Each edit is written to the file that holds the key (the bot's section of `config.yaml`, or its
settings file when that has `roles:`), with its comments, after a backup, and only once the config's
parser and this extension's accept the result; then the config is reloaded, and the answer says
what was applied and what needs a restart. The extension may edit its own section and, of the
core's keys, only `roles.*.github-app` and a new role's `roles.*.dispatch` (its `coreSettings`).
There is no confirmation from the owner yet: a role's `settings: true` is the owner's word. The
older bot-level `github:` key can't take `github_repos` (the edit goes to `extensions.github`, and
the config refuses both): move it first.

## The runner part

`runner.ts` is the extension's runner part ([Runner extensions](../../docs/design/runner-extensions.md)):
bundled into the runner, not the switchboard, and on when a runner config has `extensions.github`
(`repo`, `checkout`, `branch`, `bot`; that section is the runner config's, not the bot config's).
It offers the "worktree" folder kind for spawned sessions (`worktrees.ts`: ongoing work, an issue,
a pull request, a new branch, an existing worktree), and judges root folders the runner made that
are Git work trees of their own, at cleanup. It imports none of the switchboard part's modules:
Git only (`git.ts`, through `execFile`), as the runner's user. The guide is
[Runner extensions](../../docs/running-as-a-service.md#runner-extensions).

The two parts talk over the runners' links (`open-items.ts` on the switchboard's side, for the
configured `repos` only):

- `open-items` (`{repo, kind: issue | pr, offset, limit}`): a page of the repository's open issues
  or pull requests, from a cache the switchboard part keeps for every runner of the bot (300 of
  each, fresh for a minute, refreshed with `If-None-Match`; the old list with `asOf` when GitHub
  fails, a `note` without one), fetched with the bot's App or token;
- `issue-branch` (`{repo, number}`): the issue's type (its title's Conventional Commits prefix,
  `feat` without one) and slug: the triage helper's suggestion (`helpers.ask`, the title as data,
  only `^[a-z0-9]+(-[a-z0-9]+){0,4}$` up to 30 characters taken, cached per issue and title), else
  the title's first words.

Mini Apps get `open-items` too, through a `method` route
([Routes](../../docs/apps.md#routes)): a board lists a repository's open pull requests without
GitHub code of its own.

Without them (the extension off on the bot, an older switchboard) the runner part takes issues and
pull requests by number, and an issue's branch is `feat/<number>`.

## Apps and identity

How the extension ties bots to GitHub Apps, and whom the sessions act as on GitHub.

### Apps and bots

- **Many to many.** One GitHub App can serve several bots, and one bot can use several Apps.
- **The App's private key** is a path in the config file.
- **Installations** are found automatically: the extension looks up where each App is installed, so
  the config names no installation ids.
- **The config:** an App's settings are bound to the bot: the bot's `extensions.github.apps` lists
  them, `{name, app-id, key}` each, with `client-id` and `client-secret-file` when people sign in
  through it. An App serving two bots is listed in both. The extension's operations all use this
  list: minting sessions' tokens, the `github` routes' reads (a token source is then optional),
  and people's sign-in. Nothing else repeats App data.
- **Apps are bound to roles:** a role's `github-app` (in the bot's `roles:`) names one of the
  bot's Apps. The SDK tells the extension the roles of the session that calls it
  (`caller.roles`, and `sdk.bot.roles()` for their Apps), so a session's token is its roles' App:
  the first of them installed on the repository, else the bot's default (the first of its Apps
  installed there). The answer says which and why. The owner's own sessions (and other sessions
  that aren't sandboxes) may still name an App (`app`, `--app`); a sandbox never names another than
  its roles'. A page names the App people sign in through (`githubApp`); without one, the bot's
  only App with a client id.
- **Sign-in** for people (the board, the Approve button) uses the App the page names, among the
  bot's Apps with a client id. A link remembers its App, so refreshes and sign-out use the same
  one. The board app is an optional example; a user may build an app of their own instead.

### Sign-in-only Apps

An entry of `apps` without `key` is a sign-in-only App: it has `client-id` and
`client-secret-file`, and `app-id` is optional (sign-in uses only the client id and secret).
People sign in through it as through any App with a client id (user-to-server tokens), and the
extension never mints an installation token with it, since it has no key to sign with:

- `github_token`, `teleclaude git-credential` and `teleclaude github-token`, the `github` routes'
  reads and the installation lookups for status skip it. The bot's default App for a repository is
  the first of its Apps _with a key_ installed there.
- Naming it is refused with that reason: a caller's `app`, and a role's `github-app` (the session
  then falls through to the bot's default App, with a note; a sandbox is refused). `github_app_bind`
  refuses to bind it to a role, and `github_app_bindings` marks a role already bound to it. The
  config itself doesn't refuse a role naming it: roles are the core's, read apart from this section.
- Alone, it gives the bot no GitHub access (`hasGithubAccess`): sessions get the configured token
  if there is one, else the "no GitHub access yet" refusal.
- Status and doctor list it as "sign-in only (no key, never used for tokens)"; it is no failure.
- Its own webhook path takes its `webhook-secret-file` (there is no key to find
  `.webhook-secret` beside); without `app-id`, the delivery's App id isn't compared.

An entry with neither `key` nor `client-id` and `client-secret-file` is a config error that says
so. Why keep an App keyless: its private key lets whoever holds it mint installation tokens with
every permission the App has on every installation, where a client secret only lets people sign
in as themselves (their own permissions). An organisation can then let a bot sign people in
through an App with wide permissions without handing it that power.

`/github_app` and `github_app_use` always save a key. To make such an App sign-in only, remove
`key` (and, if you like, `app-id`) from its entry, delete the `.pem` file, and delete the key on
the App's settings page on GitHub (Private keys), then reload the config.

### Creating an App

The extension creates an App through GitHub's
[manifest flow](https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-from-a-manifest)
(built: `app-manifest.ts`, `app-create.ts`, `config-edit.ts`, `app-commands.ts`, and the
`/github_app` form in `app-form.ts`, with the name check in `app-name.ts` and the install step in
`app-install.ts`; the design is [docs/design/github-app-form.md](../../docs/design/github-app-form.md)).
The whole flow runs in the extension, in the switchboard, with no session and no model in the loop:

1. The extension builds the App's manifest: its name, the permissions of the presets asked for,
   the webhook (events, and the App's own path, `<public-url>/webhooks/github/<name>`, as its URL)
   when the bot's listener has a public URL, the redirect back to
   teleclaude, and the sign-in callbacks of the Mini Apps named for the `sign-in` preset.
2. The owner opens the form and creates the App on GitHub, for their account or an organization
   (`org`). They can still change any of it on GitHub first.
3. GitHub redirects back with a code and the `state`; a state the flow doesn't know is refused, and
   a flow takes one code.
4. The extension exchanges the code (`POST /app-manifests/{code}/conversions`) for the App's id,
   private key, webhook secret and client credentials. It writes the key to
   `<config folder>/<slug>.pem`, the client secret to `<slug>.client-secret` and the webhook secret
   to `<slug>.webhook-secret`, each mode 600 and created new (a name that is taken gets the App's
   id added; an existing file is never replaced).
5. It adds `{name, app-id, key}` (with `client-id` and `client-secret-file` for the `sign-in`
   preset, and `webhook-secret-file` when GitHub handed over a webhook secret) to the bot's
   `extensions.github.apps` in `config.yaml`: see [Editing config.yaml](#editing-configyaml).
   When the bot has `webhooks:` without a GitHub secret, the App's webhook secret also becomes
   `webhooks.github.secret-file`. When the manifest asked for a webhook (the form's Webhook on) but
   GitHub's answer has no webhook secret, the owner is told that its events won't reach the bot,
   with the URL to set; with the webhook turned off, nothing is said. With "For" a role, the App
   becomes the role's `github-app` (a new role is added with `dispatch: first-available`); the
   repositories picked are added to the bot's `extensions.github.repos`.
6. It tells the owner: the App's name, id, owner and key path; that GitHub made it for another
   account than the one chosen, when it did (the App is kept); the install button, with the
   owner's account and the repositories picked pre-selected where their ids are known
   (`.../installations/new/permissions?suggested_target_id=<id>&repository_ids[]=<id>`; the
   others are named, to tick by hand), and those a private App can't be installed on (another
   account's). Started from the form, all of this is the form's progress message rather than a
   message of its own.
7. It reads the bot's config again (`sdk.bot.reloadConfig`, the core's reload: the same parser and
   checks as at start-up), and the extension takes its new section (`onConfigChanged`): the new
   App's token source and key, the repositories and the webhook secret, at once, without a restart.
   This holds for the bot's first App too, on a bot that had no access yet. Only what can't change
   live takes a restart, and the owner is told what: `user-auth` turned on or off or its key file,
   a sandbox profile added or removed.
   The form then offers its Restart button, whose message reads "Restarted ✓" when the switchboard
   is back.
8. It checks the App, read only, right away and again on the form's Done and on each
   `installation` webhook delivery: `GET /app` with its JWT (the id, the slug and the owner as
   created), `GET /app/installations` (where it is installed), on each installation an installation
   token and `GET /installation/repositories` (which repositories it reaches, against those
   picked), and, once the bot loaded the App, a session token for a picked repository, as sessions
   get one. Each check is a ✓ or ✕ line, with GitHub's reason on a failure. Where it was installed
   also comes from the App's `installation` and `installation_repositories` webhook deliveries,
   when they reach the bot (a delivery on the App's own path, signed with its own webhook secret).

The secrets never reach a log, a reply, the store or a session: the tool, the command and the CLI
say only the App's name, id, key path and install link.

### Webhook paths

GitHub's deliveries come to two kinds of path on the bot's listener (`webhook.ts`):

- `<base-path>/webhooks/github`, the shared path: repository and organisation webhooks, and Apps
  made before Apps had paths of their own. It takes the bot-wide `webhooks.github` secret only.
- `<base-path>/webhooks/github/<name>`, an App's own path, `<name>` its name in `apps`: the hook
  URL the creation flow gives a new App. A delivery there is verified with that App's secret only
  (`webhook-secret-file`, else `<key without .pem>.webhook-secret` beside its key), whatever the
  bot-wide one is. A path naming no App of the bot's is refused (404), and so is a delivery whose
  `X-GitHub-Hook-Installation-Target-ID` names another App (403): a consistency check only, the
  path alone picks the secret.

An App made before keeps its hook on the shared path, verified with the bot-wide secret: its
deliveries pass only if its webhook secret on GitHub is that one. To move it to its own path,
change its webhook URL in its settings on GitHub to `<public-url>/webhooks/github/<name>`. The
creation flow left its secret beside its key, so nothing else changes; an App whose secret is
elsewhere names it with `webhook-secret-file`.

**Modes.** The best that can work is picked by itself; the owner can name one (`mode`):

- **exposed**, when the bot's listener has a public URL (`webhooks:` and `apps.public-url`, the
  same base the Mini Apps use): the link opens a page the bot serves (`/github/app/new`), which
  posts the manifest to GitHub; GitHub redirects to `/github/app/created`.
- **local**, on a machine with a browser: the form is a local HTML file (its path and a `file://`
  link), and a one-shot listener on 127.0.0.1, at a port the system picks, takes the redirect. It
  closes after the code, or when the flow times out (30 minutes).
- **manual**, when nothing can reach teleclaude back (a headless or remote teleclaude, and the
  owner's browser elsewhere): the bot sends the owner the form as a file. The owner creates the App,
  generates a private key on its GitHub page and sends the `.pem` to the bot in their private
  chat, with the App's ID as the caption. The switchboard takes that document before anything else
  sees it: it deletes the owner's message from Telegram at once, never stores it, never passes it
  to a session, reads it through a private temporary folder, and checks it with GitHub (`GET /app`
  with a JWT the key signs). **This is the poor way**: the key travels through Telegram's servers.
  The owner is told so when it is used, and should prefer the other modes. No webhook secret or
  client secret comes this way: set them on the App's page on GitHub if needed.

**Presets** (`PERMISSION_PRESETS`, an extensible list; several combine at the highest level):

- `sessions` (the default): contents, pull requests and issues read and write, metadata read.
- `read`: read-only, for apps' `github` routes (contents, pull requests, issues, metadata).
- `sign-in`: pull requests and issues write and metadata read, plus the callback URL of each Mini
  App named (`<app url>_tc/github/callback`), for people's sign-in, approving and commenting
  (`user-auth.actions: [approve, comment]`). An App made from an older preset, without issues,
  needs issues read and write added in its settings on GitHub before people can comment.

The webhook's events are the ones its watches use (`issues`, `pull_request`, `release`), as far as
the App's permissions allow them. The App is private (`public: false`).

**Starting it** (the owner only):

- Telegram, in the owner's private chat: `/github_app`, a pre-filled form on the switchboard's form
  engine (as `/spawn` is; an extension's form, through `sdk.forms`):

  | Field        | Default                                                     |
  | ------------ | ----------------------------------------------------------- |
  | Name         | `<bot>-sessions`, or `<bot>-<profile>[-<creator>]`; checked |
  | Owner        | the owner's account (their login from their GitHub sign-in) |
  | Purpose      | `sessions` (the presets as toggles, at least one)           |
  | For          | the bot (or a role: a defined one, or a new name)           |
  | Repositories | the bot's `repos` (the sandboxes' offered as choices)       |
  | Webhook      | on with a public URL, else off and locked                   |
  | Sign-in apps | none; shown with the `sign-in` purpose                      |
  | Mode         | the best that can work; the others locked, with why         |

  To make the App for an organization you administer, press **👤 Owner: you** and pick it, or
  press **✍️ Organization** and type its login when it isn't listed.

  `/github_app <name> [preset ...] [org:<org>] [mode:exposed|local|manual] [apps:<id>,...]
  [for:<role>] [repo:<owner/name> ...]` fills the fields and goes straight to GitHub
  when every field is clear (a name that passed the check, nothing else to look at); otherwise it
  opens the form with a note. In the exposed mode, Open GitHub is a Mini App button to the bot's
  `/github/app/open` page, which opens the manifest's page in the system browser
  (`Telegram.WebApp.openLink`); Copy the link gives it for another browser.
- A session: the `github_app_create` tool, only for the owner's own sessions (the switchboard's own
  OS user, or one in `share.trusted`); it takes `for` (a role's name) and
  `repos`, and runs the same name check; with `flow`, it tells where a started flow is (with its
  link again while it waits), and with `flow` and `cancel: true` it cancels one still waiting.
  Its answer's text carries the link (a session sees only the text); in the exposed mode the
  owner also gets it in their private chat, with an Open GitHub button to the `/github/app/open`
  page. A second flow of a name still waiting is refused, except from the owner's form, which
  takes it over: the waiting flow is cancelled (its watcher told) and its one-shot link dies.
- The CLI: `teleclaude github-app create --name=<name> [--bot=<bot>] [--preset=a,b] [--org=<org>]
  [--mode=<mode>] [--sign-in-apps=<ids>] [--for=<role>] [--repos=<owner/name,...>]`,
  run in the owner's session; it follows the flow until it ends (`--no-wait` doesn't).
  `teleclaude github-app status --flow=<id>` asks later.

**The name check** (`app-name.ts`), when the name is typed and again before GitHub: at most 34
characters and a slug GitHub keeps as it is (lower-case letters and digits, single dashes between);
no App of that name in the bot's config and no key file `<slug>.pem`; then GitHub, with the bot's
configured token when it has one, else unauthenticated: `GET /apps/<slug>` (a public App: taken)
and `GET /users/<slug>` (an account of that name other than the owner's: GitHub refuses it). A
failing call is "couldn't check", which doesn't block. Another account's private App can't be seen:
when GitHub's page refuses the name, the owner presses "GitHub said the name is taken" (or the
flow times out), and the form comes back with the name marked and the suggestions offered.

**Gaps.** With several Apps, status names, for each App, the bot's `repos` it isn't installed on,
besides the repositories none of them is on.

#### Editing config.yaml

Creating an App is the first time teleclaude edits the hand-written `config.yaml` (it otherwise
writes only `managed-bots.yaml`). It goes carefully:

- the file is edited as a YAML document (the `yaml` library), so its comments and layout stay;
- an App whose name the bot already has is refused, before anything is created on GitHub and again
  when writing;
- the new text is checked as the switchboard would load it (the bot's section, and its GitHub section
  as the extension parses it) before anything is written;
- a backup, `config.yaml.bak-<YYYYMMDD-HHMMSS>` (mode 600, never replacing one), is written first;
- the new file goes in through a private temporary file and a rename, keeping the file's mode;
- the file is read and checked again, and if it doesn't load the backup goes back.

The App goes where the bot's GitHub access is: `extensions.github`, or the older bot-level
`github:` when the section still has it. "For"'s binding goes where `roles:` is: the bot's
section, or its settings file (`settings:`) when that has `roles:`, which then gets its own backup
and the same checks; if it can't be written, `config.yaml` is put back too. The repositories go to
the bot's `extensions.github.repos`. Unticking a configured repository asks first; removing takes
it out of that list. A bot from
`managed-bots.yaml` is refused: add the App by hand there. Once written, the config is reloaded
(see above); an App added by hand is loaded the same way with `/teleclaude reload`.

### Using an existing App

`app-existing.ts`, with `AppCreator.useExisting` in `app-create.ts`: an App that already exists on
GitHub becomes one of the bot's. The owner names it ("Use an existing App" in the `/github_app`
form, or `/github_app use:<ref>`; the `github_app_use` tool, the owner's own sessions; `teleclaude
github-app use <ref>`). The name is untrusted text: `parseAppRef` takes a numeric App ID, a name
(made a slug as GitHub makes one), or a link on `github.com` only (`/apps/<slug>`,
`/settings/apps/<slug>`, `/organizations/<org>/settings/apps/<slug>`, with or without the scheme;
no credentials, port or other host). A slug is looked up with GitHub's public `GET /apps/{slug}`
(no auth): its id, name and owner. A private App isn't there: the owner gives its ID, and the key
decides. An App whose name the config already has is refused before anything is asked.

The owner confirms: in the form, its own view; from a session or the CLI, a message in the owner's
private chat with **Use it** and **No** (callback buttons only the owner's press counts on; the
question is in memory, so a restart makes it too old). Then the owner gets a one-time secret link
(`sdk.links.secret`) whose page takes the App's key file (a secret link's file picker, up to 64 KB).
The key is written once, mode 600, under a random name in the bot's secrets folder; no session is
told its path. The extension reads it and deletes that file at once, then `useExisting`:

1. signs a JWT with the key for the App's id and asks `GET /app`: GitHub must answer with that id
   (and the slug looked up, when there was one), else the key is refused, nothing is written, and
   the owner is told why (GitHub's 401 for a key of another App);
2. saves the key as `<config folder>/<slug>.pem`, mode 600, created new; a file of that name with
   the same key is kept, one with another key (or not a plain file) is refused;
3. adds `{name: <slug>, app-id, key}` to `extensions.github.apps` (`addGithubApp`: the backup,
   edit and checks of [Editing config.yaml](#editing-configyaml)), and reloads the config, so the
   bot uses it without a restart;
4. tells the owner the App, the key's path, the config's backup and the install link.

The key reaches no message, log, store, tool answer or session. The App's webhook secret and client
secret aren't asked for: an existing App's webhook (`webhook-secret-file`) and sign-ins (`client-id`,
`client-secret-file`) are set in its entry by hand. Only the bot's owner adds Apps (a tenant's
admin, for a tenant).

### A token through a secret link

`token-link.ts`: `/github_token` (the owner, in their private chat), the `github_token_link` tool
(the owner's own sessions) and `teleclaude github-app token` send the owner a one-time secret link
through the switchboard's own secret links (`sdk.links.secret`, the machinery of
[`secret_link`](../../docs/one-shot-links.md#secret-links); none without `apps.public-url`). The
token is written once, mode 600, to `github-token` in the bot's secrets folder (replaced whole by
the next one); the switchboard hands the extension only its path. The extension then sets
`token-file` to it in `config.yaml` (`setGithubTokenFile` in `config-edit.ts`: the same backup,
edit and checks as an App's entry; a `token-env` or `token-command` there goes, with
`token-ttl-minutes`), reloads the config, forgets a token it read before (the same file again is
no config change), asks GitHub whose the token is (`GET /user`), and tells the owner. The token
reaches no message, log, store, tool answer or session: the session that asked is told the path,
as with its own secret links. A link used after a restart writes the file, but the config isn't
edited: send `/github_token` again.

Only the bot's owner sets its token, as only the owner creates its Apps; for a tenant
([tenants](../../docs/design/tenants.md)) that is the tenant's admin, each tenant having its own
switchboard.

### Whom sessions act as

- **No access yet** (no App, no token): sessions are refused, with the reason and how to give the
  bot access.
- **No App:** sessions get the bot's configured token (`token-env`, `token-file` or
  `token-command`) as it is, through the tool result and `teleclaude git-credential`. Whose it is
  the extension can't know, so `doctor`, status and the answers name it by its source ("the bot's
  configured GitHub token (token-command)").
- **With an App:** sessions get installation tokens the extension mints, and act as the App's bot.
  A token is narrowed to the one repository asked for and carries every permission the App's
  installation grants there; it is minted once per App and repository and handed out until five
  minutes before it expires. Which App is [the session's roles', else the bot's
default](../../docs/github-tokens.md#which-app). When none of the bot's Apps is installed on a
  configured repository, a session that named no App (not a sandbox's) gets the bot's configured token if it has one, with a note saying so (and status
  names those repositories), else a refusal saying to install the App there.
- **Only configured repositories:** a token for a repository outside `repos` is refused, with or
  without Apps.

Both are built (`session-tokens.ts`, the `github_token` tool, and `teleclaude git-credential` and
`teleclaude github-token` in the core, which pass the session they run in); the guide is
[GitHub tokens for sessions](../../docs/github-tokens.md). Any attached session may ask; only
`share.users` and `share.trusted` gate who attaches. Outside any session, only the owner's own
connection may ask, naming the App.

- **With an App, acting for the user (opt-in), later:** when the user signed in through the App, the App
  can act on the user's behalf. The extension gets the user's short-lived tokens from the App,
  refreshes them, and hands them to sessions the same way.
