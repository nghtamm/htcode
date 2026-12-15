import { APIConnectionError } from "@htcode/providers";
import { describe, expect, it } from "vitest";
import { connectionErrorMessage } from "../../src/cli/errors.js";

describe("connectionErrorMessage", () => {
  it("appends the cause code when the message does not contain it", () => {
    const cause = Object.assign(new Error("read failed"), { code: "ECONNRESET" });
    const e = new APIConnectionError({ message: "Connection error.", cause });
    expect(connectionErrorMessage(e)).toBe("Connection error. (ECONNRESET)");
  });

  it("does not repeat a code that is already in the message", () => {
    const cause = Object.assign(new Error("x"), { code: "ENOTFOUND" });
    const e = new APIConnectionError({ message: "failed: ENOTFOUND", cause });
    expect(connectionErrorMessage(e)).toBe("failed: ENOTFOUND");
  });

  it("keeps the message when there is no cause code", () => {
    expect(connectionErrorMessage(new APIConnectionError({ message: "down" }))).toBe("down");
  });
});
