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
  const dir = join(cwd, ".htcode");
  const file = `bash-${Date.now()}.txt`;
  await mkdir(join(dir, "tool-output"), { recursive: true });
  const ignore = join(dir, ".gitignore");
  if (!existsSync(ignore)) await writeFile(ignore, "*\n", "utf8");
  await writeFile(join(dir, "tool-output", file), text, "utf8");
  const omitted = text.length - HEAD_CHARS - TAIL_CHARS;
  return (
    text.slice(0, HEAD_CHARS) +
    `\n[... ${omitted} characters omitted. Full output: .htcode/tool-output/${file}. Use read_file with offset to see more.]\n` +
    text.slice(text.length - TAIL_CHARS)
  );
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

    const run = await new Promise<{
      text: string;
      code: number | null;
      timedOut: boolean;
      capped: boolean;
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
      let capped = false;
      let done = false;
      let graceTimer: NodeJS.Timeout | undefined;
      const append = (b: string) => {
        if (capped) return;
        text += b;
        if (text.length >= MAX_CAPTURE_CHARS) {
          text = text.slice(0, MAX_CAPTURE_CHARS);
          capped = true;
          killGroup(child.pid);
          graceTimer = setTimeout(finish, CLOSE_GRACE_MS);
        }
      };
      const finish = () => {
        if (done) return;
        done = true;
        if (pid !== undefined) liveGroups.delete(pid);
        clearTimeout(timer);
        clearTimeout(graceTimer);
        resolve({ text, code, timedOut, capped });
      };
      const timer = setTimeout(() => {
        timedOut = true;
        killGroup(child.pid);
        graceTimer = setTimeout(finish, CLOSE_GRACE_MS);
      }, timeoutMs);

      child.stdout.on("data", append);
      child.stderr.on("data", append);
      child.on("error", (e) => {
        text += `Failed to start bash: ${e.message}\n`;
        finish();
      });
      child.on("exit", (c) => {
        code = c ?? code;
        // Kill leftovers (background children) so they cannot hold the pipes open.
        killGroup(child.pid);
        graceTimer = setTimeout(finish, CLOSE_GRACE_MS);
      });
      child.on("close", (c) => {
        code = c ?? code;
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
    body += `exit code: ${run.code ?? "none"}`;
    const outcome: ToolOutcome = {
      content: body,
      isError: run.timedOut || run.capped || run.code !== 0,
    };
    return outcome;
  },
};
