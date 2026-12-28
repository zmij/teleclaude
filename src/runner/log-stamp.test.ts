import { describe, expect, it } from "vitest";
import { LineStamper, stderrNeedsStamps } from "./log-stamp.js";

const at = () => new Date("2026-12-28T10:11:12.345Z");

describe("stderrNeedsStamps", () => {
  const stat = () => ({ dev: 25, ino: 1234 });

  it("leaves a terminal alone", () => {
    expect(stderrNeedsStamps({ isTTY: true, journalStream: undefined, stat })).toBe(false);
  });

  it("stamps a file or a pipe (launchd's log, a redirect)", () => {
    expect(stderrNeedsStamps({ isTTY: false, journalStream: undefined, stat })).toBe(true);
  });

  it("leaves the journal alone, which stamps its lines itself", () => {
    expect(stderrNeedsStamps({ isTTY: false, journalStream: "25:1234", stat })).toBe(false);
  });

  it("stamps when JOURNAL_STREAM was inherited but stderr is another stream", () => {
    expect(stderrNeedsStamps({ isTTY: false, journalStream: "25:999", stat })).toBe(true);
    expect(
      stderrNeedsStamps({ isTTY: false, journalStream: "25:1234", stat: () => undefined }),
    ).toBe(true);
  });
});

describe("LineStamper", () => {
  it("stamps each complete line with an ISO time in UTC, milliseconds included", () => {
    const out: string[] = [];
    const stamper = new LineStamper((text) => out.push(text), at);
    stamper.push("teleclaude: one\nteleclaude: two\n");
    expect(out.join("")).toBe(
      "2026-12-28T10:11:12.345Z teleclaude: one\n2026-12-28T10:11:12.345Z teleclaude: two\n",
    );
  });

  it("keeps an unfinished line until the rest comes, and flushes it at the end", () => {
    const out: string[] = [];
    const stamper = new LineStamper((text) => out.push(text), at);
    stamper.push("part");
    expect(out).toEqual([]);
    stamper.push(" of a line\nnext");
    expect(out.join("")).toBe("2026-12-28T10:11:12.345Z part of a line\n");
    stamper.flush();
    expect(out.join("")).toBe(
      "2026-12-28T10:11:12.345Z part of a line\n2026-12-28T10:11:12.345Z next\n",
    );
    stamper.flush();
    expect(out).toHaveLength(2);
  });

  it("stamps empty lines too", () => {
    const out: string[] = [];
    const stamper = new LineStamper((text) => out.push(text), at);
    stamper.push("a\n\nb\n");
    expect(out.join("")).toBe(
      "2026-12-28T10:11:12.345Z a\n2026-12-28T10:11:12.345Z \n2026-12-28T10:11:12.345Z b\n",
    );
  });
});
