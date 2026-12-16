/**
 * Telegram's chat actions (Bot API sendChatAction): the status under a chat's
 * name, such as "typing…" or "sending a photo…". The switchboard shows "typing…"
 * itself while the session works on a message, and "recording a voice/video
 * message" while transcribing; a session may show any of them (the
 * chat_action tool).
 */
export const CHAT_ACTIONS = [
  "typing",
  "upload_photo",
  "record_video",
  "upload_video",
  "record_voice",
  "upload_voice",
  "upload_document",
  "choose_sticker",
  "find_location",
  "record_video_note",
  "upload_video_note",
] as const;

export type ChatAction = (typeof CHAT_ACTIONS)[number];

export function isChatAction(value: unknown): value is ChatAction {
  return typeof value === "string" && (CHAT_ACTIONS as readonly string[]).includes(value);
}

/** How long a session's chat action is shown when it names no duration. */
export const CHAT_ACTION_DEFAULT_MS = 60 * 1000;
/** The longest a session may ask for: the same as the automatic "typing…" limit. */
export const CHAT_ACTION_MAX_MS = 5 * 60 * 1000;
