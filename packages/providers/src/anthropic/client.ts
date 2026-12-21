import Anthropic from "@anthropic-ai/sdk";
import type { ModelProvider, ModelStreamEvent } from "../provider.js";
import type { MessagesRequest } from "./types.js";

export interface AnthropicProviderOptions {
  apiKey: string;
  fetch?: typeof fetch;
  baseURL?: string;
  maxRetries?: number;
}

const DEFAULT_BASE_URL = "https://api.anthropic.com";
const ANTHROPIC_VERSION = "2026-10-21";

/** Builds a provider that streams one Messages API request through the SDK (typed errors). */
export function createAnthropicProvider(opts: AnthropicProviderOptions): ModelProvider {
  // Pin the destination and credential: the SDK would otherwise read ANTHROPIC_BASE_URL and
  // ANTHROPIC_AUTH_TOKEN from the environment and could send the key to another host.
  const client = new Anthropic({
    apiKey: opts.apiKey,
    authToken: null,
    fetch: opts.fetch,
    baseURL: opts.baseURL ?? DEFAULT_BASE_URL,
    maxRetries: opts.maxRetries,
    defaultHeaders: { "anthropic-version": ANTHROPIC_VERSION },
  });
  return {
    async *stream(
      req: MessagesRequest,
      o?: { signal?: AbortSignal },
    ): AsyncGenerator<ModelStreamEvent> {
      const stream = client.messages.stream(req, { signal: o?.signal });
      try {
        for await (const e of stream) {
          if (e.type === "message_start") {
            yield { type: "message_start", model: e.message.model, usage: e.message.usage };
          } else if (e.type === "content_block_delta" && e.delta.type === "text_delta") {
            yield { type: "text_delta", index: e.index, text: e.delta.text };
          }
        }
        yield { type: "message", message: await stream.finalMessage() };
      } finally {
        // Closes the HTTP request when the consumer stops early or the stream fails.
        stream.abort();
      }
    },
  };
}
