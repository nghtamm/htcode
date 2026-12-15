import type Anthropic from "@anthropic-ai/sdk";

export type MessagesRequest = Anthropic.MessageCreateParamsNonStreaming;
export type MessagesResponse = Anthropic.Message;
export type MessageParam = Anthropic.MessageParam;
export type ToolUseBlock = Anthropic.ToolUseBlock;
export type ToolResultBlock = Anthropic.ToolResultBlockParam;
export type ToolDefinition = Anthropic.Tool;
export type Usage = Anthropic.Usage;
