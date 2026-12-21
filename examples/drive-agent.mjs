// Drives the htcode agent from outside, over the JSONL protocol, with no UI.
//
//   node examples/drive-agent.mjs --cwd <dir> [--yes] [--interrupt-after <ms>] "<prompt>" ["<prompt 2>" ...]
//
// The agent runs as a child process. We write one JSON object per line to its stdin and read one
// per line from its stdout. Each prompt is one turn on the same thread. Node built-ins only.
import { spawn } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const USAGE =
  'usage: node examples/drive-agent.mjs --cwd <dir> [--yes] [--interrupt-after <ms>] "<prompt>" ["<prompt 2>" ...]';

function usageError(message) {
  console.error(`drive-agent: ${message}\n${USAGE}`);
  process.exit(1);
}

// ---- arguments ----
let cwd;
let yes = false;
let interruptAfter;
const prompts = [];
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === "--yes") yes = true;
  else if (a === "--cwd") cwd = argv[++i];
  else if (a === "--interrupt-after") interruptAfter = Number(argv[++i]);
  else if (a.startsWith("--")) usageError(`unknown flag ${a}`);
  else prompts.push(a);
}
if (!cwd) usageError("--cwd is required");
if (interruptAfter !== undefined && !(interruptAfter > 0)) {
  usageError("--interrupt-after needs a number of milliseconds");
}
if (prompts.length === 0) usageError("give at least one prompt");

// The server is started from the repo root, so that `--import tsx` finds tsx there. That is why
// the paths the user typed are made absolute first.
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const serverEntry = process.env.HTCODE_SERVER
  ? resolve(process.env.HTCODE_SERVER)
  : join(repoRoot, "packages/core/src/server/main.ts");
cwd = resolve(cwd);

// ---- the server process ----
const server = spawn(process.execPath, ["--import", "tsx", serverEntry], {
  cwd: repoRoot,
  stdio: ["pipe", "pipe", "inherit"], // its stderr goes straight to ours
});
let gone = null; // set once the server cannot be used any more
let closing = false;
const closed = new Promise((done) => server.once("close", done));
const pending = new Map(); // request id -> { resolve, reject }
let turnWaiter = null; // { resolve, reject } of the turn we wait for

function breakAll(error) {
  gone ??= error;
  for (const p of pending.values()) p.reject(error);
  pending.clear();
  turnWaiter?.reject(error);
}
server.on("error", (e) => breakAll(new Error(`cannot start the server: ${e.message}`)));
server.stdin.on("error", (e) => breakAll(new Error(`cannot write to the server: ${e.message}`)));
server.on("close", (code, signal) => {
  const how = signal ? `signal ${signal}` : `code ${code}`;
  breakAll(new Error(closing ? `stopped (server exit, ${how})` : `server exited early (${how})`));
});

// Closing the server's stdin makes it shut down. If it is still there after 5 seconds, ask it to
// stop (SIGTERM), and 2 seconds later force it (SIGKILL).
let killTimers = [];
function stopServer() {
  if (closing) return;
  closing = true;
  server.stdin.end();
  killTimers = [
    setTimeout(() => server.kill("SIGTERM"), 5000),
    setTimeout(() => server.kill("SIGKILL"), 7000),
  ];
}
server.once("close", () => killTimers.forEach(clearTimeout));

// Ctrl-C: stop the server. A second Ctrl-C kills it at once.
let signalled = false;
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    if (signalled) {
      server.kill("SIGKILL");
      process.exit(1);
    }
    signalled = true;
    stopServer();
  });
}

let nextId = 1;
function send(message) {
  server.stdin.write(JSON.stringify(message) + "\n");
}
function call(method, params) {
  if (gone) return Promise.reject(gone);
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, method });
    send({ id, method, params });
  });
}

// Lines are separated by "\n" only. A chunk can end in the middle of a line.
server.stdout.setEncoding("utf8");
let buffer = "";
server.stdout.on("data", (chunk) => {
  buffer += chunk;
  let end;
  while ((end = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, end);
    buffer = buffer.slice(end + 1);
    if (line === "") continue;
    try {
      handle(JSON.parse(line));
    } catch (e) {
      breakAll(new Error(`bad line from the server: ${line.slice(0, 100)} (${e.message})`));
    }
  }
});

