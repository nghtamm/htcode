import type { Usage } from "./types.js";

interface Rates {
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
}

interface ModelPrice extends Rates {
  /** Rates used when the prompt exceeds `longContextThreshold` tokens. */
  longContext?: Rates;
}

const LONG_CONTEXT_THRESHOLD = 100_000;

// USD per million tokens. Source: Claude API skill, cached 2026-11-03.
// Cache write is the 5-minute TTL rate. Only Haiku 5.5 has the over-100K tier.
const PRICES: Record<string, ModelPrice> = {
  "claude-haiku-5-5": {
    input: 0.1,
    output: 0.5,
    cacheWrite: 0.125,
    cacheRead: 0.01,
    longContext: { input: 0.5, output: 2.5, cacheWrite: 0.625, cacheRead: 0.05 },
  },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 },
  "claude-opus-5-5": { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
};

export function hasPricing(model: string): boolean {
  return Object.hasOwn(PRICES, model);
}

/** Ids of every model with a known price. */
export function pricedModels(): string[] {
  return Object.keys(PRICES);
}

/** Cost in USD of one response, or null when the model has no known price. */
export function costUsd(model: string, usage: Usage): number | null {
  if (!hasPricing(model)) return null;
  const price = PRICES[model]!;
  const cacheWrite = usage.cache_creation_input_tokens ?? 0;
  const cacheRead = usage.cache_read_input_tokens ?? 0;
  const prompt = usage.input_tokens + cacheRead + cacheWrite;
  const r = prompt > LONG_CONTEXT_THRESHOLD && price.longContext ? price.longContext : price;
  return (
    (usage.input_tokens * r.input +
      usage.output_tokens * r.output +
      cacheWrite * r.cacheWrite +
      cacheRead * r.cacheRead) /
    1_000_000
  );
}
