// One-shot client for the mod's commands and send tool. Prints one JSON line:
// `{"ok":true,...}` or `{"ok":false,"error":...,"message":...}`.
//
//   node ctl.mjs attach|detach|status|resume --session <id> [--project <dir>] [--bot <name>]
//       (attach --if-unattached: after a switchboard restart; attach --resume: after the session's own
//        restart, only when the bot's latest attachment is this session's dropped one; its reply
//        carries the runtime settings the session recorded)
//       attach [--name <name>] [--takeover]: presents the session identity stored for this bot,
//       project and name (or none: the switchboard makes one), and stores what the switchboard answers;
//       --takeover replaces a live harness attached under the same identity (#225);
//       --roles=<a,b> the session's roles on the bot (docs/design/roles.md; empty: cleared, the
//       bot's default), as its plugin kept them from a person's command, or with --roles-from=launch as
//       given at launch (`teleclaude run --role`); --was-front: the session was last told it
//       holds the front desk (told once if it no longer does); --leads=<a,b>: the one-active
//       roles it was last told it leads (told once of each it no longer leads); --model=<id>: the session's model,
//       for the attribution of its posts (docs/design/fan-out.md); --capabilities=<a,b>: the plugin's
//       capabilities option, reported with the facts (docs/design/session-metadata.md)
//   node ctl.mjs latest-chat --session <id>  < {"bot","chatId","threadId"?,"ephemeral"?:{userId,id}}
//       (where the session's replies go by default: the latest message handed to it; for its
//       MCP server, docs/design/harness-adapters.md#the-mcp-server)
//   node ctl.mjs session-model --session <id> --model=<id> [--bot <name>]   (the attached
//       session's model changed: its posts name the new one)
//   node ctl.mjs queue --session <id> --action=hold|release [--bot <name>]   (messages the session
//       holds while in a turn, or gives the model now, as JSON on stdin: [{chatId, messageId,
//       threadId?, fromId?}]; release answers with the ones not cancelled; #214)
//   node ctl.mjs roles --session <id> --roles=<a,b> [--bot <name>]   (a person's
//       `/teleclaude role` in the attached session: its roles from now on; empty: the bot's default)
//   node ctl.mjs lead --session <id> --role=<role> [--bot <name>]   (a person's
//       `/teleclaude role lead <role>`: the session takes the lead of a one-active role)
//   node ctl.mjs sessions --session <id> [--project <dir>] [--bot <name>]   (the sessions attached
//       to the bot, front desk first; read-only)
//   node ctl.mjs rename --session <id> --new-name=<name> [--bot <name>]   (names the attached
//       session on purpose; its own topic follows; #231)
//   node ctl.mjs forget --session <id> [--project <dir>] [--name <name>] [--bot <name>]
//       (drops this session's identity on the bot and what it holds, detaching it)
//   node ctl.mjs limits --session <id> [--bot <name>]
//       < {"windows":[{"kind":"five_hour","percentUsed":42,"resetsAt":<ms>}],"limited":false}
//       (the session's usage reading; limited with "resetsAt": out of usage limits until then;
//        #225, step 6)
//   node ctl.mjs settings --session <id> [--bot <name>] < {JSON object}   (the attached session's
//       runtime settings, recorded for a resume after its restart)
//   node ctl.mjs session-setting --session <id> [--bot <name>] --key=<key> [--set]   (one of the
//       attached session's settings; --set replaces it with the JSON value on stdin, null drops it)
//   node ctl.mjs health [--session <id>] [--bot <name>]   (exit 0 ok, 1 degraded, 2 down)
//   node ctl.mjs metrics [--bot <name>] [--format json|prometheus]   (a metrics snapshot)
//   node ctl.mjs doctor [--bot <name>]   (local checks with fix hints; starts no switchboard;
//       exit 0 pass, 1 warn, 2 fail)
//   node ctl.mjs send --session <id> [--project <dir>] [--bot <name>] [--chat <id>] [--thread <id>]
//       [--notify-reactions] [--to-user <id> [--reply-to-ephemeral <id>]]
//       [--buttons <JSON rows> [--once] [--who owner|access]] [--format plain|markdown|html]
//       [--link-preview false|true|<JSON {url,above,large}>] [--pin] [--silent]
//       [--via <helper, e.g. "triage for #question">] [--fan-out <id: answers the owner's @all>]
//       [--reply-to-message <id>|latest|none [--quote <text>]]  < text
//       (without --reply-to-message it replies to the message being answered there, if any;
//       docs/messages.md#replies)
//   node ctl.mjs edit --session <id> [--bot <name>] [--chat <id>]
//       < {"messageId":42 | "ephemeralId":7, "text"|"caption":"…", "format":"markdown",
//          "buttons":[[…]], "who":"owner" | "removeButtons":true, "linkPreview":false}
//       (the bot's own messages only)
//   node ctl.mjs delete-own --session <id> [--bot <name>] [--chat <id>] (--ids 42,43 | --ephemeral <id>)
//       (--to-user: ephemeral in a group, only that user sees it; --buttons: [[{"text":"Yes","label":"yes"}]])
//   node ctl.mjs forward --session <id> [--bot <name>] [--from-chat <id>] --ids 42,43
//       [--chat <id>] [--thread <id>] [--copy] [--protect] [--silent]
//       (--copy: without the "Forwarded from" header; both chats default to the owner's)
//   node ctl.mjs draft --session <id> [--bot <name>] [--chat <id>] [--thread <id>] --draft-id <n>
//       (text on stdin; a draft in a private chat, with the bot's stream-drafts on)
//   node ctl.mjs usage --session <id> [--bot <name>] [--range today|7d|30d] [--by model|session|route|day]
//   node ctl.mjs meter --session <id> --bot <name> --meter <json>
//       (what a turn spent since its last metered request; any verb also takes --meter)
//   node ctl.mjs button-presses --session <id> [--bot <name>] [--chat <id>] --message <id>
//   node ctl.mjs handoff-message --session <id> [--bot <name>] --chat=<id> --message=<id> --role=<role> [--holder=<session name>]
//       (triage hands a message routed to this session to a role's holder: delegation.triage.handoff)
//   node ctl.mjs handoff-refusal --session <id> [--bot <name>] --chat=<id> --message=<id>  < text | --failed
//       (the refusal triage wrote for a hand-off to an unavailable role, with no answer: configured;
//       --failed: triage wrote none, the message goes to the front desk)
//   node ctl.mjs react --session <id> [--bot <name>] [--chat <id>] --message <id> [--emoji 👍 | --custom-emoji <id>]
//       (no --emoji clears the bot's reaction)
//   node ctl.mjs chat-action --session <id> [--bot <name>] [--chat <id>] [--thread <id>]
//       (--action typing|upload_photo|… [--seconds 60] | --stop)   (ends on the bot's next message there)
//   node ctl.mjs request-users --session <id> [--bot <name>] [--chat <id>] [--thread <id>]
//       (the request as JSON on stdin: {"text","button","quantity","bots","premium","name","username"};
//       a private chat only; the picked users come back as a users-shared event)
//   node ctl.mjs one-shot-link --session <id> [--bot <name>]
//       (the link as JSON on stdin: {"kind":"upload"|"secret","label","userId","chatId","threadId",
//       "text","maxBytes","expiresMs","returnUrl","target"}; its use comes back as an
//       upload-received or secret-received event, which never holds a secret's value)
//   node ctl.mjs timer --session <id> [--bot <name>] --action=set|list|cancel
//       (set: the timer as JSON on stdin: {"at"|"in"|"cron","timezone","name","note","route"};
//       list: --all for every timer (the owner's sessions); cancel: --timer=<id> or --timer-name=<name>)
//   node ctl.mjs reactions-subscribe|reactions-unsubscribe --session <id> [--bot <name>] [--chat <id>]
//       [--message <id>]   (no --message: every message in the chat)
//   node ctl.mjs info --session <id> [--project <dir>] [--bot <name>] [--chat <id>]
//   node ctl.mjs jobs --session <id> [--bot <name>] [--action=list|create|update|remove]
//       (the bot's scheduled jobs; the owner's. create, update: the job as JSON on stdin:
//       {"name","schedule","timezone","program","chatId","threadId"}, program "job:<name>" or
//       "command:<name>"; remove: --job=<name>. Jobs made at runtime only; the owner's OS user)
//   node ctl.mjs bots [--project <dir>]   (bot names and the default; never tokens)
//   node ctl.mjs resumable --session <id>   (bots whose latest attachment is this session's and
//       dropped, read from their stores without starting a switchboard; attach them with --resume)
//   node ctl.mjs delegate-settings [--project <dir>] [--bot <name>] [--project-file <path> < text]
//       (model, mode, instructions; the project file's text, as the plugin read it, on stdin)
//   node ctl.mjs history|history-count --session <id> [--bot <name>] [--chat <id>] [--thread <id>]
//       [--after-instruction | --ids 1,2,3 | --last N | --since-id ID | --from-id A --to-id B |
//        --since 2h|ISO [--until …]] [--unread]
//       [--kept] [--pinned] [--tag=<hashtag>]
//   node ctl.mjs keep --session <id> [--bot <name>] [--chat <id>] [--thread <id>]
//       (--ids 1,2,3 | --last N | --since-id ID | --from-id A --to-id B | --since 2h|ISO [--until …] |
//        --ephemeral <id>) --for=30d|forever|default
//   node ctl.mjs pins --session <id> [--bot <name>] [--action list|refresh|release|delete]
//       [--chat <id>] [--ids 1,2,3] [--before 30d|ISO] [--limit N]   (release/delete: the store only)
//   node ctl.mjs poll --session <id> [--bot <name>] [--reply-to-message <id>|latest|none]
//       < poll tool input (JSON)
//   node ctl.mjs admin --session <id> [--bot <name>] [--chat <id>]  < admin action (JSON, such as
//       {"kind":"pin","messageId":42}; see src/shared/admin.ts)
//   node ctl.mjs widget --session <id> [--bot <name>] [--chat <id>]
//       [--reply-to-message <id>|latest|none]  < widget action (JSON, such as
//       {"kind":"create","layoutPath":"/abs/w.html","publicData":"{}"}; see src/shared/widgets.ts)
//   node ctl.mjs widget-settings [--project <dir>] [--bot <name>]   (who handles widget requests)
//   node ctl.mjs permission --session <id> [--bot <name>]  < relay action (JSON: {"kind":"ask","tool":"Bash",
//       "preview":"git push"} | {"kind":"wait","requestId":3,"waitMs":5000} |
//       {"kind":"close","requestId":3,"reason":"app"}; see src/shared/permission.ts)
//   node ctl.mjs poll-close|poll-results --session <id> [--bot <name>] --poll <id>
//   node ctl.mjs polls --session <id> [--bot <name>] [--open]
//   node ctl.mjs contacts --session <id> [--bot <name>] [--kind users|groups|all] [--limit N]
//   node ctl.mjs logs --session <id> [--bot <name>]  < query JSON ({"since":"1h","level":"warn","mode":"summary"}; see src/shared/telemetry/query.ts)
//   node ctl.mjs topics --session <id> [--bot <name>] [--chat <id>]   (topics the bot has seen, with links)
//   node ctl.mjs secretary --session <id> [--bot <name>] [--action=connections|chats|history|reply|reply-media|set|transcribe|draft] [--chat <id>] [--username @name] [--limit <n>] [--before-id <id>] [--after-id <id>] [--since <span|ISO>] [--until <span|ISO>] [--message <id>] [--retry] [--route on|off] [--reply on|off]
//                                         (secretary mode; a reply's text on stdin; reply-media's
//                                         {"files" or "copy","caption","format"} as JSON on stdin)
//   node ctl.mjs download --session <id> [--bot <name>] [--chat <id>] --message <id> --dir <absolute dir> [--secretary]
//   node ctl.mjs transcribe --session <id> [--bot <name>] [--chat <id>] --message <id> [--retry]
//   node ctl.mjs send-media --session <id> [--bot <name>] [--chat <id>] [--thread <id>]
//       [--to-user <id> [--reply-to-ephemeral <id>]] [--reply-to-message <id>|latest|none]
//       < {"files":[{"path":"/abs/file.png","kind":"photo"}],"caption":"…","silent":false,"spoiler":false,
//          "buttons":[[{"text":"Looks good","label":"ok"}]],"once":true}
//   node ctl.mjs transcription status|install|uninstall|models [--bot <name>]   (no switchboard needed)
//   node ctl.mjs transcription download|remove-model --model=<name> [--bot <name>]
//   node ctl.mjs restart [--session <id>] [--bot <name>]   (stops the switchboard; the bridge starts a new one)
//   node ctl.mjs reload --session <id> [--bot <name>]   (reads the bot's config again; what took effect, what needs a restart)
//   node ctl.mjs commands --session <id> [--bot <name>] [--project-file <path>]  < project file text
//   node ctl.mjs delegation --session <id> [--bot <name>] --mode <mode> [--model <model>]
//   node ctl.mjs access --session <id> [--bot <name>] [--action=list|allow|revoke]
//       [--target=user|bot] [--who=<id|@username>] [--scope=dm|group|both]
//       (allow only asks the owner, who confirms in Telegram)
//   node ctl.mjs managed-bots --session <id> [--bot <manager>]  < {"action":"list|create|rotate|access|profile",...}
//   node ctl.mjs bot-profile --session <id> [--bot <name>]  < {"action":"get|set","languageCode","name",
//       "description","shortDescription","photo":{"path"},"mainFrame","removePhoto","confirm"}
//       (bots this bot manages; create sends the owner a creation link, rotate and
//       changing access wait for the owner's confirmation)
//   node ctl.mjs tags --session <id> [--bot <name>] [--set]   (watched hashtags; --set replaces
//       the session's changes with the JSON list of {tag, watch?} on stdin)
//   node ctl.mjs apps --session <id> [--bot <name>]  < apps action (JSON, such as
//       {"kind":"publish","dir":"/abs/app"} | {"kind":"link","app":"cats"} | {"kind":"list"};
//       see src/shared/apps.ts; entry links are sent by the switchboard, never printed)
//   node ctl.mjs topic-watches --session <id> [--bot <name>] [--set]   (watched forum topics;
//       --set replaces the session's with the JSON list of {chat, topic, route, ...} on stdin)
//   node ctl.mjs all-watch --session <id> [--bot <name>] [--action=list|add|remove] [--chat=<id>]
//       (the groups where the owner's @all fans out; add and remove name a group; owner-only)
//   node ctl.mjs claim --session <id> [--bot <name>] --target=<fo-…|mc-…>
//       (claims a fan-out or multicast of a role that answers with one holder)
//   node ctl.mjs runner-restart --session <id> [--bot <name>] [--target=<session>] [--when=idle|now]
//       (restarts the runner of the session named, else this session's own; owner-only)
//   node ctl.mjs extensions --session <id> [--bot <name>]   (the bot's extensions' tools,
//       skill text and names; docs/design/extensions.md)
//   node ctl.mjs extension-call --session <id> [--bot <name>] --tool=<name>  < input (JSON)
//   node ctl.mjs extension-command --session <id> [--bot <name>] --extension=<name> [--line=<args>]
//   node ctl.mjs github-token --session <id> [--bot <name>] [--repo=<owner/name>] [--github-app=<name>]
//       (a GitHub token for the session from the bot's GitHub extension: extensionAnswer.data.token)

