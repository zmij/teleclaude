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

**Which App is the caller's choice.** A session names the App it acts as: `app` in `github_token`,
`--app` on `teleclaude git-credential` and `teleclaude github-token`. Only when it names none does a
default apply: the first of the bot's Apps (in the order of `apps`) installed on the repository.

Only the repositories the bot is configured for (`extensions.github.repos`) get a token; any other
is refused, whatever is installed. On a configured repository none of the bot's Apps is installed
on, a session that named no App gets the bot's configured token instead, if it has one, and is told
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
(after a backup, keeping your comments) and sends you the install link. Start it as the owner:

- in Telegram, in your private chat with the bot: `/github_app my-app` (add presets, `org:<org>`
  or `mode:<mode>`; `/github_app` alone says how);
- in a session of yours: ask it to create the App (the `github_app_create` tool);
- in a shell, in a session attached to the bot: `teleclaude github-app create --name=my-app
  --bot=my_bot`.

The bot needs the GitHub extension on (`extensions: { github: {} }` is enough to start). Then
install the App where the bot tells you, list the repositories in `extensions.github.repos`, and
restart the switchboard. The modes (a page the bot serves when it has a public URL, a local file and a
127.0.0.1 listener, or, as a last resort, sending the bot the key), the permission presets and how
the config is edited are in [the extension's README](../extensions/github/README.md#creating-an-app).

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

5. **Restart the switchboard.** `/teleclaude status` shows a line saying the sessions act as the App.

## Using it in a session

- **The `github_token` tool** answers with the token, what it is (which App, or the bot's configured
  token and its source) and when it expires. With Apps, name the repository (`repo: owner/name`)
  and the App (`app: my-app`); without `app`, the first of the bot's Apps installed there.
- **git:** let git ask teleclaude itself. Once per clone (or `--global`):

  ```sh
  git config credential.https://github.com.helper '!teleclaude git-credential --bot=my_bot --app=my-app'
  git config credential.https://github.com.useHttpPath true
  ```

  `useHttpPath` lets git tell the helper which repository it is pushing to. git runs the helper in
  the session's shell, so it asks as that session (`CLAUDE_CODE_SESSION_ID`); the session must be
  attached to the bot.
- **gh:** `GH_TOKEN="$(teleclaude github-token --bot=my_bot --repo=owner/name --app=my-app)" gh pr create ...`.

Leave `--app` out to get the default (the first of the bot's Apps installed on the repository).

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
