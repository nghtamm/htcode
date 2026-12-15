import type { MessagesResponse, Usage } from "@htcode/providers";

type Content = Array<{ type: string; [k: string]: unknown }>;

/** Builds a complete SDK Message; `content` is kept exactly as given. */
export function fakeMessage(
  content: Content,
  stop_reason: string | null,
  usage: Partial<Usage> = {},
): MessagesResponse {
  return {
    id: "msg",
    type: "message",
    role: "assistant",
    model: "m",
    content,
    stop_reason,
    stop_sequence: null,
    stop_details: null,
    container: null,
    diagnostics: null,
    usage: {
      input_tokens: 10,
      output_tokens: 5,
      cache_creation: null,
      cache_creation_input_tokens: null,
      cache_read_input_tokens: null,
      inference_geo: null,
      output_tokens_details: null,
      server_tool_use: null,
      service_tier: null,
      speed: null,
      ...usage,
    },
  } as unknown as MessagesResponse;
}
