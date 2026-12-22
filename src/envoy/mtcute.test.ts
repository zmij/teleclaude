import { describe, expect, it } from "vitest";
import { errorCodeName, floodWaitSeconds, rpcText } from "./mtcute.js";

describe("mtcute's errors as the envoy reads them", () => {
  it("puts the number mtcute took out of a code back in, never leaving %d", () => {
    // mtcute's RpcError.fromTl: FLOOD_WAIT_28 becomes FLOOD_WAIT_%d with `seconds` 28.
    const flood = { code: 420, text: "FLOOD_WAIT_%d", seconds: 28 };
    expect(rpcText(flood)).toBe("FLOOD_WAIT_28");
    expect(floodWaitSeconds(rpcText(flood) ?? "")).toBe(28);
    expect(errorCodeName(rpcText(flood) ?? "")).toBe("FLOOD_WAIT");
    expect(rpcText({ code: 303, text: "USER_MIGRATE_%d", newDc: 4 })).toBe("USER_MIGRATE_4");
    expect(rpcText({ code: 400, text: "FILE_REFERENCE_%d_EXPIRED", duration: 3 })).toBe(
      "FILE_REFERENCE_3_EXPIRED",
    );
    expect(rpcText({ code: 420, text: "FLOOD_WAIT_%d" })).toBe("FLOOD_WAIT_X");
    expect(rpcText({ code: 400, text: "PEER_ID_INVALID" })).toBe("PEER_ID_INVALID");
    expect(rpcText(new Error("boom"))).toBeUndefined();
  });
});
