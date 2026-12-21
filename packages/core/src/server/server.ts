import { statSync } from "node:fs";
import { resolve } from "node:path";
import {
  encodeMessage,
  ERR_INVALID_PARAMS,
  ERR_REFUSED,
  PROTOCOL_VERSION,
  parseClientMessage,
  type ApprovalPolicy,
  type ClientRequest,
  type Effort,
  type Id,
  type NotificationParams,
  type RpcError,
  type ServerRequests,
  type TurnResult,
} from "@htcode/protocol";
import { hasPricing, pricedModels, type ModelProvider } from "@htcode/providers";
import {
  DEFAULT_EFFORT,
  DEFAULT_MAX_COST_USD,
  DEFAULT_MAX_TURNS,
  DEFAULT_MODEL,
  MAX_TOKENS,
} from "../agent/defaults.js";
import {
  runAgent,
  type ApprovalDecision,
  type RequestApprovalFn,
  type StopReason,
} from "../agent/loop.js";
import { createThreadState, type ThreadState } from "../agent/thread-state.js";
import { describeError } from "../errors.js";
import { killAllBashGroups } from "../tools/bash.js";
import { defaultTools } from "../tools/registry.js";
import { asObject, type Tool } from "../tools/types.js";
import { createTranslator, type NotifyFn } from "./translate.js";

const ERR_INTERNAL = -32603;
const SHUTDOWN_WAIT_MS = 2000;

interface Thread {
  id: string;
  state: ThreadState;
  model: string;
  effort: Effort;
  maxCostUsd: number;
  maxTurns: number;
  approvalPolicy: ApprovalPolicy;
  itemCount: number;
  running?: { turnId: string; controller: AbortController; done: Promise<void> };
}

interface PendingApproval {
  resolve(decision: ApprovalDecision): void;
  /** Drops the abort listener. */
  cleanup(): void;
}

// The loop's stop reasons as the protocol names them.
const STOP_REASONS: Record<
  Exclude<StopReason, "interrupted">,
  NonNullable<TurnResult["stopReason"]>
> = {
  end_turn: "end_turn",
  max_turns: "max_requests",
  max_tokens: "max_tokens",
  max_cost: "max_cost",
  refusal: "refusal",
  other: "other",
};

/** statSync can throw (NUL byte, EACCES, ENAMETOOLONG): all of those mean "not usable". */
function isDirectory(path: string): boolean {
  try {
    return statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
  } catch {
    return false;
  }
}

