import { describe, expect, it } from "vitest";
import { costUsd, hasPricing, type Usage } from "../src/index.js";

function u(p: Partial<Usage> = {}): Usage {
  return {
    input_tokens: 0,
    output_tokens: 0,
    cache_creation: null,
    cache_creation_input_tokens: null,
    cache_read_input_tokens: null,
    inference_geo: null,
    output_tokens_details: null,
    server_tool_use: null,
    service_tier: null,
    speed: null,
    ...p,
  };
}

describe("costUsd", () => {
  it("prices haiku 5.5 under 100K prompt tokens", () => {
    expect(
      costUsd("claude-haiku-5-5", u({ input_tokens: 50_000, output_tokens: 1_000_000 })),
    ).toBeCloseTo(0.505);
    expect(costUsd("claude-haiku-5-5", u({ cache_read_input_tokens: 50_000 }))).toBeCloseTo(0.0005);
    expect(costUsd("claude-haiku-5-5", u({ cache_creation_input_tokens: 50_000 }))).toBeCloseTo(
      0.00625,
    );
  });
  it("keeps the base haiku rate at exactly 100K prompt tokens", () => {
    // long-context would give 0.05 and 0.025 + 0.0025
    expect(costUsd("claude-haiku-5-5", u({ input_tokens: 100_000 }))).toBeCloseTo(0.01);
    expect(
      costUsd("claude-haiku-5-5", u({ input_tokens: 50_000, cache_read_input_tokens: 50_000 })),
    ).toBeCloseTo(0.0055);
  });
  it("uses the long-context haiku rate when the prompt exceeds 100K tokens", () => {
    // input 60_000 + cache_read 50_000 => prompt 110_000 > 100_000:
    expect(
      costUsd("claude-haiku-5-5", u({ input_tokens: 60_000, cache_read_input_tokens: 50_000 })),
    ).toBeCloseTo(0.0325);
  });
  it("prices sonnet 5.5 and opus 5.5", () => {
    expect(costUsd("claude-sonnet-5-5", u({ input_tokens: 1_000_000 }))).toBeCloseTo(2);
    expect(costUsd("claude-opus-5-5", u({ output_tokens: 1_000_000 }))).toBeCloseTo(20);
  });
  it("returns null for an unknown model", () => {
    expect(costUsd("test-model", u({ input_tokens: 1 }))).toBeNull();
  });
  it("hasPricing reflects the price table", () => {
    expect(hasPricing("claude-opus-5-5")).toBe(true);
    expect(hasPricing("test-model")).toBe(false);
  });
});
