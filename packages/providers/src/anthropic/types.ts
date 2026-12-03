export interface TextBlock {
  type: "text";
  text: string;
}

export interface ThinkingBlock {
  type: "thinking";
  thinking: string;
  signature?: string;
  [k: string]: unknown;
}

export interface ToolUseBlock {
  type: "tool_use";
  id: string;
  name: string;
  input: unknown;
}

export interface ToolResultBlock {
  type: "tool_result";
  tool_use_id: string;
  content: string;
  is_error?: boolean;
}

export type AssistantBlock =
  | TextBlock
  | ThinkingBlock
  | ToolUseBlock
  | { type: string; [k: string]: unknown };

export interface MessageParam {
  role: "user" | "assistant";
  content: string | Array<TextBlock | ToolResultBlock | AssistantBlock>;
}

export interface ToolDefinition {
  name: string;
  description: string;
  input_schema: object;
}

export interface MessagesRequest {
  model: string;
  max_tokens: number;
  system?: string;
  messages: MessageParam[];
  tools?: ToolDefinition[];
  output_config?: { effort?: "low" | "medium" | "high" | "xhigh" | "max" };
}

export interface Usage {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
}

export interface MessagesResponse {
  id: string;
  model: string;
  content: AssistantBlock[];
  stop_reason: string;
  usage: Usage;
}
