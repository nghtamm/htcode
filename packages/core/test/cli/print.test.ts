import { describe, expect, it } from "vitest";
import { APIError } from "@htcode/providers";
import { formatError, formatEvent } from "../../src/cli/print.js";

describe("formatError", () => {
  it("formats API errors", () => {
    expect(formatError(APIError.generate(429, undefined, "slow down", new Headers()))).toBe(
      "API error 429: 429 slow down",
    );
  });

  it("formats other errors without a stack", () => {
    const out = formatError(new Error("boom"));
    expect(out).toBe("Error: boom");
    expect(out).not.toContain("    at ");
  });
});

describe("formatEvent", () => {
  it("truncates long tool input to 120 chars", () => {
    const line = formatEvent({
      type: "tool_call",
      id: "1",
      name: "read_file",
      input: { p: "a".repeat(500) },
    });
    expect(line).not.toContain("\n");
    expect(line.length).toBeLessThan(200);
  });
});