import { arch, homedir, hostname, platform, release, userInfo } from "node:os";
import path from "node:path";
import { type ParseArgsConfig, parseArgs } from "node:util";
import { parseAdminAction } from "../shared/admin.js";
import { parseAppsAction } from "../shared/apps.js";
import {
  type ButtonRows,
  type ButtonWho,
  parseButtons,
  parseButtonWho,
} from "../shared/buttons.js";
import { CHAT_ACTION_MAX_MS, CHAT_ACTIONS, isChatAction } from "../shared/chat-actions.js";
import {
  installLauncher,
  removeLauncher,
  stableNodePath,
  wellKnownNodeDirs,
} from "../shared/cli-launcher.js";
import { type Reply, type SwitchboardConnection, SwitchboardError } from "../shared/client.js";
import { parseCommandAnswer } from "../shared/code-commands.js";
import {
  type BotConfig,
  ConfigError,
  DELEGATE_MODES,
  type DelegateMode,
  defaultConfigPath,
  invalidBotError,
  loadClientConfig,
  parseDuration,
  parseShortDuration,
  resolveBot,
} from "../shared/config.js";
import {
  checkDownloadDir,
  fetchDownload,
  fetchHandOff,
  fetchHandOffInto,
  othersMayRead,
  sessionFiles,
  uploadAppFolder,
  uploadFile,
} from "../shared/contents.js";
import { doctorExitCode, runDoctor, type SwitchboardAnswers } from "../shared/doctor.js";
import { exitFlushed } from "../shared/exit.js";
import {
  type LinkPreview,
  parseLinkPreview,
  TEXT_FORMATS,
  type TextFormat,
} from "../shared/format.js";
import { historyRange, parseTimePoint } from "../shared/history.js";
import {
  deleteIdentity,
  identityDir,
  identityPath,
  NAME_GIVEN_AT_ENV,
  nameGivenAtOf,
  readIdentity,
  sessionName,
  writeIdentity,
} from "../shared/identity.js";
import { formatImageUsage, IMAGE_USAGE_BYS } from "../shared/image-usage.js";
import { formatJobsReport } from "../shared/jobs.js";
import { latestChatOf, latestChatPath, writeLatestChat } from "../shared/latest-chat.js";
import { parseOneShotLinkSpec } from "../shared/one-shot-links.js";
import { runtimeDir } from "../shared/paths.js";
import { parsePermissionAction } from "../shared/permission.js";
import { pollSpecFromTool } from "../shared/polls.js";
import { parseProjectFile } from "../shared/project.js";
import {
  type AttachedSessionInfo,
  type IdentityClaimInput,
  type KeepUntil,
  PINS_ACTIONS,
  type PinsAction,
  parseLogsQuery,
  parseMeter,
  parseQueuedMessages,
  parseSendTarget,
  type ReplyChoice,
  type RequestBody,
  type ResumableBot,
  SESSION_FEATURES,
  type SessionConcern,
  type SessionSendTarget,
  type StatusResult,
  USAGE_BYS,
  USAGE_RANGES,
  type UsageBy,
  type UsageRange,
} from "../shared/protocol.js";
import { CUSTOM_EMOJI_ID } from "../shared/reactions.js";
import { RestartError, restartSwitchboard } from "../shared/restart.js";
import { parseRoleList } from "../shared/roles.js";
import { collectFacts, factLines, factsSummary } from "../shared/session-facts.js";
import { parseSpawnSpec, SPAWN_ID, SPAWN_ID_ENV } from "../shared/spawn.js";
import { parseStickersAction } from "../shared/stickers.js";
import { parseJobsAction } from "../shared/store-jobs.js";
import {
  connectToBot,
  delegateSettings,
  listBots,
  resolveTarget,
  type SwitchboardTarget,
  widgetSettings,
} from "../shared/switchboard.js";
import {
  defaultTelemetryDir,
  processTracesFilePath,
  tracingSection,
} from "../shared/telemetry/files.js";
import { renderPrometheus } from "../shared/telemetry/metrics.js";
import {
  commandSpan,
  commandWord,
  processTracer,
  traceContextFromEnv,
  traceProcessRequests,
} from "../shared/telemetry/process.js";
import { Tracer } from "../shared/telemetry/traces.js";
import { parseTimerAction } from "../shared/timers.js";
import {
  downloadModel,
  envStatus,
  installEnv,
  listModels,
  removeModel,
  uninstallEnv,
} from "../shared/transcription-env.js";
import { formatUsage } from "../shared/usage.js";
import { parseUsersRequestSpec } from "../shared/user-requests.js";
import { pluginRoot, readBuild } from "../shared/version.js";
import { parseWidgetAction } from "../shared/widgets.js";
import { healthExitCode } from "../switchboard/health.js";
import { readResumable } from "../switchboard/session-store.js";
import { dataDir, storePath } from "../switchboard/store.js";
import { normaliseFlags } from "./args.js";

const options = {
  session: { type: "string" },
  project: { type: "string" },
  bot: { type: "string" },
  mode: { type: "string" },
  model: { type: "string" },
  chat: { type: "string" },
  thread: { type: "string" },
  "project-file": { type: "string" },
  "if-unattached": { type: "boolean" },
  resume: { type: "boolean" },
  last: { type: "string" },
  "since-id": { type: "string" },
  // secretary history: before or after a message of the chat (its id).
  "before-id": { type: "string" },
  "after-id": { type: "string" },
  ids: { type: "string" },
  "after-instruction": { type: "boolean" },
  unread: { type: "boolean" },
  // history: marks nothing read (triage's look at the conversation).
  peek: { type: "boolean" },
  // session-history: only the messages a session (by name or identity) sent or received.
  with: { type: "string" },
  failed: { type: "boolean" },
  kept: { type: "boolean" },
  pinned: { type: "boolean" },
  tag: { type: "string" },
  set: { type: "boolean" },
  // session-setting: which setting.
  key: { type: "string" },
  for: { type: "string" },
  action: { type: "string" },
  before: { type: "string" },
  "from-id": { type: "string" },
  "to-id": { type: "string" },
  since: { type: "string" },
  // handoff-message: a holder of the role triage named.
  holder: { type: "string" },
  until: { type: "string" },
  poll: { type: "string" },
  open: { type: "boolean" },
  kind: { type: "string" },
  limit: { type: "string" },
  // secretary set: the chat by @username, and its switches (on or off).
  username: { type: "string" },
  route: { type: "string" },
  reply: { type: "string" },
  message: { type: "string" },
  retry: { type: "boolean" },
  dir: { type: "string" },
  // download: the message is in the owner's recorded chats (secretary mode).
  secretary: { type: "boolean" },
  emoji: { type: "string" },
  "custom-emoji": { type: "string" },
  "to-user": { type: "string" },
  "reply-to-ephemeral": { type: "string" },
  // send, send-media, poll, widget: the message it replies to (an id, latest or none; not
  // session-send's --reply-to, which names a multicast), and send's quote of it.
  "reply-to-message": { type: "string" },
  quote: { type: "string" },
  "notify-reactions": { type: "boolean" },
  silent: { type: "boolean" },
  buttons: { type: "string" },
  once: { type: "boolean" },
  format: { type: "string" },
  "link-preview": { type: "string" },
  pin: { type: "boolean" },
  ephemeral: { type: "string" },
  via: { type: "string" },
  "fan-out": { type: "string" },
  target: { type: "string" },
  // access: whose access; send: whose button presses count.
  who: { type: "string" },
  scope: { type: "string" },
  "from-chat": { type: "string" },
  copy: { type: "boolean" },
  protect: { type: "boolean" },
  "draft-id": { type: "string" },
  meter: { type: "string" },
  range: { type: "string" },
  // usage: images, the image calls' view (docs/design/model-tools.md#metering).
  view: { type: "string" },
  welcome: { type: "string" },
  request: { type: "string" },
  decision: { type: "string" },
  by: { type: "string" },
  photo: { type: "string" },
  seconds: { type: "string" },
  stop: { type: "boolean" },
  placeholder: { type: "string" },
  // attach: the session's name (its identity file is per bot, project and name; #225).
  name: { type: "string" },
  // rename: the name the session goes by from now on (#231).
  "new-name": { type: "string" },
  takeover: { type: "boolean" },
  // attach, roles: the session's roles (comma-separated; empty: cleared, the bot's default).
  roles: { type: "string" },
  // lead: the one-active role the session takes the lead of.
  role: { type: "string" },
  // attach: where --roles come from: command (the plugin's, the default) or launch.
  "roles-from": { type: "string" },
  "was-front": { type: "boolean" },
  // attach: the one-active roles the session was last told it leads (comma-separated).
  leads: { type: "string" },
  // attach: the plugin's capabilities option (comma-separated), reported with the facts.
  capabilities: { type: "string" },
  // session-send: hold the message for a session that is away (default yes).
  hold: { type: "boolean" },
  // session-send: the files handed over with it, a JSON array of absolute paths.
  files: { type: "string" },
  // session-send: a multicast to a list of sessions, a JSON array of names or identities
  // (--target=role:<name> multicasts to a role).
  targets: { type: "string" },
  // session-send: the multicast it answers (mc-…): it goes to that multicast's sender only.
  "reply-to": { type: "string" },
  // session-send: a multicast's deadline (90s, 5m, 1h; at most 24h): when its answers are due.
  deadline: { type: "string" },
  // session-send: what the message is about (a JSON array of concerns), for the knowledge extension.
  concerns: { type: "string" },
  // hand-off: the hand-off a session-message named (its files; fetched here from another host).
  "hand-off": { type: "string" },
  // spawn: the runner session whose runner starts it, where it runs (same, root, an
  // absolute path, or extension: --extension names it and --folder-spec gives its spec as JSON)
  // and whether it is revived (persistent or transient); --name, --roles and --model too.
  runner: { type: "string" },
  folder: { type: "string" },
  "folder-spec": { type: "string" },
  lifetime: { type: "string" },
  // handoff: the session whose held messages go (#225); --target names where.
  "from-session": { type: "string" },
  // extension-call: the tool's full name; extension-command: the extension and its line.
  tool: { type: "string" },
  extension: { type: "string" },
  line: { type: "string" },
  // github-token: the repository (owner/name) and, optionally, which of the bot's GitHub Apps.
  repo: { type: "string" },
  "github-app": { type: "string" },
  // timer: the timer to cancel (its id or its name), and list's every timer on the bot.
  // Not --name: that is the session's own name, which the plugin passes on every request.
  timer: { type: "string" },
  "timer-name": { type: "string" },
  // jobs --action=remove: the job made at runtime to remove (not --name, as above).
  job: { type: "string" },
  // spawn: the new session's name (not --name, the asking session's own).
  "spawn-name": { type: "string" },
  // runner-restart: idle (once every session in it is idle) or now.
  when: { type: "string" },
  all: { type: "boolean" },
} as const satisfies ParseArgsConfig["options"];

