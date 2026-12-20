import type { CapCall, CapVerdict } from "../extension-sdk/index.js";

/**
 * The cap hook (docs/design/model-tools.md#metering): before each model call, after the
 * permission check, the switchboard asks its cap checks with the capability, whom the call is
 * for, the caller and the request. Only the place: no check is designed or registered, so
 * nothing is limited. A future one may cap tokens or price from the metering's counts.
 */
export type CapCheck = (call: CapCall) => CapVerdict | Promise<CapVerdict>;

/** The first refusal among the checks, in order; allowed when none refuses (or there are none). */
export async function checkCaps(checks: readonly CapCheck[], call: CapCall): Promise<CapVerdict> {
  for (const check of checks) {
    const verdict = await check(call);
    if (!verdict.allowed) {
      return verdict;
    }
  }
  return { allowed: true };
}
