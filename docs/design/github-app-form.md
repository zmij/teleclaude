# Creating a GitHub App from a form: design

Status: steps 1 to 3 built (the form, the steps after creation, the tool and the CLI); see
[As built](#as-built). It builds on the form engine that the `/spawn` form brings
([spawning](spawning.md), [runner extensions](runner-extensions.md)), on
[dialogues](dialogs.md), and on the GitHub extension's App creation
([the extension's README](../../extensions/github/README.md#creating-an-app),
[GitHub tokens](../github-tokens.md)). It also uses [creators and sandboxes](sandboxes.md).

Today `/github_app <name> [preset ...] [org:<org>] [mode:exposed|local|manual] [apps:<id>,...]` is
a one-line command:

- **You have to know too much.** The owner must know the presets, the modes and the Mini App ids
  in advance.
- **A taken name fails late.** It is found out only when GitHub refuses it, after the owner has
  left Telegram for GitHub's page.
- **Setup is unfinished.** After the App is made, the owner still installs it by hand, adds the
  repositories to the config, and restarts the switchboard.
- **GitHub sign-in is assumed.** Nothing helps the owner be signed in to GitHub, as the right
  account, in the browser that opens GitHub's page.
- **Sandboxes aren't covered.** There's no way to make an App for a sandbox profile or a creator.

This design turns `/github_app` into a pre-filled form, like `/spawn`, on the same engine.

## Goals and non-goals

Goals:

- **One form engine:** `/spawn` and `/github_app` are both definitions on top of the switchboard's
  form engine, with no copied form code.
- **Pre-filled:** every field has a default. A plain `/github_app` with a name is one tap from done.
- **Signed in to GitHub, as the right account:** the owner is sent to a browser where they're
  signed in, told which account GitHub will expect, and told when the App was made for another.
- **The name checked early:** before the owner leaves Telegram, and caught on GitHub's side when
  the early check can't know.
- **Finished setup:** the App installed on the right repositories, the config updated and the
  switchboard restarted, each a button rather than a manual step.
- **Roles:** an App for a role (sandboxes included, through the roles their profiles and creators
  give them), written as the role's `github-app`, a new role added when needed. (It was first built
  for sandbox profiles and creators; Apps moved to roles, so that the same binding serves every
  session holding the role.)

Non-goals:

- **Changing the manifest flow itself.** Modes, secrets and key handling stay as built.
- **Public Apps.** Apps stay private (`public: false`).
- **Editing an existing App's permissions,** which is done on GitHub.

## The form engine

The engine comes with `/spawn` (spawning step 3). Briefly, what this form uses:

- **The message:** one message listing every field and its current value, with a button per field.
- **Pickers:** choices, toggles, paged lists, and locked entries that show why they're locked.
- **Typed fields:** a dialogue with a forceReply prompt; the form is sent again at the bottom when
  the answer comes.
- **Validation:** per field, and possibly async, with its error shown on the field. The action
  button stays locked while a field is in error.
- **Buttons and progress:** Back, Cancel, and one action button; then a progress message that is
  edited as the action goes.
- **Arguments:** they fill fields in. A check decides whether to act at once or open the form.

## The fields

| Field        | Default                                                        | Picker                                                                             |
| ------------ | -------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Name         | a suggestion: `<bot>-sessions`, or `<bot>-<role>`              | typed, with up to three suggestions as buttons; checked ([below](#the-name-check)) |
| Owner        | the owner's account                                            | the account, or one of the organizations of the bot's configured repositories      |
| Purpose      | `sessions`                                                     | the presets as toggles: `sessions`, `read`, `sign-in`; at least one                |
| For          | the bot                                                        | the bot, a role the bot defines, or a new role's name (typed)                      |
| Repositories | the bot's `repos`                                              | toggles from the bot's and profiles' repositories, paged; or typed (`owner/name`)  |
| Webhook      | on when the bot's listener has a public URL, else off (locked) | on / off                                                                           |
| Sign-in apps | none; shown only when `sign-in` is on                          | the bot's Mini Apps, as toggles                                                    |
| Mode         | the best that can work: exposed, local or manual               | the modes that can work here; the others locked, with why                          |

Sandboxes use the `sessions` preset like any other session: no preset of their own. Their limits
come from the switchboard's sandbox rules and from the repositories the App is installed on, not
from the App's permissions.

### For: the bot or a role

Apps are bound to roles, never to sandbox profiles or creators: a sandbox session holds the roles
its profile and creator give it ([Sandboxes](sandboxes.md#roles-in-sandboxes)), and acts as their
App.

- **The bot:** the App goes into the bot's `extensions.github.apps`, unbound: sessions whose roles
  have no App get the bot's default (the first of its Apps installed on the repository).
- **A role:** it also becomes the role's `github-app`. A role the bot doesn't define yet (typed with
  "✍️ New role", or `for:<role>`) is added to `roles:` with `dispatch: first-available`, in the file
  that holds `roles:` (the bot's section, or its settings file).

In every case the App's entry is in `extensions.github.apps` (the switchboard mints its tokens
there); "For" only adds the binding.

**Repositories** go to the bot's `extensions.github.repos`; the sandbox profiles' and creators'
repositories are offered as choices. Repositories already there are kept: picking adds, and
unpicking one that is already configured asks before removing it from the config.

### The name check

A GitHub App's name must be unique on GitHub, and its slug is made from it. The check runs when the
name is typed, and once more before the action button sends the owner to GitHub:

1. **The form:** at most 34 characters, and a slug that GitHub would accept.
2. **The bot's config:** not already the name of an App there, and no key file under that slug in
   the config folder.
3. **GitHub:** `GET /apps/<slug>`. A public App with that slug means the name is taken. GitHub's
   rules on other kinds of clashes (a user or organization login, an App of another account) are
   checked as far as GitHub's API shows them. What it can't show, it can't check.

**What the check can't see:** another account's private App. So GitHub may still refuse the name
on its own page. The flow then never gets its code back. The form notices the flow ended without
one (the existing timeout, or the owner coming back and pressing "It said the name is taken"). It
reopens with the name field marked "taken on GitHub", and offers the suggestions again.

The check is the switchboard's: no session and no model are involved. GitHub's API is called with
the bot's configured token when there is one, and unauthenticated otherwise (the endpoint is
public); a failing call shows "couldn't check" on the field, which doesn't block the action.

### Arguments

`/github_app <name> [preset ...] [org:<org>] [mode:<mode>] [apps:<id>,...] [for:<role>] [repo:<owner/name> ...]`
fills the fields. It goes straight to GitHub when every field is clear: a name that passed the
check, and everything else at its default or given. Otherwise it opens the form pre-filled, the
unclear field marked. A plain `/github_app` opens the form.

## Being signed in to GitHub

The manifest flow ends on GitHub's own page (`github.com/settings/apps/new`, or
`github.com/organizations/<org>/settings/apps/new`). There, the owner must be signed in to GitHub
as the account that will own the App, or as an admin of the organization. teleclaude can't sign in
for them, and can't see from Telegram whether the browser is signed in. So the form makes it hard
to get wrong:

- **The browser that opens.** Telegram's in-app browser usually isn't signed in to GitHub, and
  passkeys rarely work there (see
  [GitHub user sign-in](github-user-sign-in.md#what-the-webview-does-on-the-round-trip)). So in
  the exposed mode, the "Open GitHub" button opens a small page of the bot's. That page sends the
  owner on with `Telegram.WebApp.openLink`, which opens the system browser, where they're usually
  signed in. A copy button gives the link for any other browser. In the local mode the browser is
  the machine's own, and in the manual mode the form file opens wherever the owner opens it.
- **Said before the jump.** The summary and the progress message say: "GitHub will ask you to be
  signed in as <account>." <account> is the owner's login, or "an admin of <org>".
- **The owner's login.** The Owner field needs it, and so does that sentence:
  - **Signed in already:** when the owner has signed in to GitHub through the bot
    ([GitHub sign-in](../apps.md#github-sign-in)), the form takes their login from there. It also
    lists the organizations they belong to, as far as that sign-in's token may read them.
  - **Not signed in:** the form offers the owners of the bot's configured repositories, and a typed
    login, and it may offer that sign-in. Signing in is optional: the App can be made without it.
- **Signed in as someone else.** If GitHub's page is signed in as another account, the App is made
  for that account. The flow notices after the code comes back: the App's owner (from the
  conversion's answer) is not the one chosen. It says so on the progress message, and keeps the App:
  it exists on GitHub either way, and deleting it is the owner's call. The owner can use it, or
  delete it on GitHub and run the form again.
- **Not signed in at all.** GitHub sends the owner to sign in first. The manifest may not survive
  that detour on every browser. If GitHub's page comes back without the form, the progress message
  offers "Open GitHub again" with the same flow, which is still waiting for its code.

## After the action

One progress message, edited as the flow goes:

1. **Waiting for GitHub**, with the link the mode gives (the bot's page, the local file, or the
   manual form). A Cancel button ends the flow.
2. **Created:** the App's name, id and key path, as today (never a secret).
3. **Install,** with a button. It opens GitHub's install page for the owner chosen, with the
   repositories picked pre-selected where GitHub's install URL allows it. Otherwise it shows the
   list to tick.
4. **Installed,** when the extension sees the installation: through the App's webhook
   (`installation` events) when it has one, or by asking GitHub (`GET /app/installations` with the
   App's JWT) when the owner presses "Done". Repositories picked but not in the installation are
   named.
5. **Config written,** with a backup, comments kept, as today: the App, "For"'s binding and the
   repositories.
6. **Loaded,** by the core's config reload: the new App is in use without a restart. When the
   reload says something needs a restart, a Restart button does it and the message ends with
   "Restarted ✓".
7. **Checked,** read-only: the App, its installations and the repositories it reaches.

Every step that fails says what failed and what is left for the owner to do by hand. The form can
be opened again from the progress message, with the values it had. Once nothing is left (installed
on every repository picked, every check passed, loaded without a restart), the form ends by
itself: the message keeps the summary and loses its buttons. However else a form ends (Close,
Cancel, a newer form, the switchboard stopping), its buttons go too; where Telegram refuses the
edit, they are taken off alone.

## Tools and CLI

`github_app_create` and `teleclaude github-app create` keep their arguments, and take the new ones
(`for`: a role's name; `repos`). They run the same name check and the same steps after creation; the tool answers
with the flow's id, and `flow` reports its progress. Nothing about secrets changes: neither says
more than the App's name, id, key path and install link.

## Steps

1. **The form:**
   - `/github_app` on the form engine: the fields, the name check, the arguments;
   - the existing flow behind the action button;
   - the progress message up to "Created".
2. **After creation:**
   - the install button with repositories pre-selected;
   - noticing the installation;
   - the config written with "For"'s binding and the repositories;
   - the reload, or the restart button where a reload can't load it.
3. **The tool and CLI:** the same, with `for` and `repos`.

## As built

- **The engine is shared:** the switchboard keeps a registry of form engines (`FormRegistry` in
  `src/switchboard/form-engine.ts`) that routes presses and typed answers; extensions register
  forms through `sdk.forms`. The engine also takes link, Mini App and copy buttons, and an action
  that stays live on a view of its own (the progress), redrawn as the flow changes.
- **The config is written when the App is created,** as before, not after the installation: the
  App's entry, "For"'s binding and the repositories, in one step. The progress message lists the
  steps in the order above.
- **Arguments act at once only when the name is known to be free:** a name GitHub couldn't be asked
  about opens the form, with a note, and Create goes on from there.
- **Owner candidates** are the organizations the owner's sign-in may read and the owners of every
  configured repository (the bot's, the profiles' and the creators'); those GitHub says are users
  are locked.
- **Removing a repository** takes it out of the bot's `extensions.github.repos`.
- **No restart, as a rule:** once the config is written, the extension asks the core to reload it
  (`bot.reloadConfig()`, [Configuration](../configuration.md#reloading-the-config)). The GitHub
  extension takes the new App, the repositories and the webhook secret live, and a role's
  `github-app` (a new role too). The Restart button is shown only when the reload says the App
  can't be loaded without one (the extension's access was off before, the roles changed beyond
  their Apps, or the reload failed), with the reason. Pressed, it uses the
  [restart that reports back](extensions.md#a-restart-that-reports-back): the message reads
  "Restarting the switchboard…", then "✅ Restarted ✓ (teleclaude <version>)".
- **Checks, read-only,** shown under "Checks" as ✅ or ❌ lines with GitHub's reason: the App as
  GitHub knows it (`GET /app` with the App's JWT: id, slug and owner match), where it is installed
  (`GET /app/installations`), the repositories each installation reaches (an installation token and
  `GET /installation/repositories`) against those asked for, and, when it loaded live, that the bot
  mints a session token with it. They run after creation, on each installation webhook event and
  when Done is pressed. Nothing in them writes.
- **The installation webhook** comes to the App's own path, `<base-path>/webhooks/github/<name>`
  (its hook URL in the manifest), and is verified with the App's own secret (`webhook-secret-file`
  in its entry), loaded with the reload. Done works either way.

## Open questions

None at the moment.