/**
 * The command line, with yes/no options also taken as --flag=yes/no/true/false/1/0.
 * A bad option is reported as the usual JSON line, not a stack trace.
 */
function parseCommandLine() {
  const flags = new Set(
    Object.entries(options)
      .filter(([, option]) => option.type === "boolean")
      .map(([name]) => name),
  );
  try {
    return parseArgs({
      args: normaliseFlags(process.argv.slice(2), flags),
      allowPositionals: true,
      options,
    });
  } catch (error) {
    process.stdout.write(
      `${JSON.stringify({ ok: false, error: "bad-arguments", message: (error as Error).message })}\n`,
    );
    process.exit(2);
  }
}

const { values, positionals } = parseCommandLine();

/** `--for`: a duration such as 30d, 2w, 6m (months) or 1y; forever; or default. */
/** TELECLAUDE_CREATOR: the creator a sandbox session is for, as its runner set it. */
function sandboxCreator(value: string | undefined): { creator?: number } {
  if (value === undefined || value.trim() === "") {
    return {};
  }
  const creator = Number(value.trim());
  if (!Number.isSafeInteger(creator) || creator <= 0) {
    throw new Error("TELECLAUDE_CREATOR must be the creator's Telegram user id");
  }
  return { creator };
}

/** A spawned session's spawn id (TELECLAUDE_SPAWN); a malformed one is left out, not fatal. */
function spawnOf(value: string | undefined): { spawn?: string } {
  const spawn = value?.trim();
  return spawn !== undefined && SPAWN_ID.test(spawn) ? { spawn } : {};
}

function keepUntil(value: string | undefined): KeepUntil {
  if (value === undefined) {
    throw new Error("--for is required: a duration such as 30d, forever, or default");
  }
  if (value === "forever" || value === "default") {
    return value;
  }
  return { ms: parseDuration(value, "--for") };
}

/** Each session with its facts on one line (`factsText`), when it has any. */
function withFactsText(sessions: AttachedSessionInfo[]): AttachedSessionInfo[] {
  return sessions.map((session) => {
    const text = session.facts === undefined ? "" : factsSummary(session.facts);
    return text === "" ? session : { ...session, factsText: text };
  });
}

/** A status with this session's facts as lines (`factLines`) and its peers' as text. */
function statusWithFactsText(status: StatusResult): StatusResult {
  return {
    ...status,
    ...(status.facts !== undefined && { factLines: factLines(status.facts, Date.now()) }),
    ...(status.attachedSessions !== undefined && {
      attachedSessions: withFactsText(status.attachedSessions),
    }),
  };
}

const print = (result: Record<string, unknown>): void => {
  process.stdout.write(`${JSON.stringify(result)}\n`);
};

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** `--format`, `--link-preview` and `--pin`, checked again by the switchboard. */
function formatOptions(): { format?: TextFormat; linkPreview?: LinkPreview; pin?: true } {
  const format = values.format;
  if (format !== undefined && !TEXT_FORMATS.includes(format as TextFormat)) {
    throw new Error(`--format must be one of ${TEXT_FORMATS.join(", ")}`);
  }
  let linkPreview: LinkPreview | undefined;
  const preview = values["link-preview"];
  if (preview !== undefined) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(preview);
    } catch {
      throw new Error('--link-preview must be false, true or JSON such as {"large":true}');
    }
    linkPreview = parseLinkPreview(parsed);
  }
  return {
    ...(format !== undefined && { format: format as TextFormat }),
    ...(linkPreview !== undefined && { linkPreview }),
    ...(values.pin === true && { pin: true }),
  };
}

/** `--buttons` (JSON rows), `--once` and `--who`, checked here and again by the switchboard. */
function buttonOptions(): { buttons?: ButtonRows; once?: true; who?: ButtonWho } {
  if (values.buttons === undefined) {
    if (values.once === true) {
      throw new Error("--once needs --buttons");
    }
    if (values.who !== undefined) {
      throw new Error("--who needs --buttons");
    }
    return {};
  }
  const who = values.who === undefined ? undefined : parseButtonWho(values.who, "--who");
  let buttons: unknown;
  try {
    buttons = JSON.parse(values.buttons);
  } catch {
    throw new Error('--buttons must be JSON: rows of buttons, such as [[{"text":"Yes"}]]');
  }
  return {
    buttons: parseButtons(buttons),
    ...(values.once === true && { once: true }),
    ...(who !== undefined && { who }),
  };
}

/**
 * `--reply-to-message` (a message id, `latest` or `none`) and, for a text,
 * `--quote`: which message a post replies to (docs/messages.md#replies).
 */
function replyOptions(quoting: boolean): { reply?: ReplyChoice; quote?: string } {
  const raw = values["reply-to-message"];
  if (values.quote !== undefined && !quoting) {
    throw new Error("--quote goes only with send");
  }
  if (raw === undefined) {
    if (values.quote !== undefined) {
      throw new Error("--quote needs --reply-to-message");
    }
    return {};
  }
  const reply = raw === "latest" || raw === "none" ? raw : integer("reply-to-message", raw);
  if (reply === undefined || (typeof reply === "number" && reply <= 0)) {
    throw new Error("--reply-to-message must be a message id, latest or none");
  }
  return { reply, ...(values.quote !== undefined && { quote: values.quote }) };
}

/** `--to-user` and `--reply-to-ephemeral`: an ephemeral send to one user in a group. */
function ephemeralOptions(): { toUserId?: number; replyToEphemeral?: number } {
  const toUserId = integer("to-user", values["to-user"]);
  const replyToEphemeral = integer("reply-to-ephemeral", values["reply-to-ephemeral"]);
  return {
    ...(toUserId !== undefined && { toUserId }),
    ...(replyToEphemeral !== undefined && { replyToEphemeral }),
  };
}

/** `--roles=<a,b>` and `--roles-from=command|launch` on an attach. */
function attachRoles(): { roles?: string[]; rolesSource?: "launch" } {
  const from = values["roles-from"];
  if (from !== undefined && from !== "command" && from !== "launch") {
    throw new Error("--roles-from must be command or launch");
  }
  if (values.roles === undefined) {
    return {};
  }
  return { roles: parseRoleList(values.roles), ...(from === "launch" && { rolesSource: from }) };
}

function integer(name: string, value: string | undefined): number | undefined {
  if (value === undefined || value === "") {
    return undefined;
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) {
    throw new Error(`--${name} must be an integer`);
  }
  return parsed;
}

/** The project file as messages name it. */
function projectFileName(): string {
  return values["project-file"] || "the project's teleclaude file";
}

/**
 * `--meter`: what the session spent since its previous metered request, as
 * the plugin measured it (JSON), added to any request; the switchboard checks it.
 */
function withMeter(body: RequestBody): RequestBody {
  if (values.meter === undefined) {
    return body;
  }
  let meter: unknown;
  try {
    meter = JSON.parse(values.meter);
  } catch {
    throw new Error('--meter must be JSON such as {"route":"agent","models":[...]}');
  }
  return { ...body, meter: parseMeter(meter) } as RequestBody;
}

