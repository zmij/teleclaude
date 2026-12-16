// The plugin's $.state contract. Keep these types in step with
// hooks/attachments.ts, which reads and writes the value (a contract must be
// self-contained, so it cannot import them).

/** How a session delegated a bot's messages, as it asked for it. */
export interface PersistedDelegation {
  mode: "triage" | "delegate" | "delegate+triage";
  model?: string;
  instructions?: string;
  replaceInstructions?: boolean;
  escalation?: "message" | "tool";
}

/** Who answers one widget type's requests, as the session chose it. */
export interface PersistedWidgetHandler {
  route: "agent" | "triage" | "delegate";
  model?: string;
  instructions?: string;
}

/**
 * A session's change to one watched hashtag (tag_watch), as the switchboard takes
 * it: the watch in config form (`retention: "3d"`), or none to stop watching.
 */
export interface PersistedTagOverride {
  tag: string;
  watch?: {
    route?: "agent" | "delegate" | "triage";
    instructions?: string;
    model?: string;
    from?: "allowed" | "all";
    chats?: number[];
    retention?: string;
    priority?: number;
    /** The session its messages go to, by name. */
    session?: string;
    /** The role whose holders its messages go to (routing by role). */
    role?: string;
  };
}

/** A forum topic the session watches (topic_watch), as the switchboard takes it. */
export interface PersistedTopicWatch {
  chat: number;
  topic: number;
  route?: "agent" | "delegate" | "triage";
  instructions?: string;
  model?: string;
  from?: "allowed" | "all";
  events?: string[];
  /** The session its messages go to, by name. */
  session?: string;
  /** The role whose holders its messages go to (routing by role). */
  role?: string;
}

export interface PersistedBot {
  delegation?: PersistedDelegation;
  /** Widget handlers chosen in this session, by widget type ("*": the default). */
  widgetHandlers?: Record<string, PersistedWidgetHandler>;
  /** Changes to the bot's watched hashtags made in this session, in order. */
  tagOverrides?: PersistedTagOverride[];
  /** Forum topics this session watches, in order. */
  topicWatches?: PersistedTopicWatch[];
  /** This session's roles on the bot, as a person's command last set them (empty: cleared, the bot's default applies). */
  roles?: string[];
}

export interface PersistedAttachments {
  version: 1;
  bots: Record<string, PersistedBot>;
}

declare module "claude-code" {
  interface PluginState {
    teleclaude: {
      /** The bots this session is attached to, their delegation, widget handlers and tag changes; survives plugin reloads. */
      attachments: PersistedAttachments;
      /** What this session was last told about the front desk, per bot (true: it holds the role); survives plugin reloads. */
      "front-desk": Record<string, boolean>;
      /** The one-active roles this session was last told it leads, per bot; survives plugin reloads. */
      "role-leads": Record<string, string[]>;
    };
  }
}