function report(what: string, e: unknown): void {
  console.error(`${what}: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
}

export function createServer(opts: {
  provider: ModelProvider;
  write: (line: string) => void;
  tools?: Tool[];
}): { handleLine(line: string): void; shutdown(): Promise<void> } {
  const tools = opts.tools ?? defaultTools();
  const threads = new Map<string, Thread>();
  // Server-request ids live in their own namespace, apart from the client's ids.
  const pending = new Map<string, PendingApproval>();
  let threadCount = 0;
  let turnCount = 0;
  let approvalCount = 0;
  let closing = false;
  let closed = false;
  let shutdownDone: Promise<void> | undefined;

  // ponytail: stdout backpressure is ignored (the write() result is unused), so a client that
  // stops reading makes the process buffer its output in memory.
  const send = (msg: object): boolean => {
    if (closed) return false;
    try {
      opts.write(encodeMessage(msg));
      return true;
    } catch (e) {
      report("write failed", e);
      return false;
    }
  };
  const respond = (id: Id, result: unknown): void => void send({ id, result });
  const reject = (id: Id | null, code: number, message: string): void =>
    void send({ id, error: { code, message } satisfies RpcError });
  const notify: NotifyFn = (method, params) => void send({ method, params });

  function startThread(
    id: Id,
    p: Extract<ClientRequest, { method: "thread/start" }>["params"],
  ): void {
    const cwd = resolve(p.cwd);
    if (!isDirectory(cwd)) {
      return reject(id, ERR_INVALID_PARAMS, `cwd is not a directory: ${p.cwd}`);
    }
    const model = p.model ?? DEFAULT_MODEL;
    if (!hasPricing(model)) {
      return reject(
        id,
        ERR_INVALID_PARAMS,
        `model has no price: "${model}". Priced models: ${pricedModels().join(", ")}`,
      );
    }
    const threadId = `thread_${++threadCount}`;
    threads.set(threadId, {
      id: threadId,
      state: createThreadState(cwd),
      model,
      effort: p.effort ?? DEFAULT_EFFORT,
      maxCostUsd: p.maxCostUsd ?? DEFAULT_MAX_COST_USD,
      maxTurns: p.maxRequestsPerTurn ?? DEFAULT_MAX_TURNS,
      approvalPolicy: p.approvalPolicy ?? "ask",
      itemCount: 0,
    });
    respond(id, { threadId });
    notify("thread/started", { threadId, protocolVersion: PROTOCOL_VERSION, model, cwd });
  }

  function startTurn(id: Id, p: { threadId: string; text: string }): void {
    const thread = threads.get(p.threadId);
    if (!thread) return reject(id, ERR_INVALID_PARAMS, `unknown threadId: ${p.threadId}`);
    if (thread.running) return reject(id, ERR_REFUSED, "a turn is already running on this thread");
    const turnId = `turn_${++turnCount}`;
    const controller = new AbortController();
    respond(id, { turnId });
    const done = runTurn(thread, turnId, p.text, controller.signal).catch((e: unknown) =>
      report("turn failed", e),
    );
    thread.running = { turnId, controller, done };
  }

  async function runTurn(
    thread: Thread,
    turnId: string,
    prompt: string,
    signal: AbortSignal,
  ): Promise<void> {
    const ids = { threadId: thread.id, turnId };
    const nextItemId = (): string => `item_${++thread.itemCount}`;
    notify("turn/started", ids);
    const user = { id: nextItemId(), type: "user_message" as const, text: prompt };
    notify("item/started", { ...ids, item: user });
    notify("item/completed", { ...ids, item: user });

    const translator = createTranslator(ids, nextItemId, notify);
    let turn: TurnResult;
    try {
      const result = await runAgent({
        provider: opts.provider,
        tools,
        cwd: thread.state.cwd,
        thread: thread.state,
        prompt,
        model: thread.model,
        maxTokens: MAX_TOKENS,
        effort: thread.effort,
        maxTurns: thread.maxTurns,
        maxCostUsd: thread.maxCostUsd,
        signal,
        requestApproval: thread.approvalPolicy === "ask" ? approvalFor(thread, turnId) : undefined,
        onEvent: (e) => {
          // runAgent ignores listener errors, so report them here.
          try {
            translator.onEvent(e);
          } catch (err) {
            report("event handling failed", err);
          }
        },
      });
      if (result.stopReason === "interrupted") {
        translator.close("interrupted");
        turn = { id: turnId, status: "interrupted", stopReason: null, error: null };
      } else {
        translator.close("failed"); // nothing is left open here; this is the safety net
        turn = {
          id: turnId,
          status: "completed",
          stopReason: STOP_REASONS[result.stopReason],
          error: null,
        };
      }
    } catch (e) {
      translator.close("failed");
      const { kind, message } = describeError(e);
      turn = { id: turnId, status: "failed", stopReason: null, error: { kind, message } };
    }
    thread.running = undefined;
    notify("turn/completed", { threadId: thread.id, turn });
  }

  /** Asks the client over the wire. The wait ends with the turn: an abort removes the entry. */
  function approvalFor(thread: Thread, turnId: string): RequestApprovalFn {
    return (call, signal) =>
      new Promise<ApprovalDecision>((resolveDecision) => {
        const id = `approval_${++approvalCount}`;
        const onAbort = (): void => {
          pending.delete(id);
          resolveDecision({ decision: "decline" });
        };
        signal?.addEventListener("abort", onAbort, { once: true });
        pending.set(id, {
          resolve: resolveDecision,
          cleanup: () => signal?.removeEventListener("abort", onAbort),
        });
        const params: ServerRequests["item/requestApproval"]["params"] = {
          threadId: thread.id,
          turnId,
          itemId: call.id,
          tool: call.name,
          input: call.input,
        };
        // If the request cannot be written nobody will answer it: decline now.
        if (!send({ id, method: "item/requestApproval", params })) {
          pending.get(id)?.cleanup();
          pending.delete(id);
          resolveDecision({ decision: "decline" });
        }
      });
  }

  /** The answer is untrusted: only a plain `decision: "accept"` accepts; everything else declines. */
  function answerApproval(id: Id, msg: { result?: unknown; error?: RpcError }): void {
    if (typeof id !== "string") return;
    const entry = pending.get(id);
    if (!entry) return; // unknown, already answered or removed by an interrupt: ignored
    pending.delete(id);
    entry.cleanup();
    const result = msg.error === undefined ? asObject(msg.result) : null;
    if (result?.decision === "accept") entry.resolve({ decision: "accept" });
    else {
      const given = result?.reason;
      const reason = typeof given === "string" ? given : undefined;
      entry.resolve(
        reason === undefined ? { decision: "decline" } : { decision: "decline", reason },
      );
    }
  }

  function interrupt(id: Id, p: { threadId: string }): void {
    const thread = threads.get(p.threadId);
    if (!thread) return reject(id, ERR_INVALID_PARAMS, `unknown threadId: ${p.threadId}`);
    if (!thread.running) return reject(id, ERR_REFUSED, "no turn is running on this thread");
    respond(id, {});
    thread.running.controller.abort();
  }

  function handleLine(line: string): void {
    if (closing) return; // after shutdown began, nothing new is started
    let id: Id | null = null;
    try {
      const parsed = parseClientMessage(line);
      if (!parsed.ok) return reject(parsed.id, parsed.error.code, parsed.error.message);
      const msg = parsed.message;
      id = msg.id;
      if (!("method" in msg)) return answerApproval(msg.id, msg);
      switch (msg.method) {
        case "thread/start":
          return startThread(msg.id, msg.params);
        case "turn/start":
          return startTurn(msg.id, msg.params);
        case "turn/interrupt":
          return interrupt(msg.id, msg.params);
      }
    } catch (e) {
      // One bad line must never take the server down.
      report("request failed", e);
      if (id !== null) reject(id, ERR_INTERNAL, "internal error");
    }
  }

  function shutdown(): Promise<void> {
    shutdownDone ??= (async () => {
      closing = true;
      const running = [...threads.values()].flatMap((t) => (t.running ? [t.running] : []));
      // Aborting also answers every pending approval with a decline and removes it.
      for (const r of running) r.controller.abort();
      let timer: NodeJS.Timeout | undefined;
      const limit = new Promise<void>((r) => {
        timer = setTimeout(r, SHUTDOWN_WAIT_MS);
      });
      try {
        await Promise.race([Promise.all(running.map((r) => r.done)), limit]);
      } finally {
        clearTimeout(timer);
        closed = true; // a turn that is still winding down can no longer write
        killAllBashGroups();
      }
    })();
    return shutdownDone;
  }

  return { handleLine, shutdown };
}