async function request(verb: string, sessionId: string): Promise<RequestBody> {
  switch (verb) {
    case "meter":
      if (values.meter === undefined) {
        throw new Error("--meter is required");
      }
      return { type: "meter", sessionId };
    case "usage": {
      const range = values.range ?? "today";
      const view = values.view;
      if (view !== undefined && view !== "images" && view !== "tokens") {
        throw new Error("--view must be tokens or images");
      }
      const images = view === "images";
      const by = values.by ?? (images ? "user" : "model");
      if (!(USAGE_RANGES as readonly string[]).includes(range)) {
        throw new Error(`--range must be ${USAGE_RANGES.join(", ")}`);
      }
      const bys: readonly string[] = images ? IMAGE_USAGE_BYS : USAGE_BYS;
      if (!bys.includes(by)) {
        throw new Error(`--by must be ${bys.join(", ")}`);
      }
      return {
        type: "usage",
        sessionId,
        range: range as UsageRange,
        by: by as UsageBy,
        ...(images && { view: "images" as const }),
      };
    }
    case "attach":
      // The identity claim is added once the bot is known (withIdentity).
      return {
        type: "attach",
        sessionId,
        ...(values["if-unattached"] === true && { ifUnattached: true }),
        ...(values.resume === true && { resume: true }),
        ...(values.takeover === true && { takeover: true }),
        ...attachRoles(),
        ...(values["was-front"] === true && { wasFront: true }),
        ...(values.leads !== undefined &&
          values.leads !== "" && { leads: parseRoleList(values.leads) }),
        ...(values.model !== undefined && values.model !== "" && { model: values.model }),
        // What this build's plugin does with the switchboard's events (it receives hand-offs).
        features: [...SESSION_FEATURES],
        // A sandbox session's creator, as its runner named it (docs/design/sandboxes.md).
        ...sandboxCreator(process.env.TELECLAUDE_CREATOR),
        // The spawn that started it, as its runner named it: a key to the switchboard's record.
        ...spawnOf(process.env[SPAWN_ID_ENV]),
      };
    case "session-model":
      if (values.model === undefined || values.model === "") {
        throw new Error("--model is required");
      }
      return { type: "session-model", sessionId, model: values.model };
    case "queue": {
      const action = values.action;
      if (action !== "hold" && action !== "release") {
        throw new Error("--action must be hold or release");
      }
      let messages: unknown;
      try {
        messages = JSON.parse(await readStdin());
      } catch (error) {
        throw new Error(`the messages on stdin must be JSON: ${(error as Error).message}`);
      }
      return { type: "queue", sessionId, action, messages: parseQueuedMessages(messages) };
    }
    case "roles":
      if (values.roles === undefined) {
        throw new Error("--roles is required (empty: cleared, the bot's default role)");
      }
      return { type: "roles", sessionId, roles: parseRoleList(values.roles) };
    case "lead": {
      const [role, ...more] = parseRoleList(values.role ?? "");
      if (role === undefined || more.length > 0) {
        throw new Error("--role is required: one role's name");
      }
      return { type: "lead", sessionId, role };
    }
    case "forget":
      return { type: "forget", sessionId };
    case "rename":
      if (values["new-name"] === undefined) {
        throw new Error("--new-name is required");
      }
      return { type: "rename", sessionId, name: values["new-name"] };
    case "sessions":
      // --role: only that role's holders (generic: the sessions with no role).
      return {
        type: verb,
        sessionId,
        ...(values.role !== undefined && values.role !== "" && { role: values.role }),
      };
    case "detach":
    case "status":
    case "health":
      return { type: verb, sessionId };
    case "metrics":
      if (values.format !== undefined && !["json", "prometheus"].includes(values.format)) {
        throw new Error("--format must be json or prometheus");
      }
      return { type: verb, sessionId };
    case "resume":
      return { type: "resume-polling", sessionId };
    case "reload":
      return { type: "reload-config", sessionId };
    case "delegation": {
      const mode = values.mode as DelegateMode | undefined;
      if (mode === undefined || !DELEGATE_MODES.includes(mode)) {
        throw new Error(`--mode must be one of ${DELEGATE_MODES.join(", ")}`);
      }
      return {
        type: "delegation",
        sessionId,
        mode,
        ...(values.model !== undefined && values.model !== "" && { model: values.model }),
      };
    }
    case "tags": {
      if (values.set !== true) {
        return { type: "tags", sessionId };
      }
      let overrides: unknown;
      try {
        overrides = JSON.parse(await readStdin());
      } catch {
        throw new Error("tags --set reads a JSON list of overrides on stdin");
      }
      // The switchboard validates them.
      return { type: "tags", sessionId, overrides } as RequestBody;
    }
    case "topic-watches": {
      if (values.set !== true) {
        return { type: "topic-watches", sessionId };
      }
      let watches: unknown;
      try {
        watches = JSON.parse(await readStdin());
      } catch {
        throw new Error("topic-watches --set reads a JSON list of watches on stdin");
      }
      // The switchboard validates them.
      return { type: "topic-watches", sessionId, watches } as RequestBody;
    }
    case "extensions":
      return { type: "extensions", sessionId };
    case "extension-call": {
      if (values.tool === undefined) {
        throw new Error("--tool is required");
      }
      // The input comes as JSON on stdin; the extension validates it.
      const raw = (await readStdin()).trim();
      let input: unknown = {};
      if (raw !== "") {
        try {
          input = JSON.parse(raw);
        } catch {
          throw new Error("extension-call reads the tool's input as JSON on stdin");
        }
      }
      return { type: "extension-call", sessionId, tool: values.tool, input };
    }
    case "github-token":
      // The GitHub extension's github_token tool: the token is in extensionAnswer.data.token.
      return {
        type: "extension-call",
        sessionId,
        tool: "github_token",
        input: {
          ...(values.repo !== undefined && { repo: values.repo }),
          ...(values["github-app"] !== undefined && { app: values["github-app"] }),
        },
      };
    case "extension-command":
      if (values.extension === undefined) {
        throw new Error("--extension is required");
      }
      return {
        type: "extension-command",
        sessionId,
        extension: values.extension,
        line: values.line ?? "",
      };
    case "managed-bots": {
      // The whole ask comes as JSON on stdin (commands are a list); the switchboard validates it.
      let ask: unknown;
      try {
        ask = JSON.parse(await readStdin());
      } catch {
        throw new Error('managed-bots reads a JSON object on stdin, such as {"action":"list"}');
      }
      if (ask === null || typeof ask !== "object" || Array.isArray(ask)) {
        throw new Error('managed-bots reads a JSON object on stdin, such as {"action":"list"}');
      }
      return { ...(ask as object), type: "bots", sessionId } as RequestBody;
    }
    case "bot-profile": {
      // The ask comes as JSON on stdin (texts may hold anything); the switchboard validates it.
      let ask: unknown;
      try {
        ask = JSON.parse(await readStdin());
      } catch {
        throw new Error('bot-profile reads a JSON object on stdin, such as {"action":"get"}');
      }
      if (ask === null || typeof ask !== "object" || Array.isArray(ask)) {
        throw new Error('bot-profile reads a JSON object on stdin, such as {"action":"get"}');
      }
      return { ...(ask as object), type: "bot-profile", sessionId } as RequestBody;
    }
    case "access":
      // The switchboard validates the values.
      return {
        type: "access",
        sessionId,
        action: values.action ?? "list",
        ...(values.target !== undefined && { target: values.target }),
        ...(values.who !== undefined && { who: values.who }),
        ...(values.scope !== undefined && { scope: values.scope }),
      } as RequestBody;
    case "claim":
      // The switchboard validates the values.
      return { type: "claim", sessionId, target: values.target ?? "" } as RequestBody;
    case "all-watch": {
      // The switchboard validates the values.
      const chatId = integer("chat", values.chat);
      return {
        type: "all-watch",
        sessionId,
        action: values.action ?? "list",
        ...(chatId !== undefined && { chatId }),
      } as RequestBody;
    }
    case "inline":
      // The switchboard validates the values.
      return {
        type: "inline",
        sessionId,
        action: values.action ?? "status",
        ...(values.placeholder !== undefined && { placeholder: values.placeholder }),
      } as RequestBody;
    case "session-setting": {
      if (values.set !== true) {
        return { type: "session-setting", sessionId, key: values.key } as RequestBody;
      }
      let value: unknown;
      try {
        value = JSON.parse(await readStdin());
      } catch {
        throw new Error("session-setting --set reads a JSON object (or null) on stdin");
      }
      // The switchboard validates it.
      return { type: "session-setting", sessionId, key: values.key, value } as RequestBody;
    }
    case "settings": {
      let settings: unknown;
      try {
        settings = JSON.parse(await readStdin());
      } catch {
        throw new Error("settings reads a JSON object on stdin");
      }
      // The switchboard validates it.
      return { type: "settings", sessionId, settings } as RequestBody;
    }
    case "limits": {
      let reading: unknown;
      try {
        reading = JSON.parse(await readStdin());
      } catch {
        throw new Error("limits reads a JSON object on stdin");
      }
      if (typeof reading !== "object" || reading === null || Array.isArray(reading)) {
        throw new Error("limits reads a JSON object on stdin");
      }
      // The switchboard validates it.
      return { ...reading, type: "limits", sessionId } as RequestBody;
    }
    case "commands": {
      const project = parseProjectFile(await readStdin(), projectFileName(), values.project);
      for (const warning of project.warnings ?? []) {
        process.stderr.write(`teleclaude: ${warning}\n`);
      }
      return { type: "commands", sessionId, commands: project.commands };
    }
    case "session-history": {
      const range = historyRange({
        ids: values.ids,
        last: values.last,
        sinceId: values["since-id"],
        fromId: values["from-id"],
        toId: values["to-id"],
        since: values.since,
        until: values.until,
      });
      return {
        type: verb,
        sessionId,
        range,
        ...(values.with !== undefined && values.with !== "" && { with: values.with }),
      };
    }
    case "history":
    case "history-count": {
      const chatId = integer("chat", values.chat);
      const threadId = integer("thread", values.thread);
      const range = historyRange({
        afterInstruction: values["after-instruction"],
        ids: values.ids,
        last: values.last,
        sinceId: values["since-id"],
        fromId: values["from-id"],
        toId: values["to-id"],
        since: values.since,
        until: values.until,
      });
      return {
        type: verb,
        sessionId,
        range,
        ...(chatId !== undefined && { chatId }),
        ...(threadId !== undefined && { threadId }),
        ...(values.unread === true && { unread: true }),
        ...(values.kept === true && { kept: true }),
        ...(values.pinned === true && { pinned: true }),
        ...(values.tag !== undefined && { tag: values.tag }),
        ...(values.peek === true && { peek: true }),
      };
    }
    case "keep": {
      const chatId = integer("chat", values.chat);
      const threadId = integer("thread", values.thread);
      const ephemeralId = integer("ephemeral", values.ephemeral);
      const rangeOptions = {
        ids: values.ids,
        last: values.last,
        sinceId: values["since-id"],
        fromId: values["from-id"],
        toId: values["to-id"],
        since: values.since,
        until: values.until,
      };
      const given = Object.values(rangeOptions).some((value) => value !== undefined);
      if (ephemeralId !== undefined && given) {
        throw new Error("give --ephemeral or a range, not both");
      }
      if (ephemeralId === undefined && !given) {
        throw new Error(
          "say which messages: --ids, --last, --since-id, --from-id/--to-id, --since or --ephemeral",
        );
      }
      return {
        type: "keep",
        sessionId,
        // An ephemeral message is found by its id alone, anywhere in the chat.
        range: ephemeralId !== undefined ? { kind: "ids" } : historyRange(rangeOptions),
        ...(ephemeralId !== undefined && { ephemeralId }),
        ...(chatId !== undefined && { chatId }),
        ...(threadId !== undefined && { threadId }),
        until: keepUntil(values.for),
      };
    }
    case "pins": {
      const action = values.action ?? "list";
      if (!(PINS_ACTIONS as readonly string[]).includes(action)) {
        throw new Error(`--action must be one of ${PINS_ACTIONS.join(", ")}`);
      }
      const chatId = integer("chat", values.chat);
      const limit = integer("limit", values.limit);
      const messageIds =
        values.ids === undefined || values.ids === ""
          ? undefined
          : values.ids.split(",").map((part) => {
              const id = integer("ids", part.trim());
              if (id === undefined || id <= 0) {
                throw new Error("--ids must be message ids separated by commas");
              }
              return id;
            });
      const before =
        values.before === undefined
          ? undefined
          : parseTimePoint(values.before, Date.now(), "before");
      return {
        type: "pins",
        sessionId,
        action: action as PinsAction,
        ...(chatId !== undefined && { chatId }),
        ...(messageIds !== undefined && { messageIds }),
        ...(before !== undefined && { before }),
        ...(limit !== undefined && { limit }),
      };
    }
    case "download": {
      const messageId = integer("message", values.message);
      if (messageId === undefined) {
        throw new Error("--message is required");
      }
      if (!values.dir) {
        throw new Error("--dir is required: the directory to write the file to");
      }
      const chatId = integer("chat", values.chat);
      return {
        type: "download",
        sessionId,
        messageId,
        dir: values.dir,
        ...(chatId !== undefined && { chatId }),
        ...(values.secretary === true && { secretary: true }),
      };
    }
    case "transcribe": {
      const messageId = integer("message", values.message);
      if (messageId === undefined) {
        throw new Error("--message is required");
      }
      const chatId = integer("chat", values.chat);
      return {
        type: "transcribe",
        sessionId,
        messageId,
        ...(chatId !== undefined && { chatId }),
        ...(values.retry === true && { retry: true }),
      };
    }
    case "send-media": {
      let body: Record<string, unknown>;
      try {
        body = JSON.parse(await readStdin()) as Record<string, unknown>;
      } catch {
        throw new Error("send-media reads a JSON object on stdin");
      }
      const chatId = integer("chat", values.chat);
      const threadId = integer("thread", values.thread);
      // The switchboard validates the files, caption and flags.
      return {
        ...body,
        type: "send-media",
        sessionId,
        ...(chatId !== undefined && { chatId }),
        ...(threadId !== undefined && { threadId }),
        ...ephemeralOptions(),
        ...replyOptions(false),
      } as RequestBody;
    }
    case "poll": {
      let input: unknown;
      try {
        input = JSON.parse(await readStdin());
      } catch {
        throw new Error("the poll settings must be JSON");
      }
      if (input === null || typeof input !== "object" || Array.isArray(input)) {
        throw new Error("the poll settings must be a JSON object");
      }
      const { notify_reactions: notify, ...settings } = input as Record<string, unknown>;
      return {
        type: "poll-create",
        sessionId,
        poll: pollSpecFromTool(settings),
        ...(notify === true && { notifyReactions: true }),
        ...replyOptions(false),
      };
    }
    case "poll-close":
    case "poll-results": {
      if (!values.poll) {
        throw new Error("--poll is required");
      }
      return { type: verb, sessionId, pollId: values.poll };
    }
    case "polls":
      return { type: "polls", sessionId, ...(values.open === true && { open: true }) };
    case "contacts": {
      const kind = values.kind ?? "all";
      if (kind !== "users" && kind !== "groups" && kind !== "all") {
        throw new Error("--kind must be users, groups or all");
      }
      const limit = integer("limit", values.limit);
      return { type: "contacts", sessionId, kind, limit: limit ?? 50 };
    }
    case "logs": {
      // The query as JSON on stdin; since/until may be spans back (30m, 2h, 1d) or ISO times.
      const text = (await readStdin()).trim();
      let raw: Record<string, unknown> = {};
      if (text !== "") {
        try {
          raw = JSON.parse(text) as Record<string, unknown>;
        } catch {
          throw new Error("the logs query on stdin must be JSON");
        }
      }
      const now = Date.now();
      for (const key of ["since", "until"] as const) {
        if (typeof raw[key] === "string") {
          raw[key] = parseTimePoint(raw[key] as string, now, key);
        }
      }
      return { type: "logs", sessionId, query: parseLogsQuery(raw) };
    }
    case "topics": {
      const chatId = integer("chat", values.chat);
      return { type: "topics", sessionId, ...(chatId !== undefined && { chatId }) };
    }
    case "secretary": {
      // Secretary mode: --action=connections|chats|history|reply|set|transcribe|draft; a reply's or a draft's text
      // on stdin. set: --chat=<id> or --username=@name (or * for the default), --route=on|off
      // and/or --reply=on|off. history: --before-id/--after-id (message ids), --since/--until
      // (a span back or ISO). transcribe: --chat=<id> --message=<id> [--retry].
      const action = values.action ?? "connections";
      if (
        action !== "connections" &&
        action !== "chats" &&
        action !== "history" &&
        action !== "reply" &&
        action !== "reply-media" &&
        action !== "set" &&
        action !== "transcribe" &&
        action !== "draft"
      ) {
        throw new Error(
          "--action must be connections, chats, history, reply, reply-media, set, transcribe or draft",
        );
      }
      const now = Date.now();
      const before = integer("before-id", values["before-id"]);
      const after = integer("after-id", values["after-id"]);
      const since =
        values.since === undefined ? undefined : parseTimePoint(values.since, now, "since");
      const until =
        values.until === undefined ? undefined : parseTimePoint(values.until, now, "until");
      const messageId = integer("message", values.message);
      const chatId = integer("chat", values.chat);
      const onOff = (name: string, value: string | undefined): boolean | undefined => {
        if (value === undefined) {
          return undefined;
        }
        if (value !== "on" && value !== "off") {
          throw new Error(`--${name} must be on or off`);
        }
        return value === "on";
      };
      const route = onOff("route", values.route);
      const reply = onOff("reply", values.reply);
      const limit = integer("limit", values.limit);
      const text = action === "reply" || action === "draft" ? await readStdin() : undefined;
      // reply-media: {"files":[{"path","kind"}],"copy":[ids],"caption","format"} on stdin; the
      // switchboard validates it.
      let media: Record<string, unknown> = {};
      if (action === "reply-media") {
        try {
          media = JSON.parse(await readStdin()) as Record<string, unknown>;
        } catch {
          throw new Error("reply-media reads a JSON object on stdin");
        }
        if (media === null || typeof media !== "object" || Array.isArray(media)) {
          throw new Error("reply-media reads a JSON object on stdin");
        }
        const { files, copy, caption, format } = media;
        media = {
          ...(files !== undefined && { files }),
          ...(copy !== undefined && { copy }),
          ...(caption !== undefined && { caption }),
          ...(format !== undefined && { format }),
        };
      }
      return {
        type: "secretary",
        sessionId,
        action,
        ...(chatId !== undefined && { chatId }),
        ...(values.username !== undefined && { chat: values.username }),
        ...(limit !== undefined && { limit }),
        ...(before !== undefined && { before }),
        ...(after !== undefined && { after }),
        ...(since !== undefined && { since }),
        ...(until !== undefined && { until }),
        ...(messageId !== undefined && { messageId }),
        ...(values.retry === true && { retry: true }),
        ...(text !== undefined && { text }),
        ...(route !== undefined && { route }),
        ...(reply !== undefined && { reply }),
        ...media,
      } as RequestBody;
    }
    case "jobs": {
      const kind = values.action ?? "list";
      if (kind === "list") {
        return { type: "jobs", sessionId };
      }
      if (kind === "remove") {
        return { type: "jobs", sessionId, action: parseJobsAction({ kind, name: values.job }) };
      }
      const input = (await readStdin()).trim();
      let job: unknown;
      try {
        job = JSON.parse(input === "" ? "null" : input);
      } catch {
        throw new Error(
          `jobs --action=${kind} reads the job as JSON on stdin, such as {"name":"digest","schedule":"0 9 * * *","program":"job:digest"}`,
        );
      }
      return { type: "jobs", sessionId, action: parseJobsAction({ kind, job }) };
    }
    case "info": {
      const chatId = integer("chat", values.chat);
      return { type: "info", sessionId, ...(chatId !== undefined && { chatId }) };
    }
    case "react": {
      const messageId = integer("message", values.message);
      if (messageId === undefined) {
        throw new Error("--message is required");
      }
      const chatId = integer("chat", values.chat);
      const custom = values["custom-emoji"];
      if (custom !== undefined && custom !== "" && !CUSTOM_EMOJI_ID.test(custom)) {
        throw new Error("--custom-emoji must be a custom emoji id (digits)");
      }
      if (
        custom !== undefined &&
        custom !== "" &&
        values.emoji !== undefined &&
        values.emoji !== ""
      ) {
        throw new Error("give --emoji or --custom-emoji, not both");
      }
      return {
        type: "react",
        sessionId,
        messageId,
        ...(chatId !== undefined && { chatId }),
        ...(values.emoji !== undefined && values.emoji !== "" && { emoji: values.emoji }),
        ...(values["custom-emoji"] !== undefined &&
          values["custom-emoji"] !== "" && { customEmojiId: values["custom-emoji"] }),
      };
    }
    case "chat-action": {
      const chatId = integer("chat", values.chat);
      const threadId = integer("thread", values.thread);
      const stop = values.stop === true;
      const action = values.action;
      if (stop && action !== undefined) {
        throw new Error("give --action or --stop, not both");
      }
      if (!stop && !isChatAction(action)) {
        throw new Error(`--action must be one of ${CHAT_ACTIONS.join(", ")} (or --stop)`);
      }
      const seconds = integer("seconds", values.seconds);
      const maxSeconds = CHAT_ACTION_MAX_MS / 1000;
      if (seconds !== undefined && (seconds < 1 || seconds > maxSeconds)) {
        throw new Error(`--seconds must be between 1 and ${maxSeconds}`);
      }
      return {
        type: "chat-action",
        sessionId,
        ...(chatId !== undefined && { chatId }),
        ...(threadId !== undefined && { threadId }),
        ...(stop || !isChatAction(action) ? { stop: true as const } : { action }),
        ...(seconds !== undefined && !stop && { durationMs: seconds * 1000 }),
      };
    }
    case "request-users": {
      const chatId = integer("chat", values.chat);
      const threadId = integer("thread", values.thread);
      const input = (await readStdin()).trim();
      let spec: unknown;
      try {
        spec = input === "" ? {} : JSON.parse(input);
      } catch {
        throw new Error(
          'request-users reads the request as JSON on stdin, such as {"text":"Who should I add?","quantity":1}',
        );
      }
      return {
        type: "request-users",
        sessionId,
        ...(chatId !== undefined && { chatId }),
        ...(threadId !== undefined && { threadId }),
        request: parseUsersRequestSpec(spec),
      };
    }
    case "one-shot-link": {
      const input = (await readStdin()).trim();
      let link: unknown;
      try {
        link = JSON.parse(input === "" ? "null" : input);
      } catch {
        throw new Error(
          'one-shot-link reads the link as JSON on stdin, such as {"kind":"upload","label":"the logs"}',
        );
      }
      return { type: "one-shot-link", sessionId, link: parseOneShotLinkSpec(link) };
    }
    case "timer": {
      const kind = values.action ?? "list";
      if (kind === "set") {
        const input = (await readStdin()).trim();
        let spec: unknown;
        try {
          spec = JSON.parse(input === "" ? "null" : input);
        } catch {
          throw new Error(
            'timer --action=set reads the timer as JSON on stdin, such as {"in":"30m","note":"close the poll"}',
          );
        }
        return { type: "timer", sessionId, action: parseTimerAction({ kind, spec }) };
      }
      return {
        type: "timer",
        sessionId,
        action: parseTimerAction({
          kind,
          ...(values.all === true && { all: true }),
          ...(values.timer !== undefined && { id: values.timer }),
          ...(values["timer-name"] !== undefined && { name: values["timer-name"] }),
        }),
      };
    }
    case "reactions-subscribe":
    case "reactions-unsubscribe": {
      const chatId = integer("chat", values.chat);
      const messageId = integer("message", values.message);
      return {
        type: verb,
        sessionId,
        ...(chatId !== undefined && { chatId }),
        ...(messageId !== undefined && { messageId }),
      };
    }
    case "send": {
      const text = await readStdin();
      const chatId = integer("chat", values.chat);
      const threadId = integer("thread", values.thread);
      return {
        type: "send",
        sessionId,
        text,
        ...(chatId !== undefined && { chatId }),
        ...(threadId !== undefined && { threadId }),
        ...(values["notify-reactions"] === true && { notifyReactions: true }),
        ...ephemeralOptions(),
        ...buttonOptions(),
        ...formatOptions(),
        ...(values.silent === true && { silent: true }),
        ...(values.via !== undefined && { via: values.via }),
        ...(values["fan-out"] !== undefined && { fanOut: values["fan-out"] }),
        ...replyOptions(true),
      };
    }
    case "session-send": {
      // A message to another of the bot's sessions (#225, step 11); the text on stdin.
      const text = await readStdin();
      const replyTo = values["reply-to"];
      let to: SessionSendTarget | undefined;
      if (values.targets !== undefined) {
        let list: unknown;
        try {
          list = JSON.parse(values.targets);
        } catch {
          throw new Error("--targets must be a JSON array of session names or identities");
        }
        to = parseSendTarget(list);
      } else if (values.target !== undefined && values.target.trim() !== "") {
        to = parseSendTarget(values.target);
      } else if (replyTo === undefined) {
        throw new Error(
          "--target is required: the session's identity or name, or role:<name>; or --targets",
        );
      }
      const files = values.files === undefined ? undefined : await sessionFiles(values.files);
      const deadline =
        values.deadline === undefined || values.deadline.trim() === ""
          ? undefined
          : parseShortDuration(values.deadline, "--deadline");
      let concerns: unknown;
      if (values.concerns !== undefined && values.concerns.trim() !== "") {
        try {
          concerns = JSON.parse(values.concerns);
        } catch {
          throw new Error("--concerns must be a JSON array of concerns ({kind, text, references})");
        }
      }
      return {
        type: "session-send",
        sessionId,
        ...(to !== undefined && { to }),
        text,
        ...(values.hold === false && { hold: false }),
        ...(replyTo !== undefined && { replyTo }),
        ...(files !== undefined && { files: files.map((file) => ({ path: file })) }),
        ...(deadline !== undefined && { deadline }),
        ...(concerns !== undefined && { concerns: concerns as SessionConcern[] }),
      };
    }
    case "hand-off": {
      // A hand-off's files (see hand-offs.ts); from another host, fetched below.
      const handOff = values["hand-off"];
      if (handOff === undefined || !/^[0-9a-f]{32}$/.test(handOff)) {
        throw new Error("--hand-off is required: the hand-off's id from the message");
      }
      return { type: "hand-off", sessionId, handOff };
    }
    case "spawn": {
      // A new session, started by a runner (docs/design/spawning.md); its first message on stdin.
      const message = await readStdin();
      const where = values.folder ?? "root";
      let folder: unknown;
      if (where === "same" || where === "root") {
        folder = { kind: where };
      } else if (where === "extension") {
        // An extension's folder (docs/design/runner-extensions.md): its spec, opaque here.
        if (values.extension === undefined || values["folder-spec"] === undefined) {
          throw new Error("--folder=extension needs --extension and --folder-spec (JSON)");
        }
        let spec: unknown;
        try {
          spec = JSON.parse(values["folder-spec"]);
        } catch {
          throw new Error("--folder-spec must be JSON");
        }
        folder = { kind: "extension", extension: values.extension, spec };
      } else {
        folder = { kind: "path", path: path.resolve(sessionProject(), where) };
      }
      return {
        type: "spawn",
        sessionId,
        ...(values.runner !== undefined && { runner: values.runner }),
        spec: parseSpawnSpec({
          folder,
          ...(values["spawn-name"] !== undefined && { name: values["spawn-name"] }),
          ...(values.roles !== undefined && { roles: parseRoleList(values.roles) }),
          ...(message.trim() !== "" && { message }),
          ...(values.lifetime !== undefined && { lifetime: values.lifetime }),
          ...(values.model !== undefined && { model: values.model }),
        }),
      };
    }
    case "runner-restart": {
      // A runner restarts in its own place: the runner of --target's session, else this one's.
      const when = values.when ?? "idle";
      if (when !== "idle" && when !== "now") {
        throw new Error("--when must be idle or now");
      }
      return {
        type: "runner-restart",
        sessionId,
        ...(values.target !== undefined &&
          values.target.trim() !== "" && { session: values.target.trim() }),
        when,
      };
    }
    case "handoff": {
      // The owner hands what is held for one session to another (#225).
      if (values["from-session"] === undefined || values.target === undefined) {
        throw new Error("--from-session and --target are required: the sessions' names");
      }
      return { type: "handoff", sessionId, from: values["from-session"], to: values.target };
    }
    case "handoff-refusal": {
      // The refusal triage wrote for a hand-off to an unavailable role; the text on stdin.
      const chatId = integer("chat", values.chat);
      const messageId = integer("message", values.message);
      if (chatId === undefined || messageId === undefined) {
        throw new Error("--chat and --message are required: the message's chat and id");
      }
      return values.failed === true
        ? { type: "handoff-refusal", sessionId, chatId, messageId, failed: true }
        : { type: "handoff-refusal", sessionId, chatId, messageId, text: await readStdin() };
    }
    case "handoff-message": {
      // The session's triage hands a message routed to it to a role (delegation.triage.handoff).
      const chatId = integer("chat", values.chat);
      const messageId = integer("message", values.message);
      if (chatId === undefined || messageId === undefined) {
        throw new Error("--chat and --message are required: the message's chat and id");
      }
      const [role, ...more] = parseRoleList(values.role ?? "");
      if (role === undefined || more.length > 0) {
        throw new Error("--role is required: one role's name");
      }
      const holder = values.holder;
      return {
        type: "handoff-message",
        sessionId,
        chatId,
        messageId,
        role,
        ...(holder !== undefined && holder !== "" && { holder }),
      };
    }
    case "welcome-post": {
      // A helper's welcome for a join the switchboard handed over; the text on stdin.
      const text = await readStdin();
      const welcomeId = integer("welcome", values.welcome);
      if (welcomeId === undefined) {
        throw new Error("--welcome is required: the welcome request's id");
      }
      if (values.by !== "triage" && values.by !== "delegate" && values.by !== "agent") {
        throw new Error("--by must be triage, delegate or agent");
      }
      return {
        type: "welcome-post",
        sessionId,
        welcomeId,
        text,
        by: values.by,
        ...(values.photo !== undefined && { photo: values.photo }),
      };
    }
    case "stickers": {
      let action: unknown;
      try {
        action = JSON.parse(await readStdin());
      } catch {
        throw new Error(
          'stickers reads the action as JSON on stdin, such as {"kind":"pack","op":"list"}',
        );
      }
      return { type: "stickers", sessionId, action: parseStickersAction(action) };
    }
    case "apps": {
      let action: unknown;
      try {
        action = JSON.parse(await readStdin());
      } catch {
        throw new Error(
          'apps reads the action as JSON on stdin, such as {"kind":"publish","dir":"/abs/app"}',
        );
      }
      return { type: "apps", sessionId, action: parseAppsAction(action) };
    }
    case "command-answer": {
      // An answer to a code command's push: {request, text?, data?} on stdin; --by who answered.
      let answer: unknown;
      try {
        answer = JSON.parse(await readStdin());
      } catch {
        throw new Error(
          'command-answer reads the answer as JSON on stdin, such as {"request":"c…","text":"…"}',
        );
      }
      if (values.by !== undefined && !["triage", "delegate", "agent"].includes(values.by)) {
        throw new Error("--by must be triage, delegate or agent");
      }
      return {
        type: "command-answer",
        sessionId,
        answer: parseCommandAnswer(answer),
        ...(values.by !== undefined && { by: values.by }),
      };
    }
    case "role-pick-answer": {
      // A triage pick's choice: {request, holder} or {request, error} on stdin (model output stays off argv).
      let answer: { request?: unknown; holder?: unknown; error?: unknown };
      try {
        answer = JSON.parse(await readStdin());
      } catch {
        throw new Error(
          'role-pick-answer reads JSON on stdin, such as {"request":"p…","holder":"alpha"}',
        );
      }
      if (typeof answer !== "object" || answer === null || typeof answer.request !== "string") {
        throw new Error("role-pick-answer needs the request's id");
      }
      return {
        type: "role-pick-answer",
        sessionId,
        request: answer.request,
        ...(typeof answer.holder === "string" && { holder: answer.holder }),
        ...(typeof answer.error === "string" && { error: answer.error }),
      };
    }
    case "inline-discover-answer": {
      // The triage model's keyword for an inline query: {request, keyword} (none: no keyword) or {request, error} on stdin.
      let answer: { request?: unknown; keyword?: unknown; error?: unknown };
      try {
        answer = JSON.parse(await readStdin());
      } catch {
        throw new Error(
          'inline-discover-answer reads JSON on stdin, such as {"request":"d…","keyword":"cat"}',
        );
      }
      if (typeof answer !== "object" || answer === null || typeof answer.request !== "string") {
        throw new Error("inline-discover-answer needs the request's id");
      }
      return {
        type: "inline-discover-answer",
        sessionId,
        request: answer.request,
        ...(typeof answer.keyword === "string" && { keyword: answer.keyword }),
        ...(typeof answer.error === "string" && { error: answer.error }),
      };
    }
    case "guard-decide": {
      // The triage model's decision on a join request the guard handed over; the reason on stdin.
      const reason = await readStdin();
      const requestId = integer("request", values.request);
      if (requestId === undefined) {
        throw new Error("--request is required: the guard request's id");
      }
      const decision = values.decision;
      if (decision !== "approve" && decision !== "decline" && decision !== "queue") {
        throw new Error("--decision must be approve, decline or queue");
      }
      return {
        type: "guard-decide",
        sessionId,
        requestId,
        decision,
        ...(reason.trim() !== "" && { reason: reason.trim() }),
      };
    }
    case "edit": {
      let body: unknown;
      try {
        body = JSON.parse(await readStdin());
      } catch {
        throw new Error('edit reads a JSON object on stdin, such as {"messageId":42,"text":"…"}');
      }
      if (body === null || typeof body !== "object" || Array.isArray(body)) {
        throw new Error("edit reads a JSON object on stdin");
      }
      const chatId = integer("chat", values.chat);
      // The switchboard validates the fields.
      return {
        ...(body as Record<string, unknown>),
        type: "edit",
        sessionId,
        ...(chatId !== undefined && { chatId }),
      } as RequestBody;
    }
    case "delete-own": {
      const chatId = integer("chat", values.chat);
      const ephemeralId = integer("ephemeral", values.ephemeral);
      const ids =
        values.ids === undefined
          ? undefined
          : values.ids.split(",").map((id) => integer("ids", id.trim()) as number);
      return {
        type: "delete-own",
        sessionId,
        ...(chatId !== undefined && { chatId }),
        ...(ids !== undefined && { messageIds: ids }),
        ...(ephemeralId !== undefined && { ephemeralId }),
      };
    }
    case "forward": {
      if (values.ids === undefined) {
        throw new Error("--ids is required: the message ids to forward, such as 42,43");
      }
      const fromChatId = integer("from-chat", values["from-chat"]);
      const chatId = integer("chat", values.chat);
      const threadId = integer("thread", values.thread);
      const messageIds = values.ids.split(",").map((id) => integer("ids", id.trim()) as number);
      return {
        type: "forward",
        sessionId,
        messageIds,
        ...(fromChatId !== undefined && { fromChatId }),
        ...(chatId !== undefined && { chatId }),
        ...(threadId !== undefined && { threadId }),
        ...(values.copy === true && { copy: true }),
        ...(values.protect === true && { protect: true }),
        ...(values.silent === true && { silent: true }),
      };
    }
    case "draft": {
      // The draft text comes on stdin, as send's does.
      const text = await readStdin();
      const draftId = integer("draft-id", values["draft-id"]);
      if (draftId === undefined) {
        throw new Error("--draft-id is required: a positive number naming the draft");
      }
      const chatId = integer("chat", values.chat);
      const threadId = integer("thread", values.thread);
      return {
        type: "draft",
        sessionId,
        draftId,
        text,
        ...(chatId !== undefined && { chatId }),
        ...(threadId !== undefined && { threadId }),
      };
    }
    case "admin": {
      let action: unknown;
      try {
        action = JSON.parse(await readStdin());
      } catch {
        throw new Error(
          'admin reads the action as JSON on stdin, such as {"kind":"pin","messageId":42}',
        );
      }
      const chatId = integer("chat", values.chat);
      return {
        type: "admin",
        sessionId,
        ...(chatId !== undefined && { chatId }),
        action: parseAdminAction(action),
      };
    }
    case "widget": {
      let action: unknown;
      try {
        action = JSON.parse(await readStdin());
      } catch {
        throw new Error(
          'widget reads the action as JSON on stdin, such as {"kind":"create","layoutPath":"/tmp/w.html"}',
        );
      }
      const chatId = integer("chat", values.chat);
      return {
        type: "widget",
        sessionId,
        ...(chatId !== undefined && { chatId }),
        action: parseWidgetAction(action),
        ...replyOptions(false),
      };
    }
    case "owner-request": {
      // The text comes on stdin: it may be long, and is the sandbox's own words.
      const text = (await readStdin()).trim();
      if (text === "") {
        throw new Error("owner-request reads what to ask the owner on stdin");
      }
      return { type: "owner-request", sessionId, text };
    }
    case "permission": {
      let action: unknown;
      try {
        action = JSON.parse(await readStdin());
      } catch {
        throw new Error(
          'permission reads the action as JSON on stdin, such as {"kind":"wait","requestId":3,"waitMs":5000}',
        );
      }
      return { type: "permission", sessionId, action: parsePermissionAction(action) };
    }
    case "button-presses": {
      const messageId = integer("message", values.message);
      if (messageId === undefined) {
        throw new Error("--message is required: the bot's message with the buttons");
      }
      const chatId = integer("chat", values.chat);
      return {
        type: "button-presses",
        sessionId,
        messageId,
        ...(chatId !== undefined && { chatId }),
      };
    }
    default:
      throw new Error(
        `unknown command "${verb}"; use attach, detach, forget, status, sessions, health, metrics, doctor, resume, send, edit, delete-own, admin, button-presses, info, react, chat-action, request-users, one-shot-link, timer, reactions-subscribe, reactions-unsubscribe, history, history-count, keep, pins, logs, contacts, topics, secretary, download, transcribe, send-media, poll, poll-close, poll-results, polls, widget, delegation, commands, delegate-settings, widget-settings, resumable or bots`,
      );
  }
}

