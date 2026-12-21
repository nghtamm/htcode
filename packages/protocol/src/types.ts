export const PROTOCOL_VERSION = 1;

export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];
export type ApprovalPolicy = "ask" | "never"; // default "ask"
export type ItemStatus = "in_progress" | "completed" | "failed" | "declined" | "interrupted";

export type ThreadItem =
  | { id: string; type: "user_message"; text: string }
  | { id: string; type: "agent_message"; text: string; status: ItemStatus }
  | {
      id: string;
      type: "tool_call";
      tool: string;
      input: unknown;
      status: ItemStatus;
      output: string | null;
    };

export interface TurnResult {
  id: string;
  status: "completed" | "interrupted" | "failed";
  stopReason: "end_turn" | "max_requests" | "max_tokens" | "max_cost" | "refusal" | "other" | null; // null unless completed
  error: { kind: string; message: string } | null; // set when failed
}

export type Id = string | number;

export interface RpcError {
  code: number;
  message: string;
}

export const ERR_PARSE = -32700;
export const ERR_INVALID_REQUEST = -32600;
export const ERR_METHOD_NOT_FOUND = -32601;
export const ERR_INVALID_PARAMS = -32602;
export const ERR_REFUSED = -32000; // request refused in the current state
export const ERR_INTERNAL = -32603;

// client -> server requests: method -> params and result
export interface ThreadStartParams {
  cwd: string;
  model?: string;
  effort?: Effort;
  maxCostUsd?: number;
  maxRequestsPerTurn?: number;
  approvalPolicy?: ApprovalPolicy;
}

export interface ClientRequests {
  "thread/start": { params: ThreadStartParams; result: { threadId: string } };
  "turn/start": { params: { threadId: string; text: string }; result: { turnId: string } };
  "turn/interrupt": { params: { threadId: string }; result: Record<string, never> };
}

export type ClientMethod = keyof ClientRequests;

export type ClientRequest = {
  [M in ClientMethod]: { id: Id; method: M; params: ClientRequests[M]["params"] };
}[ClientMethod];

export interface ClientResponse {
  id: Id;
  result?: unknown;
  error?: RpcError;
}

export type ClientMessage = ClientRequest | ClientResponse;

// server -> client requests
export interface ApprovalRequestParams {
  threadId: string;
  turnId: string;
  itemId: string;
  tool: string;
  input: unknown;
}

export interface ApprovalResult {
  decision: "accept" | "decline"; // anything but "accept" is a decline
  reason?: string;
}

export interface ServerRequests {
  "item/requestApproval": { params: ApprovalRequestParams; result: ApprovalResult };
}

// server -> client notifications
export interface NotificationParams {
  "thread/started": { threadId: string; protocolVersion: number; model: string; cwd: string };
  "turn/started": { threadId: string; turnId: string };
  "item/started": { threadId: string; turnId: string; item: ThreadItem };
  "item/delta": { threadId: string; turnId: string; itemId: string; text: string };
  "item/completed": { threadId: string; turnId: string; item: ThreadItem };
  "usage/updated": {
    threadId: string;
    turnId: string;
    request: number;
    model: string;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    costUsd: number | null;
    totalCostUsd: number | null;
    incomplete: boolean;
  };
  "turn/completed": { threadId: string; turn: TurnResult };
}

export type NotificationMethod = keyof NotificationParams;
