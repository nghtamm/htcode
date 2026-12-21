import {
  ERR_INVALID_PARAMS,
  ERR_INVALID_REQUEST,
  ERR_METHOD_NOT_FOUND,
  ERR_PARSE,
  type ClientMessage,
  type ClientMethod,
  type ClientRequests,
  type Effort,
  type Id,
  type RpcError,
  type ThreadStartParams,
} from "./types.js";

/** One JSON object per line. U+2028 and U+2029 are escaped so a `readline` client stays safe. */
export function encodeMessage(msg: unknown): string {
  const json = JSON.stringify(msg)
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
  return `${json}\n`;
}

/** Turns already decoded chunks into lines: splits on "\n" only, drops a "\r" at the end of a line. */
export class LineSplitter {
  private rest = "";

  push(chunk: string): string[] {
    const parts = (this.rest + chunk).split("\n");
    this.rest = parts.pop() ?? "";
    const lines: string[] = [];
    for (const part of parts) {
      const line = part.endsWith("\r") ? part.slice(0, -1) : part;
      if (line.trim() !== "") lines.push(line);
    }
    return lines;
  }
}

export type ParseResult =
  { ok: true; message: ClientMessage } | { ok: false; id: Id | null; error: RpcError };

type Obj = Record<string, unknown>;

class ParamsError extends Error {}

function isObject(v: unknown): v is Obj {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function has(o: Obj, key: string): boolean {
  return Object.hasOwn(o, key);
}

function isId(v: unknown): v is Id {
  return typeof v === "string" || (typeof v === "number" && Number.isFinite(v));
}

function fail(field: string, what: string): never {
  throw new ParamsError(`${field} ${what}`);
}

function str(
  p: Obj,
  field: string,
  opts: { required: boolean; notBlank?: boolean },
): string | undefined {
  if (!has(p, field) || p[field] === undefined) {
    if (opts.required) fail(field, "is required");
    return undefined;
  }
  const v = p[field];
  if (typeof v !== "string" || v === "") fail(field, "must be a non-empty string");
  if (opts.notBlank && v.trim() === "") fail(field, "must not be only whitespace");
  return v;
}

const EFFORTS: readonly Effort[] = ["low", "medium", "high", "xhigh", "max"];

function parseThreadStart(p: Obj): ThreadStartParams {
  const out: ThreadStartParams = { cwd: str(p, "cwd", { required: true })! };
  const model = str(p, "model", { required: false });
  if (model !== undefined) out.model = model;
  if (has(p, "effort") && p.effort !== undefined) {
    if (!EFFORTS.includes(p.effort as Effort))
      fail("effort", `must be one of ${EFFORTS.join(", ")}`);
    out.effort = p.effort as Effort;
  }
  if (has(p, "maxCostUsd") && p.maxCostUsd !== undefined) {
    const v = p.maxCostUsd;
    if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) {
      fail("maxCostUsd", "must be a finite number greater than 0");
    }
    out.maxCostUsd = v;
  }
  if (has(p, "maxRequestsPerTurn") && p.maxRequestsPerTurn !== undefined) {
    const v = p.maxRequestsPerTurn;
    if (typeof v !== "number" || !Number.isInteger(v) || v < 1) {
      fail("maxRequestsPerTurn", "must be an integer >= 1");
    }
    out.maxRequestsPerTurn = v;
  }
  if (has(p, "approvalPolicy") && p.approvalPolicy !== undefined) {
    if (p.approvalPolicy !== "ask" && p.approvalPolicy !== "never") {
      fail("approvalPolicy", 'must be "ask" or "never"');
    }
    out.approvalPolicy = p.approvalPolicy;
  }
  return out;
}

const PARAM_PARSERS: { [M in ClientMethod]: (p: Obj) => ClientRequests[M]["params"] } = {
  "thread/start": parseThreadStart,
  "turn/start": (p) => ({
    threadId: str(p, "threadId", { required: true })!,
    text: str(p, "text", { required: true, notBlank: true })!,
  }),
  "turn/interrupt": (p) => ({ threadId: str(p, "threadId", { required: true })! }),
};

function err(id: Id | null, code: number, message: string): ParseResult {
  return { ok: false, id, error: { code, message } };
}

/**
 * Trust boundary: takes any line, never throws. On success the message is a NEW object
 * that holds only the known fields.
 */
export function parseClientMessage(line: string): ParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return err(null, ERR_PARSE, "Parse error: not valid JSON");
  }
  if (!isObject(raw))
    return err(null, ERR_INVALID_REQUEST, "Invalid message: expected a JSON object");

  const hasId = has(raw, "id");
  if (hasId && !isId(raw.id)) {
    return err(
      null,
      ERR_INVALID_REQUEST,
      "Invalid message: id must be a string or a finite number",
    );
  }
  const id: Id | null = hasId ? (raw.id as Id) : null;

  try {
    if (has(raw, "method")) {
      const method = raw.method;
      if (typeof method !== "string")
        return err(id, ERR_INVALID_REQUEST, "Invalid message: method must be a string");
      if (!hasId) return err(null, ERR_INVALID_REQUEST, "Invalid message: a request needs an id");
      if (!Object.hasOwn(PARAM_PARSERS, method)) {
        return err(id, ERR_METHOD_NOT_FOUND, `Method not found: ${method}`);
      }
      if (!has(raw, "params") || !isObject(raw.params)) {
        return err(id, ERR_INVALID_PARAMS, "Invalid params: params must be an object");
      }
      const m = method as ClientMethod;
      const params = PARAM_PARSERS[m](raw.params);
      return { ok: true, message: { id: id as Id, method: m, params } as ClientMessage };
    }

    if (!hasId) return err(null, ERR_INVALID_REQUEST, "Invalid message: missing id and method");
    if (has(raw, "error")) {
      const e = raw.error;
      if (!isObject(e) || typeof e.code !== "number" || typeof e.message !== "string") {
        return err(id, ERR_INVALID_REQUEST, "Invalid message: error must be {code, message}");
      }
      return { ok: true, message: { id: id as Id, error: { code: e.code, message: e.message } } };
    }
    if (has(raw, "result")) return { ok: true, message: { id: id as Id, result: raw.result } };
    return err(id, ERR_INVALID_REQUEST, "Invalid message: expected method, result or error");
  } catch (e) {
    if (e instanceof ParamsError)
      return err(id, ERR_INVALID_PARAMS, `Invalid params: ${e.message}`);
    return err(id, ERR_INVALID_REQUEST, "Invalid message");
  }
}
