# GitHub commands

The GitHub extension's commands: in a terminal and in Telegram. How the bot gets GitHub access,
and what sessions do with it, is in [GitHub tokens](github-tokens.md); the rest of teleclaude's
commands are in the [command reference](command-reference.md).

## In a terminal: `teleclaude`

| Command                                                 | What it does                                                                                                                                                                 |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `teleclaude git-credential` / `teleclaude github-token` | GitHub tokens for git and gh ([GitHub tokens](github-tokens.md))                                                                                                             |
| `teleclaude github-app create\|status`                  | Create a GitHub App for the bot (`--for`, `--repos`), or ask how a flow went ([GitHub tokens](github-tokens.md#setting-it-up-with-a-github-app))                             |
| `teleclaude github-app token`                           | Send the owner a one-time private link to enter the bot's GitHub token ([GitHub tokens](github-tokens.md#setting-it-up-with-a-token))                                        |
| `teleclaude github-app use <name\|link\|id>`            | Use a GitHub App that already exists: the owner confirms it and picks its key on a one-time private link ([GitHub tokens](github-tokens.md#setting-it-up-with-a-github-app)) |

## In Telegram

| Command                    | Who | What it does                                                                                                                                                                                                        |
| -------------------------- | --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/github_app [<name> ...]` | you | Create a GitHub App for the bot, through a pre-filled form, or use one you already have (the GitHub extension; [GitHub tokens](github-tokens.md#setting-it-up-with-a-github-app))                                   |
| `/github_token`            | you | Hand the bot its GitHub token through a one-time private link; the bot sets `extensions.github.token-file` and uses it at once (the GitHub extension; [GitHub tokens](github-tokens.md#setting-it-up-with-a-token)) |

`/github_app` (the GitHub extension's) opens a form with every field of the new GitHub App filled
in: its name (checked before you leave Telegram), its owner, its purpose, whom it is for (the bot,
a sandbox profile or a creator), the repositories, the webhook, the sign-in apps and the mode. Its
action takes you to GitHub, then shows the App created, a button to install it with the
repositories ticked, Done to see where it was installed, and a restart to load it.
`/github_app <name> [preset ...] [org:<org>] [mode:<mode>] [apps:<id>,...] [for:<profile>[/<creator>]]
[repo:<owner/name> ...]` fills the fields, and goes straight to GitHub when all of them are clear.
Its **Use an existing App** (or `/github_app use:<name|link|id>`) takes an App you already have on
GitHub instead: you confirm it, pick its private key on a one-time private link, and the bot checks
the key, saves it and adds the App.

If a session of yours started creating an App of the same name and its link still waits,
`/github_app` takes it over: that flow is cancelled, its link stops working, and the form's own
flow starts. A session can cancel such a flow itself too (`github_app_create` with `flow` and
`cancel`).
