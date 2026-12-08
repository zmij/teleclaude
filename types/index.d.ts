// The plugin's $.state contract. Keep these types in step with
// hooks/attachments.ts, which reads and writes the value (a contract must be
// self-contained, so it cannot import them).

/** How a session delegated a bot's messages, as it asked for it. */
export interface PersistedDelegation {
  mode: "triage" | "agent" | "agent+triage";
  model?: string;
  instructions?: string;
  replaceInstructions?: boolean;
  escalation?: "message" | "tool";
}

export interface PersistedBot {
  delegation?: PersistedDelegation;
}

export interface PersistedAttachments {
  version: 1;
  bots: Record<string, PersistedBot>;
}

declare module "claude-code" {
  interface PluginState {
    teleclaude: {
      /** The bots this session is attached to, and their delegation; survives plugin reloads. */
      attachments: PersistedAttachments;
    };
  }
}