const TRANSCRIPTION_ACTIONS = [
  "status",
  "install",
  "uninstall",
  "models",
  "download",
  "remove-model",
];

/**
 * The managed transcription environment of the resolved bot: status, install
 * (progress as `{"progress": ...}` lines before the result), uninstall, and
 * its models (list, download one more, remove one that isn't configured).
 * Needs no running switchboard and no Telegram.
 */
async function transcription(action: string): Promise<number> {
  const config = await loadClientConfig();
  const invalid = values.bot ? invalidBotError(config, values.bot) : undefined;
  if (invalid !== undefined) {
    throw invalid;
  }
  const bot = values.bot
    ? config.bots.get(values.bot)
    : resolveBot(config, { projectDir: values.project });
  if (bot === undefined) {
    throw new Error(`no bot "${values.bot}" is configured`);
  }
  if (bot.remote !== undefined) {
    throw new Error(
      `${bot.name}'s switchboard is another user's: its transcription is theirs to set up`,
    );
  }
  const settings = bot.transcribe;
  if (action === "status") {
    print({ ok: true, bot: bot.name, transcription: await envStatus(settings) });
    return 0;
  }
  if (!TRANSCRIPTION_ACTIONS.includes(action)) {
    throw new Error(
      `unknown transcription action "${action}"; use ${TRANSCRIPTION_ACTIONS.join(", ")}`,
    );
  }
  if (settings === undefined) {
    throw new Error(
      `transcription is not set up for ${bot.name}: add a transcribe section to the config`,
    );
  }
  if (settings.kind !== "managed") {
    throw new Error(
      `${bot.name} uses its own transcribe command; teleclaude only installs its managed environment`,
    );
  }
  if (action === "models") {
    print({ ok: true, bot: bot.name, models: await listModels(settings) });
    return 0;
  }
  if (action === "download" || action === "remove-model") {
    const model = values.model;
    if (model === undefined || model === "") {
      throw new Error(`transcription ${action} needs --model=<name>`);
    }
    if (action === "download") {
      await downloadModel(settings, model, { progress: (line) => print({ progress: line }) });
      print({ progress: `${model} is downloaded` });
    } else {
      const removed = await removeModel(settings, model);
      print({ progress: removed ? `removed ${model}` : `${model} was not downloaded` });
    }
    print({ ok: true, bot: bot.name, models: await listModels(settings) });
    return 0;
  }
  if (action === "install") {
    await installEnv(settings, { progress: (line) => print({ progress: line }) });
  } else {
    const removed = await uninstallEnv(settings.venv);
    print({ progress: removed ? `removed ${settings.venv}` : `${settings.venv} was not there` });
  }
  print({ ok: true, bot: bot.name, transcription: await envStatus(settings) });
  return 0;
}

