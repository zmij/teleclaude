/**
 * `/grants`, the owner's, in their private chat (docs/design/model-tools.md#grants):
 * the per-user grants and denials the owner gave from prompts, per
 * capability, each with a Revoke button, paged when long; and apart, without
 * buttons, the grants the config gives in advance (they change in the
 * config). A revoked grant or denial is gone at once: that person's next
 * call asks the owner again. On the switchboard's form engine (`form-engine.ts`),
 * as `/sessions` is. Names people chose are escaped when shown.
 */
import { type GrantSubject, type GrantsConfig, grantEntryText } from "../shared/grants.js";
import {
  escapeHtml as esc,
  FORM_PAGE,
  type FormContext,
  type FormDefinition,
  type FormField,
  pageOf,
  pager,
  type ViewRef,
} from "./form-engine.js";
import type { GrantStore, StoredGrant } from "./grant-store.js";

/** What the dialogue needs from the switchboard. */
export interface GrantsFormDeps {
  store: Pick<GrantStore, "list" | "revoke">;
  /** The config's grants as the switchboard runs them now. */
  config: () => GrantsConfig | undefined;
  /** Whom a grant is for, in words (a person's name, a timer, a watch). */
  subjectText: (subject: GrantSubject) => string;
}

export interface GrantsState {
  grants: StoredGrant[];
  page: number;
  /** What the last revoke did, shown in the title until the next press. */
  done?: string;
}

/** `/grants` takes nothing more. */
export type GrantsInput = Record<string, never>;

const head = (title: string): string => `🔑 <b>${title}</b>`;

/** A day as the owner reads it in a list (UTC). */
function day(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** The short name of a grant's subject, for its button. */
function buttonName(text: string): string {
  return text.length <= 28 ? text : `${text.slice(0, 27)}…`;
}

export function grantsForm(deps: GrantsFormDeps): FormDefinition<GrantsState, GrantsInput> {
  const load = (): StoredGrant[] => deps.store.list();

  const revoke = (ctx: FormContext<GrantsState>, grant: StoredGrant): void => {
    const gone = deps.store.revoke(grant.subject, grant.capability);
    const who = esc(deps.subjectText(grant.subject));
    ctx.state.grants = load();
    ctx.state.page = Math.min(
      ctx.state.page,
      Math.max(0, Math.ceil(ctx.state.grants.length / FORM_PAGE) - 1),
    );
    ctx.state.done = gone
      ? `🗑 Revoked: ${grant.verdict === "allow" ? "the grant" : "the denial"} of ${esc(grant.capability)} for ${who}. Their next call asks you again.`
      : `Already gone: ${esc(grant.capability)} for ${who}.`;
  };

  const fields = (state: GrantsState): FormField<GrantsState>[] => {
    const fields: FormField<GrantsState>[] = [];
    const { items, page, pages } = pageOf(state.grants, state.page);
    fields.push({
      button: "",
      line:
        state.grants.length === 0
          ? "<i>No grants or denials given from prompts.</i>"
          : `<b>Given from prompts</b>${pages > 1 ? ` (page ${page + 1} of ${pages})` : ""}:`,
      noButton: true,
    });
    let capability: string | undefined;
    for (const grant of items) {
      if (grant.capability !== capability) {
        capability = grant.capability;
        fields.push({ button: "", line: `\n<code>${esc(capability)}</code>`, noButton: true });
      }
      const who = deps.subjectText(grant.subject);
      const mark = grant.verdict === "allow" ? "♾ allow" : "⛔ deny";
      const where = `${grant.source.kind} ${esc(grant.source.name)}`;
      fields.push({
        button: `🗑 ${buttonName(who)}`,
        line: `${mark} · ${esc(who)} · ${day(grant.givenAt)}, from ${where}`,
        open: (ctx) => {
          delete ctx.state.done;
          revoke(ctx, grant);
          ctx.home();
        },
      });
    }
    const config = deps.config();
    fields.push({
      button: "",
      line: `\n<b>From the config</b> (<code>grants:</code>; they change there):${
        config === undefined || config.size === 0 ? "\n<i>None.</i>" : ""
      }`,
      noButton: true,
    });
    for (const [name, entries] of config ?? []) {
      fields.push({
        button: "",
        line: `<code>${esc(name)}</code>: ${entries.map((entry) => esc(grantEntryText(entry))).join("; ")}`,
        noButton: true,
      });
    }
    return fields;
  };

  return {
    name: "grants",
    cancelled: "🔑 Grants closed: they stay as they are.",
    dismiss: "✖️ Close",
    title: (state) =>
      `${head("Grants")}\nWho may use model tools without a prompt, and who is denied without one. 🗑 revokes one at once.${
        state.done === undefined ? "" : `\n\n${state.done}`
      }`,
    fields,
    extraRows: (state) => {
      const { page, pages } = pageOf(state.grants, state.page);
      const row = pager<GrantsState>(page, pages, page < pages - 1, (to, ctx) => {
        delete ctx.state.done;
        ctx.state.page = to;
        ctx.home();
      });
      return row.length === 0 ? [] : [row];
    },
    view: (_ref: ViewRef) => ({ html: "?", rows: [] }),
    action: {
      button: "↻ Refresh",
      run: async (state) => {
        delete state.done;
        state.grants = load();
        state.page = Math.min(
          state.page,
          Math.max(0, Math.ceil(state.grants.length / FORM_PAGE) - 1),
        );
        return { view: { id: "form" } };
      },
    },
    init: async () => ({ state: { grants: load(), page: 0 } }),
  };
}
