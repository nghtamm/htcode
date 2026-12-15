import { describe, expect, it } from "vitest";
import { APIError, createAnthropicSender } from "@htcode/providers";
import { formatError, formatEvent } from "../../src/cli/print.js";

describe("formatError", () => {
  it("formats API errors", () => {
    expect(formatError(APIError.generate(429, undefined, "slow down", new Headers()))).toBe(
      "API error 429: 429 slow down",
    );
  });

  it("formats connection errors without an http status and keeps the cause code", async () => {
    const send = createAnthropicSender({
      apiKey: "k",
      maxRetries: 0,
      fetch: (async () => {
        throw Object.assign(new Error("getaddrinfo failed"), { code: "ENOTFOUND" });
      }) as unknown as typeof fetch,
    });
    const err = await send({ model: "m", max_tokens: 1, messages: [] }).catch((e) => e);
    expect(err).toBeInstanceOf(APIError);
    expect(formatError(err)).toBe(
      "Connection error: Connection to api.anthropic.com failed: ENOTFOUND",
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
