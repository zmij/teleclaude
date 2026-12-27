# GitHub tokens for sessions

Sessions attached to a bot can get GitHub tokens from it, so they can push and open pull requests
without keys of their own. That includes sessions of other OS users through a
[shared switchboard](multi-user-and-hosts.md) and sessions on other hosts over SSH. The bot's GitHub
extension hands them out in one of two ways:

- **With GitHub Apps** (`extensions.github.apps`): an installation token of one of the bot's Apps,
  narrowed to that one repository, with every permission the installation grants. The extension
  mints it itself from the App's key. The session acts as the App's bot (`my-app[bot]`) on GitHub.
  Tokens last an hour; the switchboard mints one per repository and hands it out until five minutes
  before it expires.
- **Without an App:** the bot's configured token (`token-file`, `token-env` or `token-command`), as
  it is. Whose token that is, teleclaude can't know: the session acts on GitHub as whoever it
  belongs to. Status, doctor and the answers name it by its source, e.g. "the bot's configured
  GitHub token (token-command)".

Neither is needed to turn the extension on: `extensions: { github: {} }` starts it with **no GitHub
access yet**. It can then create the bot's first App (`/github_app`) or take a token
([through a private link](#setting-it-up-with-a-token)), and whatever needs access says why it has
none: `github_token` and `teleclaude git-credential` answer "no GitHub access yet: give the bot a
token (/github_token ...) or a GitHub App (/github_app ...)", apps' `github` routes answer 503 with
the same reason, and status and doctor say the extension is on with no access yet. Watches of public
repositories need no access, and keep working. Adding Apps or a token source to
`extensions.github` and reloading the config ([`/teleclaude reload`](configuration.md#reloading-the-config))
gives the extension access at once, and taking them away takes it away, without a restart.

The extension's commands, in a terminal and in Telegram, are listed in
[GitHub commands](github-commands.md).

## Setting it up with a token

Without an App, the bot hands sessions a token of yours (a personal access token, say). **The quick
way: hand it to the bot through a private link.** As the owner, in your private chat with the bot,
send `/github_token` (or ask a session of yours, its `github_token_link` tool; or, in a shell in a
session attached to the bot, `teleclaude github-app token --bot=my_bot`). The bot sends you a
[one-time secret link](one-shot-links.md#secret-links): you enter the token on its page, and it goes
to the bot's machine only, written once to `github-token` in the bot's secrets folder (mode 600).
The bot then sets `extensions.github.token-file` to that file in `config.yaml` (after a backup,
keeping your comments; a `token-env` or `token-command` there goes, as there is one token source),
reads its config again and uses the token at once, with no restart, and tells you whose it is on
GitHub. The token never passes through Telegram, the bot's store, its logs, or any session: they get
the file's path at most. Send `/github_token` again to replace it.

Only the bot's owner hands the bot its token, as only the owner creates its Apps; for a
[tenant](design/tenants.md), that is the tenant's admin, as each tenant has its own switchboard.
The link needs the bot's one-shot links (`apps.public-url`). The session tools for it
(`github_token_link`, `github_app_create` and `github_app_use`) are the owner's own sessions' only
(the switchboard's OS user's, or a `share.trusted` user's): other users' sessions and sandboxes
don't see them, and are refused them.

**By hand:** set one of `token-file` (a file only you can read), `token-env` (an environment
variable of the switchboard's) or `token-command` (a program that prints it, run again after
`token-ttl-minutes`) in `extensions.github` ([configuration](configuration.md)), then reload the
config.

## Which App

**Apps are bound to roles.** A role's `github-app:` (in [`roles:`](configuration.md#roles)) names
one of the bot's Apps; every session holding the role acts as that App. The switchboard knows which
session asks (`github_token` is called by a session; `teleclaude git-credential` and
`teleclaude github-token` pass the session they run in, `CLAUDE_CODE_SESSION_ID`, which Claude Code
sets in every session's shell), and the extension picks the App in this order:

1. **The session's roles' Apps**, in the order it holds the roles: the first one installed on the
   repository.
2. **The bot's default App** for the repository: the first of the bot's Apps (in the order of
   `apps`) installed there. A session whose role's App isn't installed there is told so.
3. **The bot's configured token**, on a configured repository no App is installed on (below).

The answer says which App it is and why ("the App of your role reviewer", "the bot's default App
for owner/name"). The owner's own sessions may still name an App (`app` in `github_token`, `--app`
on the commands); so may other sessions that aren't sandboxes. A sandbox session never names
another App than its roles', never gets the configured token, and, when its roles' App isn't
installed on the repository, is refused rather than given another App.

**Outside any session** (a shell of your own): `teleclaude git-credential` and
`teleclaude github-token` are refused unless they name the App (`--app`), and only on the owner's
own connection to the switchboard (your OS user, or a trusted one's).

**In a sandbox profile's session**, the harness's sandbox allows no socket, so both commands read
a file the sandbox runner keeps fresh with the session's own tokens (`TELECLAUDE_GIT_TOKENS`)
instead of asking the switchboard; `github-token` then needs `--repo` and takes no `--app`. See
[Sandboxes](sandboxes.md#the-runner).

Only the repositories the bot is configured for (`extensions.github.repos`) get a token; any other
is refused, whatever is installed. On a configured repository none of the bot's Apps is installed
on, a session that named no App (not a sandbox's) gets the bot's configured token instead, if it has one, and is told
so: the tool's answer and `teleclaude git-credential` (on stderr) say no App is installed there and
which configured token this is, and status names those repositories. Without a configured token,
the session is refused and told to install the App there. A session that names an App gets that App
or a refusal, never the configured token.

Any session attached to the bot may get one; the only gates are who may attach at all
(`share.users`, `share.trusted`).

## Setting it up with a GitHub App

**The quick way: let the bot create it.** The bot's GitHub extension runs GitHub's manifest flow
itself: it builds the App's manifest, you create the App on GitHub with one click, and the bot
saves the App's key (mode 600), adds the App to the bot's `extensions.github.apps` in `config.yaml`
(after a backup, keeping your comments), with the repositories you picked, reads its config again so
it uses the App at once (no restart), checks the App on GitHub, and offers to install it. Start it
as the owner:

- in Telegram, in your private chat with the bot: `/github_app`. It opens a form with every field
  filled in (the name, the owner, the purpose, whom it is for, the repositories, the webhook, the
  sign-in apps, how to create it), a button per field to change it, and **Create on GitHub**.
  `/github_app my-app` fills the name (and more: `org:<org>`, presets,
  `for:<role>`, `repo:<owner/name>`, and `mode:exposed|local|manual`: through the
  bot, in a browser on its machine, or by hand), and goes straight to GitHub when everything is
  clear;
- in a session of yours: ask it to create the App (the `github_app_create` tool). With a public
  URL the session gets the link, and the bot sends it to your private chat too, with an **Open
  GitHub** button. The session can cancel a flow that still waits (`flow` with `cancel`), and
  `/github_app` for the same name takes it over: the waiting flow is cancelled and its link stops
  working;
- in a shell, in a session attached to the bot: `teleclaude github-app create --name=my-app
  --bot=my_bot` (with `--for=<role>` and `--repos=<owner/name,...>`).

The name is checked before you leave Telegram: GitHub's limits, the bot's config, and GitHub
itself (another account's public App, or an account of that name). Another account's private App
can't be seen from outside: if GitHub's page still refuses the name, press "GitHub said the name is
taken", and the form comes back with the name marked and other names suggested.

**Signed in to GitHub, as the right account.** GitHub's page creates the App for whoever is signed
in there. The form says which account that should be: your login when you've
[signed in to GitHub through the bot](apps.md#github-sign-in) (or typed it in the Owner field), or
an admin of the organization you picked. With a public URL, **Open GitHub** opens a small page of
the bot's that sends you on to your system browser, where you're usually signed in (Telegram's own
browser usually isn't); **Copy the link** gives the link for any other browser. If GitHub sent you to
sign in and came back without the form, **Open GitHub again**: the flow still waits. If the App was
made for another account anyway, the bot says so and keeps it: use it, or delete it on GitHub and
create it again.

**For a role.** "For" picks the bot (no binding: sessions get the bot's default App) or a role:
one the bot defines, or a new name, which is added to `roles:` with `dispatch: first-available`.
The App becomes the role's `github-app` (written in the file that holds `roles:`, `config.yaml` or
the bot's settings file), so every session holding the role acts as it, sandbox sessions included
through the roles their profile and creator give them
([Creators and sandboxes](configuration.md#creators-and-sandboxes)). The repositories picked go to
the bot's `extensions.github.repos`; the sandboxes' repositories are offered as choices. Unticking a
repository that is already configured asks whether to remove it from the config too.

**From a session.** A session holding a role with `settings: true` can change the bindings itself
with the GitHub extension's settings tools: `github_app_bind` (an App to a role, `create: true` for
a new role), `github_app_unbind`, `github_repos` and `github_app_bindings`
([the extension's README](../extensions/github/README.md#settings-tools)).

**After it is created**, the bot reads its config again: the new App mints tokens for sessions,
and its webhook deliveries verify, without a restart. The progress message then shows read-only
checks of the App, a ✅ or ❌ each, with GitHub's reason on a failure: GitHub knows the App (its id,
slug and owner as created), where it is installed, which repositories it reaches against those you
picked, and that the bot itself mints its tokens. It offers **Install on GitHub** (GitHub's install
page, with your account and the repositories picked ticked where GitHub can tell them) and **Done**
(the checks again; with the App's webhook the bot hears the installation by itself and checks
again). Only when the reload couldn't load the App (a role changed beyond its App, say)
does it say why and offer **Restart**; the message then reads "Restarted ✓" with the new version
once the switchboard is back.

The bot needs the GitHub extension on (`extensions: { github: {} }` is enough to start). The modes
(a page the bot serves when it has a public URL, a local file and a 127.0.0.1 listener, or, as a
last resort, sending the bot the key), the permission presets and how the config is edited are in
[the extension's README](../extensions/github/README.md#creating-an-app).

**Using an App you already have.** Instead of a new App, give the bot one that exists on GitHub:

- in Telegram: `/github_app`, then **Use an existing App** (or `/github_app use:<name|link|id>`);
- in a session of yours: the `github_app_use` tool;
- in a shell, in a session attached to the bot: `teleclaude github-app use <name|link|id> --bot=my_bot`.

Name it by its name, any link to it (`github.com/apps/my-app`, its settings page
`github.com/settings/apps/my-app`, or an organization's
`github.com/organizations/<org>/settings/apps/my-app`), or its numeric App ID (on its page, under
About). The bot looks it up on GitHub (its public page: its ID, name and owner) and asks you to
confirm: "Use My App (my-app, ID 123456) by you?", in the form, or with buttons in your private chat
when a session or the shell asked. A private App isn't shown by name: give its ID, and the key
decides which App it is.

Then the bot sends you a [one-time secret link](one-shot-links.md#secret-links). Generate a private
key on the App's settings page on GitHub (under Private keys; a `.pem` file downloads) and pick that
file on the link's page. It goes to the bot's machine only, never through Telegram. The bot reads
it, deletes the link's file at once, and checks the key with GitHub: it signs a JWT with it and asks
GitHub for the App (`GET /app`). Only when GitHub answers with that App's ID (and name) does it
save the key, mode 600, as `<name>.pem` beside `config.yaml` (as a created App's key is; a file of
that name with another key is never replaced), add the App to `extensions.github.apps` (after a
backup, under its name on GitHub) and read its config again, so the bot uses it at once. Otherwise
nothing is written and you're told why. The App must be installed on the repositories, and they
listed in `extensions.github.repos`, for sessions to get its tokens. Its webhook secret and client
secret (for a webhook or sign-ins) are set by hand: `webhook-secret-file` and `client-id` with
`client-secret-file` in its entry. Only the bot's owner adds Apps, and the link needs the bot's
one-shot links (`apps.public-url`).

**By hand:**

1. **Create the App** (GitHub → Settings → Developer settings → GitHub Apps → New GitHub App), with
   the repository permissions your sessions need, such as _Contents_, _Pull requests_ and _Issues_
   (read and write), and _Metadata_ (read). Note its numeric **App ID**.
2. **Install it** on the repositories the sessions work on.
3. **Generate a private key** and keep it where only you can read it:
   `chmod 600 ~/.config/teleclaude/my-app.pem`.
4. **Configure it** in `~/.config/teleclaude/config.yaml`, in the `apps` list of each bot it is
   bound to (an App's settings belong to the bot; there is no top-level `github:`):

   ```yaml
   telegram:
     my_bot:
       extensions:
         github:
           apps:
             - name: my-app # what sessions name it by (app, --app)
               app-id: 123456
               key: ~/.config/teleclaude/my-app.pem
             # - name: other-app # more Apps: sessions pick one by name
             #   app-id: 654321
             #   key: ~/.config/teleclaude/other-app.pem
           repos: [owner/name] # the repositories sessions get tokens for
   ```

   No `token-command` is needed: the extension mints the App's tokens itself. The same entry takes
   `client-id` and `client-secret-file` when people [sign in](apps.md#github-sign-in) through it.

5. **Reload the config** (`/teleclaude reload`), or restart the switchboard. `/teleclaude status`
   shows a line saying the sessions act as the App.

## Using it in a session

- **The `github_token` tool** answers with the token, what it is (which App, or the bot's configured
  token and its source), why it is that one, and when it expires. With Apps, name the repository
  (`repo: owner/name`); the App is your roles', else the bot's default ([Which App](#which-app)).
- **git:** let git ask teleclaude itself. Once per clone (or `--global`):

  ```sh
  git config credential.https://github.com.helper '!teleclaude git-credential --bot=my_bot'
  git config credential.https://github.com.useHttpPath true
  ```

  `useHttpPath` lets git tell the helper which repository it is pushing to. git runs the helper in
  the session's shell, so it asks as that session (`CLAUDE_CODE_SESSION_ID`); the session must be
  attached to the bot, and the App is its roles'.
- **gh:** `GH_TOKEN="$(teleclaude github-token --bot=my_bot --repo=owner/name)" gh pr create ...`.

`--app=<name>` names an App instead (the owner's sessions, and from a shell outside any session).

`teleclaude` is on `PATH` in Claude Code sessions with the plugin (its `bin/teleclaude`);
`/teleclaude install-cli` puts a launcher in `~/.local/bin` for other shells. ctl serves the same
request: `node ctl.mjs github-token --session=<id> --repo=owner/name`.

Tokens are kept out of logs. A session still sees its token in the tool's result: keep it out of
files, commits and messages.

## The token script

`scripts/github-app-token.mjs`, shipped with releases, prints an installation token of an App for one
repository, for scripts and tools outside teleclaude. A bot doesn't need it: an App goes in the
bot's `extensions.github.apps`, and the extension mints its tokens itself. Without `--permissions`
the token has every permission the installation grants; `--permissions=metadata,contents:write`
narrows it (a bare name reads).
