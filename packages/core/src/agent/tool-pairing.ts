import type { MessageParam } from "@htcode/providers";

type Block = { type: string; [k: string]: unknown };

function blocksOf(m: MessageParam): Block[] {
  return Array.isArray(m.content) ? (m.content as unknown as Block[]) : [];
}

/** Ids of `tool_use` blocks that have no `tool_result` anywhere after them. */
export function findUnpairedToolUses(messages: MessageParam[]): string[] {
  const unpaired: string[] = [];
  messages.forEach((m, i) => {
    if (m.role !== "assistant") return;
    for (const b of blocksOf(m)) {
      if (b.type !== "tool_use") continue;
      const answered = messages
        .slice(i + 1)
        .some((n) => blocksOf(n).some((r) => r.type === "tool_result" && r.tool_use_id === b.id));
      if (!answered) unpaired.push(b.id as string);
    }
  });
  return unpaired;
}

/**
 * If the last message is an assistant message with `tool_use` blocks, appends ONE user
 * message answering each with an `is_error` result. Never edits earlier messages.
 */
export function closeDanglingToolUses(messages: MessageParam[], reason: string): void {
  const last = messages[messages.length - 1];
  if (!last || last.role !== "assistant") return;
  const ids = blocksOf(last)
    .filter((b) => b.type === "tool_use")
    .map((b) => b.id as string);
  if (ids.length === 0) return;
  messages.push({
    role: "user",
    content: ids.map((id) => ({
      type: "tool_result" as const,
      tool_use_id: id,
      is_error: true,
      content: `Not executed: ${reason}`,
    })),
  });
}
