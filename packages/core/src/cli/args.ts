export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export interface CliOptions {
  prompt: string;
  cwd: string;
  model: string;
  effort: Effort;
  maxTurns: number;
  debug: boolean;
}

const EFFORTS: readonly Effort[] = ["low", "medium", "high", "xhigh", "max"];

export function parseArgs(argv: string[]): CliOptions | { error: string } {
  let cwd = process.cwd();
  let model = "claude-haiku-5-5";
  let effort: Effort = "low";
  let maxTurns = 25;
  let debug = false;
  const rest: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--debug") {
      debug = true;
    } else if (
      arg === "--cwd" ||
      arg === "--model" ||
      arg === "--effort" ||
      arg === "--max-turns"
    ) {
      const value = argv[++i];
      if (value === undefined) return { error: `Missing value for ${arg}` };
      if (arg === "--cwd") cwd = value;
      else if (arg === "--model") model = value;
      else if (arg === "--effort") {
        if (!EFFORTS.includes(value as Effort)) {
          return { error: `Invalid --effort "${value}" (use ${EFFORTS.join(", ")})` };
        }
        effort = value as Effort;
      } else {
        const n = Number(value);
        if (!Number.isInteger(n) || n < 1) {
          return { error: `Invalid --max-turns "${value}" (use an integer >= 1)` };
        }
        maxTurns = n;
      }
    } else {
      rest.push(arg);
    }
  }

  const prompt = rest.join(" ").trim();
  if (prompt === "") {
    return {
      error:
        'Usage: htcode [--cwd <dir>] [--model <id>] [--effort <level>] [--max-turns <n>] [--debug] "<prompt>"',
    };
  }
  return { prompt, cwd, model, effort, maxTurns, debug };
}
