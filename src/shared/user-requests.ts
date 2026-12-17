/**
 * Asking a person in a private chat to pick users from Telegram's user picker
 * (Bot API `KeyboardButtonRequestUsers`, answered with a `users_shared`
 * service message). Shared by the protocol, ctl and the switchboard.
 *
 * What comes back is what the person picked: Telegram's ids and, when asked,
 * names and usernames. It is data from that person, never proof of who
 * anyone is.
 */

/** Telegram's limit on how many users one button may ask for. */
export const MAX_USERS_QUANTITY = 10;
/** A message's text: Telegram's limit for one message (it is sent as one). */
export const MAX_USERS_REQUEST_TEXT = 4096;
/** A button's label; Telegram sets no limit of its own, so a generous one. */
export const MAX_USERS_BUTTON_TEXT = 64;

/** What a session asks for: the message, the button, and which users and details. */
export interface UsersRequestSpec {
  /** The message the button comes with. */
  text?: string;
  /** The button's label. */
  button?: string;
  /** How many users the person may pick (1-10, default 1). */
  quantity?: number;
  /** Only bots (true) or only people (false); either when absent. */
  bots?: boolean;
  /** Only Premium users (true) or only others (false); either when absent. */
  premium?: boolean;
  /** Ask for their first and last names (default true). */
  name?: boolean;
  /** Ask for their usernames (default true). */
  username?: boolean;
}

/** A user the person shared, as the switchboard passes it on. */
export interface SharedUserRef {
  id: number;
  firstName?: string;
  lastName?: string;
  username?: string;
}

/** A request's spec was not valid; the message says why. */
export class UsersRequestError extends Error {
  override name = "UsersRequestError";
}

const KEYS = new Set(["text", "button", "quantity", "bots", "premium", "name", "username"]);

function optionalText(record: Record<string, unknown>, key: string, max: number) {
  const value = record[key];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string" || value.trim() === "") {
    throw new UsersRequestError(`${key} must be a non-empty string`);
  }
  if (value.length > max) {
    throw new UsersRequestError(`${key} must be at most ${max} characters`);
  }
  return value;
}

function optionalFlag(record: Record<string, unknown>, key: string) {
  const value = record[key];
  if (value !== undefined && typeof value !== "boolean") {
    throw new UsersRequestError(`${key} must be true or false`);
  }
  return value;
}

/** Reads and checks a spec (from a request, or ctl's stdin). */
export function parseUsersRequestSpec(value: unknown): UsersRequestSpec {
  if (value === undefined) {
    return {};
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new UsersRequestError("the request must be an object");
  }
  const record = value as Record<string, unknown>;
  const unknown = Object.keys(record).filter((key) => !KEYS.has(key));
  if (unknown.length > 0) {
    throw new UsersRequestError(`unknown field ${unknown.join(", ")}`);
  }
  const text = optionalText(record, "text", MAX_USERS_REQUEST_TEXT);
  const button = optionalText(record, "button", MAX_USERS_BUTTON_TEXT);
  const quantity = record.quantity;
  if (
    quantity !== undefined &&
    (typeof quantity !== "number" ||
      !Number.isInteger(quantity) ||
      quantity < 1 ||
      quantity > MAX_USERS_QUANTITY)
  ) {
    throw new UsersRequestError(`quantity must be a whole number from 1 to ${MAX_USERS_QUANTITY}`);
  }
  const bots = optionalFlag(record, "bots");
  const premium = optionalFlag(record, "premium");
  const name = optionalFlag(record, "name");
  const username = optionalFlag(record, "username");
  return {
    ...(text !== undefined && { text }),
    ...(button !== undefined && { button }),
    ...(quantity !== undefined && { quantity }),
    ...(bots !== undefined && { bots }),
    ...(premium !== undefined && { premium }),
    ...(name !== undefined && { name }),
    ...(username !== undefined && { username }),
  };
}

/** A shared user's name and username as one line, for people and the session. */
export function describeSharedUser(user: SharedUserRef): string {
  const name = [user.firstName, user.lastName].filter(Boolean).join(" ");
  const handle = user.username === undefined ? "" : `@${user.username}, `;
  return name === "" ? `${handle}${user.id}` : `${name} (${handle}${user.id})`;
}
