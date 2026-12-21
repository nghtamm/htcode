import type { ToolDefinition } from "@htcode/providers";

export interface ToolContext {
  cwd: string;
  /** Absolute (real) paths that read_file has read in this session. */
  readFiles: Set<string>;
  /** Aborts when the user interrupts the turn. A tool that can run long should stop on it. */
  signal?: AbortSignal;
}

export interface ToolOutcome {
  content: string;
  isError: boolean;
  /** True when the tool itself was cut short by the abort signal. */
  interrupted?: true;
}

export interface Tool {
  definition: ToolDefinition;
  /** True when the tool never changes state, so it may run concurrently with other read-only tools. */
  readOnly: boolean;
  execute(input: unknown, ctx: ToolContext): Promise<ToolOutcome>;
}

export function ok(content: string): ToolOutcome {
  return { content, isError: false };
}

export function fail(content: string): ToolOutcome {
  return { content, isError: true };
}

/** Returns the input as a plain object, or null when it is not one. */
export function asObject(input: unknown): Record<string, unknown> | null {
  return typeof input === "object" && input !== null && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : null;
}