// ---- output ----
let midLine = false; // true while a streamed text has not ended its line
function write(text) {
  process.stdout.write(text);
  midLine = !text.endsWith("\n");
}
function line(text) {
  write((midLine ? "\n" : "") + text + "\n");
}
// JSON.stringify leaves DEL, text direction marks and zero-width characters as they are. They could
// make the terminal show something other than what will run, so they are printed as codes.
const visible = (value) =>
  JSON.stringify(value).replace(
    /[\p{Cc}\p{Cf}\u2028\u2029]/gu,
    (c) => `\\u{${c.codePointAt(0).toString(16)}}`,
  );
const short = (value) => {
  const s = visible(value);
  return s.length > 120 ? s.slice(0, 117) + "..." : s;
};

// ---- approvals: ask on the terminal, one question at a time ----
let answers; // created on first use, so --yes never reads stdin
let asking = Promise.resolve();
function ask(question) {
  const next = asking.then(async () => {
    answers ??= createInterface({ input: process.stdin })[Symbol.asyncIterator]();
    write(question);
    const { value, done } = await answers.next();
    if (!process.stdin.isTTY) write(done ? "\n" : `${value}\n`);
    return done ? null : value; // null: stdin is closed
  });
  asking = next.catch(() => {});
  return next;
}
async function approve(id, { tool, input }) {
  let accepted = yes;
  if (!yes) {
    // The whole input, not short(): a cut-off command could hide the part that matters.
    const answer = await ask(`approve ${tool} ${visible(input)}? [y/N] `);
    accepted = ["y", "yes"].includes(answer?.trim().toLowerCase());
  }
  // Anything but "accept" is a decline.
  send({ id, result: { decision: accepted ? "accept" : "decline" } });
}

// ---- messages from the server ----
let started = 0;
let completed = 0;
let cost = null;
let turnRunning = false;
let interruptTimer = null;

function handle(msg) {
  if (msg.method === undefined) {
    // a response to one of our requests
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    if (msg.error)
      p.reject(new Error(`${p.method} failed: ${msg.error.message} (${msg.error.code})`));
    else p.resolve(msg.result);
  } else if (msg.id !== undefined) {
    // a request from the server: only approvals exist
    if (msg.method === "item/requestApproval") approve(msg.id, msg.params).catch(breakAll);
    else send({ id: msg.id, error: { code: -32601, message: "method not found" } });
  } else {
    notification(msg.method, msg.params);
  }
}

function notification(method, p) {
  if (method === "turn/started") turnRunning = true;
  else if (method === "item/delta") write(p.text);
  else if (method === "item/started") {
    started++;
    if (p.item.type === "tool_call") {
      line(`[tool] ${p.item.tool} ${short(p.item.input)}`);
      if (interruptAfter !== undefined && !interruptTimer) {
        interruptTimer = setTimeout(() => {
          if (turnRunning) call("turn/interrupt", { threadId }).catch(() => {}); // an error: the turn just ended
        }, interruptAfter);
      }
    }
  } else if (method === "item/completed") {
    completed++;
    if (p.item.type === "tool_call") line(`  -> ${p.item.status}`);
  } else if (method === "usage/updated") cost = p.totalCostUsd;
  else if (method === "turn/completed") {
    turnRunning = false;
    clearTimeout(interruptTimer); // the timer id stays set, so it fires at most once per run
    turnWaiter?.resolve(p.turn);
  }
}

// ---- main ----
let threadId;
let turns = 0;
let ok = true;
try {
  ({ threadId } = await call("thread/start", { cwd }));
  for (const text of prompts) {
    line(`> ${text}`);
    const turn = new Promise((resolve, reject) => (turnWaiter = { resolve, reject }));
    // Created before turn/start, because the response and turn/completed can arrive in one
    // chunk. If turn/start fails, nobody awaits this promise: keep that from being unhandled.
    turn.catch(() => {});
    await call("turn/start", { threadId, text });
    const result = await turn;
    turns++;
    const why = result.stopReason ?? result.error?.message ?? "";
    line(`[turn ${result.status}${why ? ": " + why : ""}]`);
    if (result.status !== "completed" || result.stopReason !== "end_turn") {
      ok = false;
      break; // no further prompts after a turn that did not end normally
    }
  }
} catch (e) {
  console.error(`drive-agent: ${e.message}`);
  ok = false;
  process.exitCode = 1;
}
clearTimeout(interruptTimer);

stopServer();
await closed;
answers?.return?.();
process.stdin.pause();

if (process.exitCode !== 1) {
  line(
    `turns: ${turns} | items: started ${started}, completed ${completed} | cost: $${cost == null ? "?" : cost.toFixed(6)}`,
  );
  process.exitCode = ok ? 0 : 1;
}
