import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { asObject, fail, type Tool, type ToolOutcome } from "./types.js";

const DEFAULT_TIMEOUT_MS = 120_000;
const MAX_TIMEOUT_MS = 600_000;
const MAX_OUTPUT_CHARS = 30_000;
/** Hard cap on captured output; beyond it the command is killed. */
const MAX_CAPTURE_CHARS = 10_000_000;
const HEAD_CHARS = 5_000;
const TAIL_CHARS = 15_000;
/** How long to wait for the pipes to close after the process group was killed. */
const CLOSE_GRACE_MS = 1_000;
const INTERRUPTED_NOTE = "Command interrupted by the user.";

/** The child never sees API keys: drop every ANTHROPIC_* variable. */
function buildEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (!k.startsWith("ANTHROPIC_")) env[k] = v;
  }
  return env;
}

// ponytail: POSIX process groups only; Windows (Git Bash) handling comes after M7.
function killGroup(pid: number | undefined): void {
  if (pid === undefined) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // ESRCH (already gone) or anything else (EPERM...): never throw from event callbacks.
  }
}

/** Pids (= process group ids) of bash commands that are still running. */
const liveGroups = new Set<number>();

/** Kills every running bash command's process group. Used on SIGINT/SIGTERM/SIGHUP. */
export function killAllBashGroups(): void {
  for (const pid of liveGroups) killGroup(pid);
}

async function formatOutput(text: string, cwd: string): Promise<string> {
  if (text.length <= MAX_OUTPUT_CHARS) return text;
  const omitted = text.length - HEAD_CHARS - TAIL_CHARS;
  let note: string;
  try {
    const file = await spill(text, cwd);
    note = `[... ${omitted} characters omitted. Full output: .htcode/tool-output/${file}. Use read_file with offset to see more.]`;
  } catch (e) {
    // EACCES, ENOSPC...: the preview is still worth returning.
    const reason = e instanceof Error ? e.message : String(e);
    note = `[... ${omitted} characters omitted; could not write full output: ${reason}]`;
  }
  return `${text.slice(0, HEAD_CHARS)}\n${note}\n${text.slice(text.length - TAIL_CHARS)}`;
}

/** Saves the full output under .htcode/tool-output and returns the file name. */
async function spill(text: string, cwd: string): Promise<string> {
  const dir = join(cwd, ".htcode");
  const file = `bash-${Date.now()}.txt`;
  await mkdir(join(dir, "tool-output"), { recursive: true });
  const ignore = join(dir, ".gitignore");
  if (!existsSync(ignore)) await writeFile(ignore, "*\n", "utf8");
  await writeFile(join(dir, "tool-output", file), text, "utf8");
  return file;
}

