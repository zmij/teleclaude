import { describe, expect, it } from "vitest";
import { noAnswer, serverReplyOf } from "../hooks/server-call.js";

describe("the plugin's calls of the server's tools", () => {
  it("reads the reply on the last line of the output", () => {
    expect(serverReplyOf('progress\n{"ok":true,"text":"Sent"}\n')).toEqual({
      ok: true,
      text: "Sent",
    });
    expect(serverReplyOf("")).toBeUndefined();
    expect(serverReplyOf("not json")).toBeUndefined();
    expect(serverReplyOf("[1]")).toBeUndefined();
    expect(serverReplyOf("null")).toBeUndefined();
  });

  it("never calls a send cut off by the clock a failure, and says how to check", () => {
    const text = noAnswer(
      "send_media",
      "$.process.run(node) aborted: still running after 30000ms",
      true,
    );
    expect(text).toMatch(/^teleclaude: send_media gave no answer/);
    expect(text).toMatch(/not known whether it went out/);
    expect(text).toMatch(/may still be sending/);
    expect(text).toMatch(/history/);
    expect(text).toMatch(/Do not send it again before checking/);
    expect(text).not.toMatch(/failed/);
  });

  it("says the same of a send that ended without a reply", () => {
    expect(noAnswer("send", "it ended without one", true)).toMatch(
      /send gave no answer \(it ended without one\), so it is not known whether it went out/,
    );
  });

  it("says another tool cut off by the clock may still finish", () => {
    expect(noAnswer("history", "aborted: still running after 30000ms", false)).toBe(
      "teleclaude: history gave no answer in time (aborted: still running after 30000ms); what it does may still finish.",
    );
    expect(noAnswer("history", "spawn node ENOENT", false)).toBe("teleclaude: spawn node ENOENT");
  });
});