/** The project folder this session runs in (the plugin passes it; else the working folder). */
function sessionProject(): string {
  return values.project || process.cwd();
}

/** This session's identity file for a bot (#225): per bot, project and name. */
function identityFile(bot: string): string {
  const project = sessionProject();
  return identityPath(identityDir(), bot, project, sessionName(values.name, project));
}

/** What this session says about itself when it attaches, with the identity it stored. */
async function identityClaim(bot: string): Promise<IdentityClaimInput> {
  const project = sessionProject();
  const stored = await readIdentity(identityFile(bot));
  let user: string | undefined;
  try {
    user = userInfo().username || undefined;
  } catch {
    user = undefined;
  }
  const nameGivenAt = nameGivenAtOf(process.env[NAME_GIVEN_AT_ENV]);
  return {
    ...(stored !== undefined && { id: stored }),
    name: sessionName(values.name, project),
    // Given explicitly to the runner: it wins over a name the session gave itself before.
    ...(nameGivenAt !== undefined && values.name !== undefined && { nameGivenAt }),
    project: project.slice(0, 512),
    host: hostname().slice(0, 512) || "localhost",
    ...(user !== undefined && { user: user.slice(0, 512) }),
    // What it is and where it runs, as this host and the harness's environment say.
    facts: collectFacts({
      platform: platform(),
      arch: arch(),
      release: release(),
      env: process.env,
      ...(values.capabilities !== undefined && { capabilities: values.capabilities }),
    }),
  };
}

