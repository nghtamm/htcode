import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createMessage } from "@htcode/providers";
import { runAgent, type CreateMessageFn } from "../agent/loop.js";
import { defaultTools } from "../tools/registry.js";
import { parseArgs } from "./args.js";
import { formatError, formatEvent } from "./print.js";

const MAX_TOKENS = 16000;
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");

async function main(): Promise<void> {
  const envFile = join(repoRoot, ".env");
  if (existsSync(envFile)) process.loadEnvFile(envFile);

  const args = parseArgs(process.argv.slice(2));
  if ("error" in args) {
    console.error(args.error);
    process.exit(1);
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    console.error(
      "Missing ANTHROPIC_API_KEY. Set it in your environment or in a .env file at the repo root.",
    );
    process.exit(1);
  }

  let send: CreateMessageFn = (req) => createMessage(req, { apiKey });
  if (args.debug) {
    const inner = send;
    const dir = join(repoRoot, ".htcode", "debug");
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    let turn = 0;
    send = async (req) => {
      const response = await inner(req);
      turn += 1;
      await mkdir(dir, { recursive: true });
      await writeFile(
        join(dir, `${stamp}-turn${turn}.json`),
        JSON.stringify({ request: req, response }, null, 2),
      );
      return response;
    };
  }

  const result = await runAgent({
    createMessage: send,
    tools: defaultTools(),
    cwd: resolve(args.cwd),
    prompt: args.prompt,
    model: args.model,
    maxTokens: MAX_TOKENS,
    effort: args.effort,
    maxTurns: args.maxTurns,
    onEvent: (e) => console.log(formatEvent(e)),
  });

  console.log(
    `\nstop: ${result.stopReason} | turns: ${result.turns} | tokens in/out: ${result.totalUsage.input_tokens}/${result.totalUsage.output_tokens}`,
  );
}

main().catch((e: unknown) => {
  console.error(formatError(e));
  process.exit(1);
});
