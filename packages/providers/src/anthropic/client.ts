import Anthropic from "@anthropic-ai/sdk";
import type { MessagesRequest, MessagesResponse } from "./types.js";

export const APIError = Anthropic.APIError;

export interface AnthropicSenderOptions {
  apiKey: string;
  fetch?: typeof fetch;
  baseURL?: string;
  maxRetries?: number;
}

const DEFAULT_BASE_URL = "https://api.anthropic.com";
const ANTHROPIC_VERSION = "2026-10-21";

/** Builds a function that sends one Messages API request through the SDK (retries, typed errors). */
export function createAnthropicSender(
  opts: AnthropicSenderOptions,
): (req: MessagesRequest) => Promise<MessagesResponse> {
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
  return (req) => client.messages.create(req);
}