/**
 * The configured bots this session may attach to again by itself: their
 * stores, read without starting a switchboard, say its attachment dropped and is
 * still the latest (no deliberate detach, no takeover since). Other OS
 * users' bots, whose stores are not readable here, are listed when this
 * session has an identity on them: their switchboards decide on attach.
 */
async function resumableBots(sessionId: string): Promise<ResumableBot[]> {
  const config = await loadClientConfig();
  const found: ResumableBot[] = [];
  for (const bot of config.bots.values()) {
    if (bot.setupMode) {
      continue;
    }
    // A session that restarted under a new harness id is still the same one by its identity.
    const identity = await readIdentity(identityFile(bot.name));
    if (bot.remote !== undefined) {
      if (identity !== undefined) {
        found.push({
          bot: bot.name,
          label: sessionName(values.name, sessionProject()),
          remote: true,
        });
      }
      continue;
    }
    const record = readResumable(storePath(bot.fileKey), sessionId, identity);
    if (record !== undefined) {
      found.push({
        bot: bot.name,
        label: record.label,
        ...(record.endedAt !== undefined && { droppedAt: record.endedAt }),
      });
    }
  }
  return found;
}

/**
 * A bot's running switchboard, asked for its status, health and bot (getMe);
 * undefined when none runs. Never starts one.
 */
async function askSwitchboard(bot: BotConfig): Promise<SwitchboardAnswers | undefined> {
  let connection: SwitchboardConnection;
  try {
    connection = await connectToBot(bot);
  } catch (error) {
    if (bot.remote?.ssh !== undefined) {
      // Over ssh, why it failed (ssh's own words, the relay's) is the finding.
      throw error;
    }
    return undefined;
  }
  try {
    const sessionId = values.session || "ctl";
    const answers: SwitchboardAnswers = {};
    const status = await connection.request({ type: "status", sessionId });
    if (status.status !== undefined) {
      answers.status = status.status;
    }
    try {
      const health = await connection.request({ type: "health", sessionId });
      if (health.health !== undefined) {
        answers.health = health.health;
      }
    } catch {
      // An older switchboard may not report its health: the status still counts.
    }
    try {
      const info = await connection.request({ type: "info", sessionId });
      if (info.info?.kind === "bot") {
        answers.bot = info.info.info.bot;
      }
    } catch (error) {
      answers.botError = (error as Error).message;
    }
    return answers;
  } finally {
    connection.close();
  }
}

/** `ctl doctor`: the local checks, as one JSON line; exit 0 pass, 1 warn, 2 fail. */
async function doctor(): Promise<number> {
  const uid = process.getuid?.();
  const report = await runDoctor({
    configFile: defaultConfigPath(),
    nodeVersion: process.versions.node,
    pluginRoot: pluginRoot() ?? process.cwd(),
    build: readBuild(),
    runtimeDir: runtimeDir(),
    dataDir: dataDir(),
    telemetryDir: (bot) => bot.telemetry.dir ?? defaultTelemetryDir(),
    startupLog: path.join(homedir(), ".local", "state", "teleclaude", "plugin-start.log"),
    ask: askSwitchboard,
    transcription: (bot) => envStatus(bot.transcribe),
    now: Date.now,
    ...(uid !== undefined && { uid }),
    ...(values.bot && { only: values.bot }),
  });
  print({ ok: true, doctor: report });
  return doctorExitCode(report.status);
}

