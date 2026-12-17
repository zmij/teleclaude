/**
 * Routing by role (docs/design/roles.md, step 2): which of the sessions
 * holding a role a route's work goes to, by the role's dispatch. Pure: the
 * server gives the holders (attached, in attach order) and the role's state,
 * and keeps the state this returns.
 *
 * - `one-active`: one holder takes it all, and keeps it while it is attached
 *   and has usage headroom; else the owner's lead choice (`/role lead`); else
 *   the first holder that has headroom.
 * - `all`: every holder gets a copy.
 * - `first-available`: the first holder that has headroom.
 * - `round-robin`: the holders take turns (those with headroom).
 * - `pick`: the holder the role's chooser named (the server asks it first,
 *   see `chosen`), when it is still one with headroom; else as
 *   `first-available`.
 *
 * With no holder that has headroom, the first holder takes it anyway: a
 * holder that is out of usage limits still has the role.
 */

import type { RoleDispatch } from "../shared/roles.js";

/** An attached session holding the role. */
export interface RoleHolder<S> {
  /** Its harness session id. */
  id: string;
  /** Its identity, when the switchboard knows it (lead choices are by identity). */
  identity?: string;
  session: S;
  /** Whether it has usage headroom (not out of limits). */
  headroom: boolean;
}

/** What the server keeps per role between dispatches. */
export interface RoleState {
  /** `one-active`: the session id of the holder taking it now. */
  active?: string;
  /** `round-robin`: the session id of the holder that took the last one. */
  last?: string;
}

export interface RoleDispatchResult<S> {
  /** The holders it goes to (several for `all`); empty with no holder attached. */
  to: RoleHolder<S>[];
  state: RoleState;
}

/**
 * Picks the holders a role's work goes to. `lead`: the identity the owner
 * chose to lead it; `chosen`: the session id a `pick` role's chooser named.
 */
export function dispatchRole<S>(
  dispatch: RoleDispatch,
  holders: readonly RoleHolder<S>[],
  state: RoleState,
  lead?: string,
  chosen?: string,
): RoleDispatchResult<S> {
  if (holders.length === 0) {
    return { to: [], state: dispatch === "one-active" ? {} : state };
  }
  const ready = holders.filter((holder) => holder.headroom);
  const first = ready[0] ?? (holders[0] as RoleHolder<S>);
  switch (dispatch) {
    case "all":
      return { to: [...holders], state };
    case "one-active": {
      const current = ready.find((holder) => holder.id === state.active);
      const chosen =
        current ??
        (lead === undefined ? undefined : ready.find((holder) => holder.identity === lead)) ??
        first;
      return { to: [chosen], state: { active: chosen.id } };
    }
    case "round-robin": {
      const pool = ready.length > 0 ? ready : holders;
      const at = pool.findIndex((holder) => holder.id === state.last);
      const next = pool[(at + 1) % pool.length] as RoleHolder<S>;
      return { to: [next], state: { last: next.id } };
    }
    case "pick": {
      const named = chosen === undefined ? undefined : ready.find((h) => h.id === chosen);
      return { to: [named ?? first], state };
    }
    default:
      return { to: [first], state };
  }
}
