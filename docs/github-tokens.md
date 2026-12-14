# GitHub tokens for sessions

Sessions attached to a bot can get GitHub tokens from it, so they can push and open pull requests
without keys of their own. That includes sessions of other OS users through a
[shared sidecar](multi-user-and-hosts.md) and sessions on other hosts over SSH. The bot's GitHub
extension hands them out in one of two ways:

- **With a GitHub App** (`extensions.github.app`): an installation token of the App installed on
  the repository, narrowed to that one repository, with every permission the installation grants.
  The session acts as the App's bot (`my-app[bot]`) on GitHub. Tokens last an hour; the sidecar
  mints one per repository and hands it out until five minutes before it expires.
- **Without an App:** the bot's own token (`token-file`, `token-env` or `token-command`), as it
  is. The session acts as you on GitHub. Status and doctor say so plainly.

Only the repositories the bot is configured for (`extensions.github.repos`) get a token; any other
is refused, whatever is installed. On a configured repository none of the bot's Apps is installed
on, the session gets the bot's own token instead, if it has one, and is told so: the tool's answer
and `teleclaude git-credential` (on stderr) say the token is yours because no App is installed
there, and status names those repositories. Without a token of its own, the session is refused and
told to install the App there. A session that names an App gets that App or a refusal, never your
token.

Any session attached to the bot may get one; the only gates are who may attach at all
(`share.users`, `share.trusted`).

## Setting it up with a GitHub App

1. **Create the App** (GitHub → Settings → Developer settings → GitHub Apps → New GitHub App), with
   the repository permissions your sessions need, such as _Contents_, _Pull requests_ and _Issues_
   (read and write), and _Metadata_ (read). Note its numeric **App ID**.
2. **Install it** on the repositories the sessions work on.
3. **Generate a private key** and keep it where only you can read it:
   `chmod 600 ~/.config/teleclaude/my-app.pem`.
4. **Configure it** in `~/.config/teleclaude/config.yaml`: define the App once at the top level, and
   name it in each bot that uses it:

   ```yaml
   github:
     apps:
       my-app: { app-id: 123456, key: ~/.config/teleclaude/my-app.pem }
   telegram:
     my_bot:
       extensions:
         github:
           app: my-app # or a list: the first installed on a repository wins
           repos: [owner/name] # the repositories sessions get tokens for
   ```

5. **Restart the sidecar.** `/teleclaude status` shows a line saying the sessions act as the App.

With several Apps installed on the same repository, the first in the bot's list wins, unless the
session names another (`app` in `github_token`, `--app` on the command line).

## Using it in a session

- **The `github_token` tool** answers with the token, whose it is and when it expires. With an App,
  name the repository: `repo: owner/name`.
- **git:** let git ask teleclaude itself. Once per clone (or `--global`):

  ```sh
  git config credential.https://github.com.helper '!teleclaude git-credential --bot=my_bot'
  git config credential.https://github.com.useHttpPath true
  ```

  `useHttpPath` lets git tell the helper which repository it is pushing to. git runs the helper in
  the session's shell, so it asks as that session (`CLAUDE_CODE_SESSION_ID`); the session must be
  attached to the bot.
- **gh:** `GH_TOKEN="$(teleclaude github-token --bot=my_bot --repo=owner/name)" gh pr create ...`.

`teleclaude` is on `PATH` in Claude Code sessions with the plugin (its `bin/teleclaude`);
`/teleclaude install-cli` puts a launcher in `~/.local/bin` for other shells. ctl serves the same
request: `node ctl.mjs github-token --session=<id> --repo=owner/name`.

Tokens are kept out of logs. A session still sees its token in the tool's result: keep it out of
files, commits and messages.

## The token script

`scripts/github-app-token.mjs`, shipped with releases, prints an installation token of an App for one
repository, for a bot's `token-command` or anything else. Without `--permissions` the token has
every permission the installation grants; `--permissions=metadata,contents:write` narrows it (a
bare name reads). See [Mini Apps](apps.md#a-github-app-instead-of-a-personal-token).