async function main(): Promise<number> {
  const [verb = ""] = positionals;
  if (verb === "doctor") {
    return doctor();
  }
  if (verb === "bots") {
    print({ ok: true, ...(await listBots(values.project)) });
    return 0;
  }
  if (verb === "transcription") {
    return transcription(positionals[1] ?? "status");
  }
  if (verb === "install-cli") {
    // Only on request (/teleclaude install-cli): ~/.local/bin/teleclaude.
    const action = positionals[1] ?? "install";
    if (action !== "install" && action !== "remove") {
      throw new Error("install-cli takes install or remove");
    }
    const result =
      action === "remove"
        ? await removeLauncher({ home: homedir() })
        : await installLauncher({
            home: homedir(),
            nodePath: await stableNodePath(
              process.execPath,
              process.env.PATH,
              undefined,
              undefined,
              wellKnownNodeDirs(homedir(), process.env),
            ),
            pathList: process.env.PATH,
          });
    print({ ...result, action });
    return result.ok ? 0 : 1;
  }
  if (verb === "latest-chat") {
    // Where the session's replies go by default from now on: kept here for its MCP server.
    if (!values.session) {
      throw new Error("--session is required");
    }
    let raw: unknown;
    try {
      raw = JSON.parse(await readStdin());
    } catch {
      throw new Error("the latest chat on stdin must be JSON");
    }
    const chat = latestChatOf(raw);
    if (chat === undefined) {
      throw new Error("the latest chat needs bot and chatId (threadId, ephemeral optional)");
    }
    await writeLatestChat(latestChatPath(values.session), chat);
    print({ ok: true });
    return 0;
  }
  if (verb === "restart") {
    let target: SwitchboardTarget;
    try {
      target = await resolveTarget(values.project, values.bot);
    } catch (error) {
      if (!(error instanceof ConfigError)) {
        throw error;
      }
      // Stopping it now would leave the bot without one: this build could not start another.
      print({
        ok: false,
        ...(values.bot !== undefined && { bot: values.bot }),
        error: "restart-failed",
        message: `${error.message}. The running switchboard was left alone.`,
      });
      return 1;
    }
    if (target.bot.remote !== undefined) {
      print({
        ok: false,
        bot: target.bot.name,
        error: "restart-failed",
        message:
          target.bot.remote.ssh !== undefined
            ? `${target.bot.name}'s switchboard runs on another host (${target.bot.remote.ssh.destination}): restart it there`
            : target.bot.remote.sandbox !== undefined
              ? `${target.bot.name}'s switchboard is the owner's: a sandbox never restarts it`
              : `${target.bot.name}'s switchboard is another user's: only they restart it`,
      });
      return 1;
    }
    try {
      const outcome = await restartSwitchboard(target.paths, {
        sessionId: values.session || "ctl",
      });
      print({ ok: true, bot: target.bot.name, ...outcome });
      return 0;
    } catch (error) {
      if (error instanceof RestartError) {
        print({ ok: false, bot: target.bot.name, error: "restart-failed", message: error.message });
        return 1;
      }
      throw error;
    }
  }
  if (verb === "resumable") {
    if (!values.session) {
      throw new Error("--session is required");
    }
    print({ ok: true, resumable: await resumableBots(values.session) });
    return 0;
  }
  if (verb === "widget-settings") {
    print({ ok: true, ...(await widgetSettings(values.project, values.bot)) });
    return 0;
  }
  if (verb === "delegate-settings") {
    const projectFile =
      values["project-file"] === undefined
        ? undefined
        : { text: await readStdin(), where: projectFileName() };
    print({ ok: true, ...(await delegateSettings(values.project, values.bot, projectFile)) });
    return 0;
  }
  // health is read-only and checked from scripts: no session needed.
  const sessionId =
    values.session ||
    (verb === "health" || verb === "metrics" || verb === "usage" ? "ctl" : undefined);
  if (!sessionId) {
    throw new Error("--session is required");
  }
  let body = withMeter(await request(verb, sessionId));
  const target = await resolveTarget(values.project, values.bot);
  // Session identity (#225): attach presents the stored one; forget names it.
  const identityAt = identityFile(target.bot.name);
  if (body.type === "attach") {
    body = { ...body, identity: await identityClaim(target.bot.name) };
  } else if (body.type === "forget") {
    const stored = await readIdentity(identityAt);
    body = { ...body, ...(stored !== undefined && { identity: stored }) };
  }

  let connection: SwitchboardConnection;
  try {
    connection = await connectToBot(target.bot);
  } catch (error) {
    if (error instanceof SwitchboardError) {
      // The shared socket answered but refused this user.
      print({ ok: false, error: error.code, message: error.message });
      return 1;
    }
    if (verb === "forget") {
      // No switchboard to tell: the stored identity goes anyway, and the next attach makes a new one.
      await deleteIdentity(identityAt);
      print({ ok: true, bot: target.bot.name, running: false, forgotten: false });
      return 0;
    }
    if (verb === "status") {
      print({ ok: true, bot: target.bot.name, running: false, ...configWarnings(target) });
      return 0;
    }
    if (verb === "sessions") {
      print({ ok: true, bot: target.bot.name, running: false, sessions: [] });
      return 0;
    }
    if (verb === "health") {
      print({
        ok: true,
        bot: target.bot.name,
        running: false,
        health: {
          status: "down",
          checks: [{ name: "switchboard", status: "down", detail: "no switchboard is running" }],
        },
      });
      return healthExitCode("down");
    }
    print({
      ok: false,
      error: "not-running",
      message: `no switchboard is running for bot ${target.bot.name}; is the session's bridge up?`,
    });
    return 1;
  }
  try {
    // Another user's switchboard opens only files this user's mode bits let it
    // read (and none from another host): the rest travel as contents.
    const downloadDir = body.type === "download" ? body.dir : undefined;
    const original = body;
    // A sandbox's socket is no other user's on this host: it names no files at all.
    const sameHost =
      target.bot.remote !== undefined &&
      target.bot.remote.ssh === undefined &&
      target.bot.remote.sandbox === undefined;
    if (target.bot.remote !== undefined) {
      body = await asContents(connection, body, sameHost);
      if (body.type === "extension-call") {
        body = await extensionFilesAsContents(connection, body, sameHost);
      }
    }
    let reply: Reply;
    try {
      reply = await connection.request(body);
    } catch (error) {
      // A path the switchboard wouldn't open (its own user can't read it, say): send the bytes.
      if (
        !sameHost ||
        (body.type !== "send-media" &&
          body.type !== "session-send" &&
          body.type !== "bot-profile" &&
          !(body.type === "secretary" && body.files !== undefined)) ||
        !(error instanceof SwitchboardError) ||
        error.code !== "not-shared"
      ) {
        throw error;
      }
      body = await asContents(connection, original, false);
      reply = await connection.request(body);
    }
    if (
      target.bot.remote !== undefined &&
      reply.download?.transfer !== undefined &&
      downloadDir !== undefined
    ) {
      const { transfer, ...download } = reply.download;
      reply.download = {
        ...download,
        path: await fetchDownload(connection, body.sessionId, transfer, downloadDir, download.path),
      };
    }
    if (body.type === "hand-off" && values.dir !== undefined && reply.handOff !== undefined) {
      // A model result's files (docs/design/model-tools.md#the-session-tool): fetched into the
      // folder the call named, whichever host the switchboard is on.
      await checkDownloadDir(values.dir);
      reply.handOff = await fetchHandOffInto(connection, body.sessionId, reply.handOff, values.dir);
    } else if (
      (target.bot.remote?.ssh !== undefined || target.bot.remote?.sandbox !== undefined) &&
      reply.handOff !== undefined
    ) {
      // The switchboard's copies are on another host: their contents come here, into the project's inbox.
      reply.handOff = await fetchHandOff(
        connection,
        body.sessionId,
        reply.handOff,
        path.join(sessionProject(), ".teleclaude", "inbox"),
      );
    }
    if (body.type === "attach" && reply.identity !== undefined) {
      const claimed = body.identity?.id;
      if (reply.identity.id !== claimed) {
        try {
          await writeIdentity(identityAt, {
            id: reply.identity.id,
            bot: target.bot.name,
            project: sessionProject(),
            name: reply.identity.name,
          });
        } catch (error) {
          // Attached all the same; the next attach gets a new identity.
          process.stderr.write(
            `could not store the session identity: ${(error as Error).message}\n`,
          );
        }
      }
    }
    if (body.type === "forget") {
      await deleteIdentity(identityAt);
    }
    if (body.type === "metrics" && values.format === "prometheus") {
      // For a human's quick look: the Prometheus text format, not a JSON line.
      process.stdout.write(renderPrometheus(reply.metrics ?? []));
      return 0;
    }
    print({
      ok: true,
      bot: target.bot.name,
      running: true,
      ...reply,
      ...(body.type === "commands" && { commands: Object.keys(body.commands) }),
      ...(body.type === "status" && configWarnings(target)),
      ...(reply.usage !== undefined && { usageText: formatUsage(reply.usage) }),
      ...(reply.imageUsage !== undefined && { usageText: formatImageUsage(reply.imageUsage) }),
      ...(reply.jobs !== undefined && { jobsText: formatJobsReport(reply.jobs) }),
      // The facts as text, for the plugin to show as they are (it formats nothing itself).
      ...(reply.sessions !== undefined && { sessions: withFactsText(reply.sessions) }),
      ...(reply.status !== undefined && { status: statusWithFactsText(reply.status) }),
      ...(reply.sessionFacts !== undefined && {
        sessionFacts: {
          ...reply.sessionFacts,
          lines: factLines(reply.sessionFacts.facts, Date.now()),
        },
      }),
    });
    // health exits 0 ok, 1 degraded, 2 down, for scripts.
    return reply.health === undefined ? 0 : healthExitCode(reply.health.status);
  } catch (error) {
    if (error instanceof SwitchboardError) {
      print({ ok: false, error: error.code, message: error.message });
      return 1;
    }
    throw error;
  } finally {
    connection.close();
  }
}

/**
 * A request for another user's switchboard, with files as contents: a download
 * asks for them (its folder is checked here), a send uploads its files first.
 * On the switchboard's own host (`sameHost`) a file others may read by its mode
 * bits goes as its path, which the switchboard opens itself; the rest is uploaded.
 */
async function asContents(
  connection: SwitchboardConnection,
  body: RequestBody,
  sameHost = false,
): Promise<RequestBody> {
  if (body.type === "download") {
    if (body.dir === undefined) {
      throw new Error("--dir is required: the directory to write the file to");
    }
    await checkDownloadDir(body.dir);
    const { dir: _dir, ...rest } = body;
    return { ...rest, contents: true };
  }
  if (
    (body.type === "send-media" || (body.type === "secretary" && body.action === "reply-media")) &&
    Array.isArray(body.files)
  ) {
    const files = [];
    for (const file of body.files) {
      if (file.path === undefined || (sameHost && (await othersMayRead(file.path)))) {
        files.push(file);
        continue;
      }
      const upload = await uploadFile(connection, body.sessionId, file.path);
      files.push({ upload, ...(file.kind !== undefined && { kind: file.kind }) });
    }
    return { ...body, files };
  }
  if (body.type === "apps" && body.action.kind === "publish" && "dir" in body.action && !sameHost) {
    // An app's folder goes as contents: the switchboard unpacks it into a folder of its own.
    const { dir, ...rest } = body.action;
    return {
      ...body,
      action: { ...rest, contents: await uploadAppFolder(connection, body.sessionId, dir) },
    };
  }
  if (body.type === "bot-profile" && body.photo?.path !== undefined) {
    const file = body.photo.path;
    if (sameHost && (await othersMayRead(file))) {
      return body;
    }
    return { ...body, photo: { upload: await uploadFile(connection, body.sessionId, file) } };
  }
  if (body.type === "session-send" && body.files !== undefined) {
    const files = [];
    for (const file of body.files) {
      if (!("path" in file) || (sameHost && (await othersMayRead(file.path)))) {
        files.push(file);
        continue;
      }
      files.push({ upload: await uploadFile(connection, body.sessionId, file.path) });
    }
    return { ...body, files };
  }
  return body;
}

/**
 * An extension tool's file inputs (its `files`, as the switchboard lists the tool) for another
 * user's switchboard: each path becomes `upload:<id>` once uploaded; on the switchboard's own
 * host a file others may read by its mode bits goes as its path.
 */
async function extensionFilesAsContents(
  connection: SwitchboardConnection,
  body: Extract<RequestBody, { type: "extension-call" }>,
  sameHost: boolean,
): Promise<RequestBody> {
  const input = body.input;
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    return body;
  }
  const listed = await connection.request({ type: "extensions", sessionId: body.sessionId });
  const fields = listed.extensions?.tools.find((tool) => tool.name === body.tool)?.files ?? [];
  if (fields.length === 0) {
    return body;
  }
  const record = { ...(input as Record<string, unknown>) };
  const send = async (value: unknown): Promise<unknown> => {
    if (typeof value !== "string" || (sameHost && (await othersMayRead(value)))) {
      return value;
    }
    return `upload:${await uploadFile(connection, body.sessionId, value)}`;
  };
  for (const field of fields) {
    const value = record[field];
    if (Array.isArray(value)) {
      const sent: unknown[] = [];
      for (const item of value) {
        sent.push(await send(item));
      }
      record[field] = sent;
    } else if (value !== undefined) {
      record[field] = await send(value);
    }
  }
  return { ...body, input: record };
}

/** The config's ignored unknown keys, for a status result (nothing when there are none). */
function configWarnings(target: { configWarnings: readonly string[] }): {
  configWarnings?: readonly string[];
} {
  return target.configWarnings.length === 0 ? {} : { configWarnings: target.configWarnings };
}

/**
 * ctl's spans (docs/observability.md#traces), while its bot writes traces: to
 * `ctl-<bot>.traces.jsonl`, which every run for the bot shares. None when the bot can't be told.
 */
async function ctlTracer(): Promise<Tracer> {
  let bot: BotConfig | undefined;
  try {
    const config = await loadClientConfig();
    bot = values.bot
      ? config.bots.get(values.bot)
      : resolveBot(config, { projectDir: values.project });
  } catch {
    // The run itself says what is wrong with the config.
    bot = undefined;
  }
  if (bot === undefined) {
    return new Tracer({ enabled: false });
  }
  return processTracer({
    telemetry: tracingSection([bot.telemetry]),
    file: (dir) => processTracesFilePath(dir, "ctl", bot.fileKey),
    service: "ctl",
    version: readBuild().version,
    attributes: { "teleclaude.bot": bot.fileKey },
    shared: true,
    warn: (line) => process.stderr.write(`teleclaude ctl: ${line}\n`),
  });
}

/**
 * A run in a `ctl <verb>` span, the child of the span it was started for (`TRACEPARENT`: the MCP
 * server's tool call), its requests to the switchboard and HTTP requests in client spans inside.
 */
async function tracedMain(): Promise<number> {
  const tracer = await ctlTracer();
  traceProcessRequests(() => tracer);
  const verb = commandWord(positionals[0]);
  return commandSpan(
    tracer,
    `ctl ${verb}`,
    {
      parent: traceContextFromEnv(process.env),
      attributes: { "teleclaude.command": verb, "teleclaude.session": values.session || undefined },
    },
    main,
  );
}

tracedMain().then(
  (code) => exitFlushed(code),
  (error: unknown) => {
    print({ ok: false, error: "failed", message: (error as Error).message });
    return exitFlushed(1);
  },
);
