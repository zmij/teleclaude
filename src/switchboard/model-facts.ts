/**
 * The runners' model capabilities as the switchboard keeps them
 * (docs/design/model-tools.md#capabilities-as-facts). A capability is a fact of a harness and a
 * custody plan, and a plan is an OS user's (on a host: each has its own custodian): so a
 * capability one runner found can run on any linked runner of the same user that can run that
 * harness (owner's decision). Of the reports of one harness, plan and capability by the user's
 * runners, the newest is the fact. Pure.
 */
import type { ModelCapability, ModelFacts } from "../shared/model-calls.js";

/** One runner link's latest report. */
export interface LinkedFacts<L> {
  /** Whatever the caller sends a call on (a link of the runner's). */
  link: L;
  /** What `status` calls the runner: its session's name. */
  name: string;
  /** Whose: the OS user (and host) the link proved to be. */
  user: string;
  facts: ModelFacts;
  /** When it reported them (ms since epoch). */
  at: number;
}

/** A runner that can serve a capability now, by the facts. */
export interface Servable<L> {
  /** The runner's id in its facts: several links of one runner are one runner. */
  runner: string;
  name: string;
  user: string;
  link: L;
  capability: ModelCapability;
}

/**
 * Every capability each linked runner can serve, ready or not: its user's newest facts through the
 * harnesses it can run. A runner that reports through several links is listed once, with its
 * first link. Ordered by runner and plan, so picking from it in turn is stable.
 */
export function servable<L>(links: readonly LinkedFacts<L>[]): Servable<L>[] {
  const newest = new Map<string, { capability: ModelCapability; at: number }>();
  const runners = new Map<string, LinkedFacts<L>>();
  for (const linked of links) {
    if (!runners.has(linked.facts.runner)) {
      runners.set(linked.facts.runner, linked);
    }
    for (const capability of linked.facts.capabilities) {
      const key = factKey(linked.user, capability);
      const known = newest.get(key);
      if (known === undefined || linked.at > known.at) {
        newest.set(key, { capability, at: linked.at });
      }
    }
  }
  const out: Servable<L>[] = [];
  for (const [runner, linked] of runners) {
    for (const [key, { capability }] of newest) {
      if (
        key.startsWith(`${linked.user}\n`) &&
        linked.facts.harnesses.includes(capability.harness)
      ) {
        out.push({ runner, name: linked.name, user: linked.user, link: linked.link, capability });
      }
    }
  }
  return out.sort(
    (a, b) =>
      a.runner.localeCompare(b.runner) ||
      a.capability.plan.localeCompare(b.capability.plan) ||
      a.capability.harness.localeCompare(b.capability.harness) ||
      a.capability.capability.localeCompare(b.capability.capability),
  );
}

function factKey(user: string, capability: ModelCapability): string {
  return [user, capability.harness, capability.plan, capability.capability].join("\n");
}
