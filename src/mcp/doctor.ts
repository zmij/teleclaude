/**
 * `doctor`, moved over from the plugin's mod (docs/design/harness-adapters.md#the-mcp-server)
 * with its name, description, schema and output: teleclaude's setup checks (`ctl doctor`).
 */

import type { DoctorReport } from "../shared/doctor.js";
import type { SendContext } from "./send.js";
import type { McpTool } from "./server.js";

const DOCTOR_MARK = { pass: "✓", warn: "!", fail: "✗" } as const;

/** The verdict, then one line per check, with how to fix the ones that aren't fine. */
export function formatDoctor(report: Pick<DoctorReport, "status" | "checks">): string {
  const counts = { pass: 0, warn: 0, fail: 0 };
  for (const check of report.checks) {
    counts[check.status]++;
  }
  const verdict =
    report.status === "pass"
      ? "everything checks out"
      : `${counts.fail} failed, ${counts.warn} to look at`;
  const lines = [`teleclaude doctor: ${verdict} (${report.checks.length} checks)`];
  for (const check of report.checks) {
    const what = check.bot === undefined ? check.name : `${check.name} (${check.bot})`;
    lines.push(`${DOCTOR_MARK[check.status]} ${what}: ${check.detail}`);
    if (check.hint !== undefined && check.status !== "pass") {
      lines.push(`    → ${check.hint}`);
    }
  }
  return lines.join("\n");
}

export function doctorTool(context: SendContext): McpTool {
  return {
    name: "doctor",
    description:
      "Read-only: check teleclaude's setup (the same as /teleclaude doctor): the config file and " +
      "its permissions, Node, the build, folders, the plugin's last start, each bot's switchboard " +
      "(health, build, Telegram's getMe) and transcription, with a fix for each problem. " +
      "Starts no switchboard. Use it when something about the Telegram bot doesn't work.",
    inputSchema: {
      type: "object",
      properties: {
        bot: {
          type: "string",
          description: "Only this bot; default: every configured bot.",
        },
      },
    },
    async call(input) {
      const bot = typeof input.bot === "string" && input.bot !== "" ? input.bot : undefined;
      const result = await context.ctl(["doctor"], bot === undefined ? {} : { bot });
      const report = result.doctor as DoctorReport | undefined;
      if (!result.ok || report === undefined) {
        const message = result.message ?? result.error ?? "request failed";
        return { text: `teleclaude: ${message.replace(/^(teleclaude: )+/, "")}`, isError: true };
      }
      return { text: formatDoctor(report) };
    },
  };
}
