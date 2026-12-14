# The GitHub extension

teleclaude's GitHub support, as an extension of the sidecar ([the design of
extensions](../../docs/design/extensions.md)): repository watches, the webhook endpoint
`<base-path>/webhooks/github`, the `github` and `github-user` app route types, the Approve button,
and GitHub access for sessions.

## Config

Everything is per bot:

- `extensions.github`, in the private config file only: the bot's GitHub Apps (`apps`, a list of
  `{name, app-id, key, client-id?, client-secret-file?}`, the one place an App is described), a
  token of the owner's choosing for a bot without Apps (`token-env`, `token-file` or
  `token-command`), `repos`, and `user-auth` (`key-file` and `actions`). It was the bot's `github:`,
  which is still read, with a warning in status and doctor saying where it moved. There is no
  top-level `github:`: a config with one is refused, naming `extensions.github.apps`. The older
  `user-auth.client-id` and `client-secret-file` are still read, with a warning to move them to the
  App's entry;
- `watch.github`, with its repositories, `budget`, `interval` and `approve-button`. Its events are
  issues and pull requests (`poll.ts`, one request per poll) and, when a watch names
  `release-published`, releases (a second request, its own cursor under `releases:<repo>`);
  webhooks take `issues`, `pull_request` and `release` deliveries;
- `webhooks.github`, with its secret;
- the apps' `github` and `github-user` route types.

The extension is on for a bot when one of these is present in that bot's config:
`extensions.github` (or `github:`), `watch.github` or `webhooks.github`. A mistake in
`extensions.github` turns only the extension off, shown in status and doctor.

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
- **Choosing an App is the caller's:** a session names the App (`app` in `github_token`, `--app`
  on `teleclaude git-credential` and `github-token`); a page names the App people sign in through
  (`githubApp`). Only a caller that names none gets a default: the first of the bot's Apps
  installed on the repository, or for sign-in the bot's only App with a client id.
- **Identity per role** comes later: an App bound to a role, through the extension's own config
  keyed by role (deterministic, unlike a role instruction). The SDK tells the extension the roles
  of the session that calls it. Once a binding is in place, a session's request that names no App
  uses the App bound to the session's role. For now, all the sessions on a bot share its identity.
- **Sign-in** for people (the board, the Approve button) uses the App the page names, among the
  bot's Apps with a client id. A link remembers its App, so refreshes and sign-out use the same
  one. The board app is an optional example; a user may build an app of their own instead.

### Creating an App

The extension helps create an App through GitHub's
[manifest flow](https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-from-a-manifest):

1. The extension builds the App's manifest: name, permissions, webhook URL and events.
2. The user opens the link and creates the App on GitHub, for their account or an organization.
3. GitHub redirects back with a code. The redirect goes to localhost when teleclaude runs on the
   user's own computer, or straight to the extension's endpoint when the bot is tunnelled.
4. The extension exchanges the code for the App's id, private key, webhook secret and client
   credentials, saves the key to a file and writes its path into the config.

- **Where it starts:** from Telegram (the owner), from the session or from the CLI, all as the
  extension's commands.
- **Permissions:** presets, kept as an extensible list. The user can change them on GitHub before
  creating the App.
- **Installing:** after creation, the extension sends the App's install link, and it points out the
  gaps between `github.repos` and the App's installations.

### Whom sessions act as

- **No App:** sessions get the bot's configured token (`token-env`, `token-file` or
  `token-command`) as it is, through the tool result and `teleclaude git-credential`. Whose it is
  the extension can't know, so `doctor`, status and the answers name it by its source ("the bot's
  configured GitHub token (token-command)").
- **With an App:** sessions get installation tokens the extension mints, and act as the App's bot.
  A token is narrowed to the one repository asked for and carries every permission the App's
  installation grants there; it is minted once per App and repository and handed out until five
  minutes before it expires. When none of the bot's Apps is installed on a configured repository,
  a session that named no App gets the bot's configured token if it has one, with a note saying so (and status
  names those repositories), else a refusal saying to install the App there.
- **Only configured repositories:** a token for a repository outside `repos` is refused, with or
  without Apps.

Both are built (`session-tokens.ts`, the `github_token` tool, and `teleclaude git-credential` and
`teleclaude github-token` in the core); the guide is
[GitHub tokens for sessions](../../docs/github-tokens.md). Any attached session may ask; only
`share.users` and `share.trusted` gate who attaches.

- **With an App, acting for the user (opt-in), later:** when the user signed in through the App, the App
  can act on the user's behalf. The extension gets the user's short-lived tokens from the App,
  refreshes them, and hands them to sessions the same way.
