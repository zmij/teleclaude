# Images: pictures from a model, without an agent

A bot can make pictures with an image model directly, for its sessions and its Mini Apps, without
an agent turn in between. That is the **images** extension, the first of the
[model tools](design/model-tools.md) ([#500](https://github.com/zmij/teleclaude/issues/500)).
It is opt-in: a bot without `extensions.images` loads none of it, and has no image tools.

It is being built in steps. What is there now:

- the config section and its checks;
- the providers: one interface, and the first adapter, the local Codex proxy;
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
provider the bot uses, and `model` its image model (default `gpt-image-2`). There is no fallback:
when the provider can't be called, the call is refused with the reason and the fix.

## The Codex provider

`codex` calls the local [Codex proxy](codex.md) (CLIProxyAPI) on `127.0.0.1`, at its image routes
(`/v1/images/generations` for a new picture, `/v1/images/edits` to change given ones), with the
proxy's local key. Both come from your OS user's `~/.config/teleclaude/proxy/proxy.json`, which the
switchboard reads as the runner does: the key stays in the switchboard and is never logged, shown
or passed to a session or a page. The pictures are made with the proxy's ChatGPT sign-in, so they
count against that ChatGPT plan.

So the proxy has to be installed and signed in on the machine the bot's switchboard runs on:

| Status says                                 | Fix                                                         |
| ------------------------------------------- | ----------------------------------------------------------- |
| the Codex proxy isn't installed             | `teleclaude proxy install`                                  |
| the Codex proxy isn't signed in to ChatGPT  | `teleclaude proxy login`                                    |
| the Codex proxy doesn't answer (the reason) | `teleclaude proxy status`: is its service running, its logs |

What the proxy does with a request, as checked against CLIProxyAPI 8.1.27:

- It answers **one picture a call**: asking for two gave one. The provider reports a maximum of 1.
- It **doesn't keep to the size asked**: `1024x1024` gave a `1536x1024` picture.
- It passes the quality on (`low` came back as `low`), and reports the tokens the call spent
  (input and output, text and image), which the metering will count.
- A picture took about 11 seconds.

Edits (with input pictures) go to the proxy's edits route as the OpenAI images API takes them; they
have not been tried against the proxy yet.

## When a call fails

The caller is told what happened in one of five ways, never with the provider's raw error:

- **unavailable:** the provider can't be called now (not installed, not signed in, down), with the
  fix;
- **limited:** the plan's limit is reached, with when it lifts, when the provider says;
- **refused:** the provider's content policy refused the prompt; its reason is shown as data;
- **invalid:** the request can't be made (an empty prompt, more pictures than the provider makes);
- **failed:** anything else; the details go to the switchboard's log only.

Prompts and pictures are never logged.
