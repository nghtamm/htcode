import { describe, expect, it } from "vitest";
import { AnthropicHttpError } from "@htcode/providers";
import { formatError, formatEvent } from "../../src/cli/print.js";

describe("formatError", () => {
  it("formats API errors", () => {
    expect(formatError(new AnthropicHttpError(429, "rate_limit_error", "slow down"))).toBe(
      "API error 429 (rate_limit_error): slow down",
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