export const bashTool: Tool = {
  readOnly: false,
  definition: {
    name: "bash",
    description:
      "Run a shell command with bash in the project directory. stdout and stderr are returned together, " +
      "followed by the exit code. Commands that run longer than timeout_ms are killed. " +
      "Long output is saved to a file and only the start and end are returned.",
    input_schema: {
      type: "object",
      properties: {
        command: { type: "string", description: "The command to run." },
        timeout_ms: {
          type: "integer",
          description: `Timeout in milliseconds (default ${DEFAULT_TIMEOUT_MS}, max ${MAX_TIMEOUT_MS}).`,
        },
      },
      required: ["command"],
    },
  },
  async execute(input, ctx) {
    const obj = asObject(input);
    if (!obj) return fail("Invalid input: expected an object with 'command'.");
    if (typeof obj.command !== "string" || obj.command.trim() === "") {
      return fail("Invalid input: 'command' must be a non-empty string.");
    }
    const command = obj.command;
    let timeoutMs = DEFAULT_TIMEOUT_MS;
    if (obj.timeout_ms !== undefined) {
      const t = obj.timeout_ms;
      if (typeof t !== "number" || !Number.isInteger(t) || t < 1 || t > MAX_TIMEOUT_MS) {
        return fail(`Invalid input: 'timeout_ms' must be an integer from 1 to ${MAX_TIMEOUT_MS}.`);
      }
      timeoutMs = t;
    }

    if (ctx.signal?.aborted) {
      return { content: `${INTERRUPTED_NOTE}\n`, isError: true, interrupted: true };
    }

    const run = await new Promise<{
      text: string;
      code: number | null;
      signal: NodeJS.Signals | null;
      timedOut: boolean;
      capped: boolean;
      interrupted: boolean;
    }>((resolve) => {
      const child = spawn("bash", ["-c", command], {
        cwd: ctx.cwd,
        env: buildEnv(),
        stdio: ["ignore", "pipe", "pipe"],
        detached: true,
      });
      const pid = child.pid;
      if (pid !== undefined) liveGroups.add(pid);
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      let text = "";
      let timedOut = false;
      let code: number | null = null;
      let signal: NodeJS.Signals | null = null;
      let capped = false;
      let interrupted = false;
      let done = false;
      let graceTimer: NodeJS.Timeout | undefined;
      /** Gives the pipes CLOSE_GRACE_MS to close, then finishes anyway. Armed once. */
      const armGrace = () => {
        graceTimer ??= setTimeout(finish, CLOSE_GRACE_MS);
      };
      const append = (b: string) => {
        if (capped) return;
        text += b;
        if (text.length >= MAX_CAPTURE_CHARS) {
          text = text.slice(0, MAX_CAPTURE_CHARS);
          capped = true;
          killGroup(child.pid);
          armGrace();
        }
      };
      const finish = () => {
        if (done) return;
        done = true;
        if (pid !== undefined) liveGroups.delete(pid);
        clearTimeout(timer);
        clearTimeout(graceTimer);
        ctx.signal?.removeEventListener("abort", onAbort);
        // A process outside the group may still hold the pipes: stop reading them.
        child.stdout.destroy();
        child.stderr.destroy();
        resolve({ text, code, signal, timedOut, capped, interrupted });
      };
      const timer = setTimeout(() => {
        timedOut = true;
        killGroup(child.pid);
        armGrace();
      }, timeoutMs);
      const onAbort = () => {
        // Already ended by itself (exit, signal, timeout, output cap): nothing was cut by the user.
        if (child.exitCode !== null || child.signalCode !== null || timedOut || capped) return;
        interrupted = true;
        killGroup(child.pid);
        armGrace();
      };
      ctx.signal?.addEventListener("abort", onAbort, { once: true });

      child.stdout.on("data", append);
      child.stderr.on("data", append);
      child.on("error", (e) => {
        text += `Failed to start bash: ${e.message}\n`;
        finish();
      });
      child.on("exit", (c, sig) => {
        code = c ?? code;
        signal = sig ?? signal;
        // It exited on its own: a later timeout would be a false report.
        clearTimeout(timer);
        // Kill leftovers (background children) so they cannot hold the pipes open.
        killGroup(child.pid);
        armGrace();
      });
      child.on("close", (c, sig) => {
        code = c ?? code;
        signal = sig ?? signal;
        finish();
      });
    });

    let body = await formatOutput(run.text, ctx.cwd);
    if (body !== "" && !body.endsWith("\n")) body += "\n";
    if (run.timedOut) {
      body += `Command timed out after ${timeoutMs} ms.\n`;
    }
    if (run.capped) {
      body += `Output limit of ${MAX_CAPTURE_CHARS} characters reached; command killed.\n`;
    }
    if (run.interrupted) body += `${INTERRUPTED_NOTE}\n`;
    body += `exit code: ${run.code ?? (run.signal ? `none (${run.signal})` : "none")}`;
    const outcome: ToolOutcome = {
      content: body,
      isError: run.interrupted || run.timedOut || run.capped || run.code !== 0,
    };
    if (run.interrupted) outcome.interrupted = true;
    return outcome;
  },
};
