/**
 * Busy folders across wrappers (docs/design/wrapper-extensions.md#busy-folders-across-wrappers):
 * each wrapper reports the folders its sessions run in, and the sidecar passes
 * on to every wrapper the folders of the others in its group, the wrappers of
 * the same OS user on the same host. The folders are labels: nothing here
 * reads what is in them, and none goes to another group.
 */
import type { BusyReport, OtherBusyFolder } from "../shared/spawn.js";

/** A wrapper's link, as the sharing sees it. */
export interface BusyLink {
  /** The link (its connection), as the caller names it. */
  link: string;
  /** Its proven OS user and host, as one key: links share only within one. */
  group: string;
  /** The latest report on this link, if any. */
  report?: BusyReport;
}

/**
 * What each link is told: the busy folders of the other wrapper processes in
 * its group (by `instance`, each one's latest report), never its own.
 */
export function othersBusy(links: readonly BusyLink[]): Map<string, OtherBusyFolder[]> {
  const latest = new Map<string, Map<string, BusyReport>>();
  for (const { group, report } of links) {
    if (report === undefined) {
      continue;
    }
    const reports = latest.get(group) ?? new Map<string, BusyReport>();
    latest.set(group, reports);
    const known = reports.get(report.instance);
    if (known === undefined || report.seq >= known.seq) {
      reports.set(report.instance, report);
    }
  }
  const told = new Map<string, OtherBusyFolder[]>();
  for (const { link, group, report } of links) {
    const folders: OtherBusyFolder[] = [];
    for (const [instance, other] of latest.get(group) ?? []) {
      if (instance === report?.instance) {
        continue;
      }
      for (const { name, folder } of other.folders) {
        folders.push({ name, folder, wrapper: other.wrapper });
      }
    }
    told.set(link, folders);
  }
  return told;
}
