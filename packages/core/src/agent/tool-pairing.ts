import type { MessageParam } from "@htcode/providers";

type Block = { type: string; [k: string]: unknown };

function blocksOf(m: MessageParam): Block[] {
  return Array.isArray(m.content) ? (m.content as unknown as Block[]) : [];
}

/** Ids of `tool_use` blocks that have no `tool_result` anywhere after them. */
export function findUnpairedToolUses(messages: MessageParam[]): string[] {
  // One backward pass: `answered` holds the ids of results seen in later messages.
  const answered = new Set<unknown>();
  const perMessage: string[][] = [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    const blocks = blocksOf(m);
    if (m.role === "assistant") {
      perMessage.push(
        blocks
          .filter((b) => b.type === "tool_use" && !answered.has(b.id))
          .map((b) => b.id as string),
      );
    }
    for (const b of blocks) if (b.type === "tool_result") answered.add(b.tool_use_id);
  }
  return perMessage.reverse().flat();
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
