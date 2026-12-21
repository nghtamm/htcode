import type { MessagesRequest, MessagesResponse, Usage } from "./anthropic/types.js";

export type ModelStreamEvent =
  | { type: "message_start"; model: string; usage: Usage }
  | { type: "text_delta"; index: number; text: string } // index = content block index
  | { type: "message"; message: MessagesResponse }; // last event, exactly once

/** A model backend: streams one response as events, ending with the complete message. */
export interface ModelProvider {
  stream(req: MessagesRequest, opts?: { signal?: AbortSignal }): AsyncIterable<ModelStreamEvent>;
}
