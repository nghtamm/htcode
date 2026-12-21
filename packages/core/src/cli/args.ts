import {
  DEFAULT_EFFORT,
  DEFAULT_MAX_COST_USD,
  DEFAULT_MAX_TURNS,
  DEFAULT_MODEL,
} from "../agent/defaults.js";

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export interface CliOptions {
  prompt: string;
  cwd: string;
  model: string;
  effort: Effort;
  maxTurns: number;
  maxCostUsd: number;
  debug: boolean;
}

const EFFORTS: readonly Effort[] = ["low", "medium", "high", "xhigh", "max"];

export function parseArgs(argv: string[]): CliOptions | { error: string } {
  let cwd = process.cwd();
  let model: string = DEFAULT_MODEL;
  let effort: Effort = DEFAULT_EFFORT;
  let maxTurns: number = DEFAULT_MAX_TURNS;
  let maxCostUsd: number = DEFAULT_MAX_COST_USD;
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
      arg === "--max-turns" ||
      arg === "--max-cost"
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
      } else if (arg === "--max-cost") {
        // Plain decimals only: Number() would also take "0x10", "1e-1" or " 1".
        const n = Number(value);
        if (!/^\d+(\.\d+)?$/.test(value) || n <= 0) {
          return { error: `Invalid --max-cost "${value}" (use a decimal number > 0, e.g. 0.5)` };
        }
        maxCostUsd = n;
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
        'Usage: htcode [--cwd <dir>] [--model <id>] [--effort <level>] [--max-turns <n>] [--max-cost <usd>] [--debug] "<prompt>"',
    };
  }
  return { prompt, cwd, model, effort, maxTurns, maxCostUsd, debug };
}
