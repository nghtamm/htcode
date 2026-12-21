import type { ItemStatus, NotificationParams, ThreadItem } from "@htcode/protocol";
import type { AgentEvent } from "../agent/loop.js";

export type NotifyFn = <M extends keyof NotificationParams>(
  method: M,
  params: NotificationParams[M],
) => void;

type Message = Extract<ThreadItem, { type: "agent_message" }>;
type ToolCall = Extract<ThreadItem, { type: "tool_call" }>;

/**
 * Turns the loop's events of one turn into item notifications. Every item/started gets one
 * item/completed: normally from the event that ends it, otherwise from close().
 */
export function createTranslator(
  ids: { threadId: string; turnId: string },
  nextItemId: () => string,
  notify: NotifyFn,
): { onEvent(e: AgentEvent): void; close(status: "failed" | "interrupted"): void } {
  // Insertion order is opening order. A text block is keyed by its index (indexes restart with
  // every model request, and a block is completed before the next request); a tool by its id.
  const open = new Map<string, Message | ToolCall>();

  const started = (item: ThreadItem): void => notify("item/started", { ...ids, item });
  const completed = (item: ThreadItem): void => notify("item/completed", { ...ids, item });

  const openMessage = (key: string): Message => {
    const item: Message = {
      id: nextItemId(),
      type: "agent_message",
      text: "",
      status: "in_progress",
    };
    open.set(key, item);
    started({ ...item });
    return item;
  };

  const openTool = (id: string, tool: string, input: unknown): ToolCall => {
    const item: ToolCall = {
      id,
      type: "tool_call",
      tool,
      input,
      status: "in_progress",
      output: null,
    };
    open.set(`tool:${id}`, item);
    started({ ...item });
    return item;
  };

  return {
    onEvent(e) {
      switch (e.type) {
        case "text_delta": {
          const key = `text:${e.index}`;
          const item = (open.get(key) as Message | undefined) ?? openMessage(key);
          item.text += e.text;
          notify("item/delta", { ...ids, itemId: item.id, text: e.text });
          return;
        }
        case "assistant_text": {
          const key = `text:${e.index}`;
          let item = open.get(key) as Message | undefined;
          if (!item) {
            if (e.text === "") return;
            item = openMessage(key);
          }
          open.delete(key);
          completed({ ...item, text: e.text, status: "completed" });
          return;
        }
        case "tool_call":
          openTool(e.id, e.name, e.input);
          return;
        case "tool_result": {
          const key = `tool:${e.id}`;
          const item = (open.get(key) as ToolCall | undefined) ?? openTool(e.id, e.name, null);
          open.delete(key);
          completed({ ...item, status: e.status, output: e.content });
          return;
        }
        case "turn_usage":
          notify("usage/updated", {
            ...ids,
            request: e.turn,
            model: e.model,
            inputTokens: e.usage.input_tokens,
            outputTokens: e.usage.output_tokens,
            cacheReadTokens: e.usage.cache_read_input_tokens ?? 0,
            cacheWriteTokens: e.usage.cache_creation_input_tokens ?? 0,
            costUsd: e.costUsd,
            totalCostUsd: e.totalCostUsd,
            incomplete: e.incomplete,
          });
          return;
      }
    },

    close(status: Extract<ItemStatus, "failed" | "interrupted">) {
      const items = [...open.values()];
      open.clear();
      for (const item of items) completed({ ...item, status });
    },
  };
}
