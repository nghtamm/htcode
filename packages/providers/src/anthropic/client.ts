import Anthropic from "@anthropic-ai/sdk";
import type { MessagesRequest, MessagesResponse } from "./types.js";

export const APIError = Anthropic.APIError;

export interface AnthropicSenderOptions {
  apiKey: string;
  fetch?: typeof fetch;
  baseURL?: string;
  maxRetries?: number;
}

const ANTHROPIC_VERSION = "2026-10-21";

/** Builds a function that sends one Messages API request through the SDK (retries, typed errors). */
export function createAnthropicSender(
  opts: AnthropicSenderOptions,
): (req: MessagesRequest) => Promise<MessagesResponse> {
  const client = new Anthropic({
    apiKey: opts.apiKey,
    fetch: opts.fetch,
    baseURL: opts.baseURL,
    maxRetries: opts.maxRetries,
    defaultHeaders: { "anthropic-version": ANTHROPIC_VERSION },
  });
  return (req) => client.messages.create(req);
}
