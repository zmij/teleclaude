# Images: pictures from a model, without an agent

A bot can make pictures with an image model directly, for its sessions and its Mini Apps, without
an agent turn in between. That is the **images** extension, the first of the
[model tools](design/model-tools.md) ([#500](https://github.com/zmij/teleclaude/issues/500)).
It is opt-in: a bot without `extensions.images` loads none of it, and has no image tools.

It is being built in steps. What is there now:

- the config section and its checks;
- the providers: one interface, and the first adapter, Codex's image endpoints with the Codex
  CLI's sign-in;
- the provider's health in `/teleclaude status` and `/teleclaude doctor`.

Still to come, by the design: the session tool `image_generate` and its `image-result` event, the
Mini Apps' `app.images` method, the owner's permission prompt and per-person grants (`/grants`),
and the metering (`/usage` and the `usage` tool).

## Turning it on

```yaml
telegram:
  my_bot:
    extensions:
      images:
        provider: codex
```

The keys are in the [configuration reference](configuration.md#images). `provider` names the one
provider the bot uses, `model` its image model (default `gpt-image-2`), and `max-count` the most
pictures one call may ask for (no limit without it). There is no fallback: when the provider can't
be called, the call is refused with the reason and the fix.

## The Codex provider

`codex` makes pictures the way Codex's built-in image tool does, with the
[Codex CLI](https://github.com/openai/codex)'s sign-in, and no proxy in between: it calls the
model provider's `<base>/images/generations` for a new picture and `<base>/images/edits` to change
given ones, `<base>` being `https://chatgpt.com/backend-api/codex` unless Codex's config moves it.
The pictures count against the signed-in ChatGPT plan.

For each request the switchboard starts `codex app-server` (as your OS user, with the `codex` on
its `PATH`) and asks it what Codex's own tool decides on: whether the `image_generation` feature
is on, the plan, whether the model provider offers image generation, the provider and its base
URL, and the sign-in with its token. The CLI owns the sign-in and refreshes the token itself before
it answers; teleclaude never reads Codex's `auth.json` or refreshes a token behind its back. The
token stays in the switchboard and is never logged, shown or passed to a session or a page. The
headers are the ones Codex sends for that sign-in (the account, the CLI's user agent and version,
`OPENAI_ORGANIZATION` and `OPENAI_PROJECT` from the environment, a residency the requirements
set).

The token comes from app-server's `getAuthStatus`, which Codex marks deprecated in favour of
`account/read`; `account/read` gives no token, and no other request gives a client Codex's
credentials. It works in codex-cli 0.179.0; if a later CLI removes it, the provider says the CLI
didn't say how to make images.

The provider makes pictures where Codex's own tool does, and says why not where it can't:

| Status says                                                                 | Fix                                      |
| --------------------------------------------------------------------------- | ---------------------------------------- |
| the Codex CLI isn't installed                                               | install it, then `codex login`           |
| the Codex CLI isn't signed in                                               | `codex login`                            |
| Codex makes no images with its apikey sign-in, only with a ChatGPT one      | `codex login` with a ChatGPT account     |
| Codex makes no images on the ChatGPT Free plan                              | a paid plan                              |
| Codex's image_generation feature is off                                     | `codex features enable image_generation` |
| Codex's model provider doesn't offer image generation                       | the OpenAI provider in Codex's config    |
| Codex's model provider is … ; images are made only with the OpenAI provider | the OpenAI provider in Codex's config    |
| Codex makes images with its … sign-in, but codex app-server never gives …   | a ChatGPT sign-in (`codex login`)        |

The last two are sign-ins and providers Codex's own tool works with but this provider can't: a
custom gateway's headers and the host-owned sign-ins (`headers`, `agentIdentity`,
`personalAccessToken`) aren't given to app-server's clients.

What the endpoint does with a request, as checked (2026-12-20, `gpt-image-2`, codex-cli 0.179.0):

- It makes **one picture a call**: asking for two gave one, for a new picture and for an edit
  (Codex's own tool asks for none). A call for several pictures makes one request per picture, one
  after another, and adds up what they spent. A request that fails fails alone: the others still
  run, and the result carries the pictures made and, for each failed request, its failure (its
  kind and our message). The call fails as a whole only when every request failed, with the first
  one's error. `max-count` caps how many one call may ask for.
- It **picks the size itself**: `1024x1024` and `1024x1536` both came back `1536x1024`. Codex's own
  tool asks for `auto`, and so does the provider; a call asking for another size is refused as
  `invalid` rather than answered with a size it didn't ask for. The provider lists `auto` as its
  only size.
- It keeps the quality (`low` came back as `low`) and the format (`png`, the only one tried), and
  reports the tokens the call spent (input and output, text and image), which the metering will count.
- A picture took about 13 seconds; an edit with one input picture about 14.

Edits send the input pictures inline (as data URLs), as Codex's edit request does.

## When a call fails

The caller is told what happened in one of five ways, never with the provider's raw error:

- **unavailable:** the provider can't be called now (not installed, not signed in, down), with the
  fix;
- **limited:** the plan's limit is reached, with when it lifts, when the provider says;
- **refused:** the provider's content policy refused the prompt; its reason is shown as data;
- **invalid:** the request can't be made (an empty prompt, a size the provider can't keep, more
  pictures than `max-count`);
- **failed:** anything else; the details go to the switchboard's log only.

Prompts and pictures are never logged.
