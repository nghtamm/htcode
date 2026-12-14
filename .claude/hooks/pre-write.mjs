import { pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";

const BUILTIN_LOOP = /\b(toolRunner|tool_runner|maxSteps|stopWhen)\b/;
const API_KEY = /sk-ant-[A-Za-z0-9_-]{10,}/;

export function checkWrite(input) {
  const ti = input?.tool_input ?? {};
  const filePath = ti.file_path ?? "";
  const text =
    (input?.tool_name === "Edit" ? ti.new_string : ti.content) ?? ti.content ?? ti.new_string ?? "";
  const base = filePath.split("/").pop() ?? "";
  if (/^\.env(\..+)?$/.test(base) && !base.endsWith(".example")) {
    return { block: true, reason: "Do not write .env files (only .env.example is allowed)." };
  }
  if (API_KEY.test(text)) {
    return {
      block: true,
      reason: "Content looks like an API key (sk-ant-...). Do not write secrets to files.",
    };
  }
  if (filePath.includes("/packages/") && BUILTIN_LOOP.test(text)) {
    return {
      block: true,
      reason:
        "No built-in loops (toolRunner/tool_runner/maxSteps/stopWhen). Write the agent loop yourself.",
    };
  }
  return { block: false };
}

function main() {
  let input = {};
  try {
    input = JSON.parse(readFileSync(0, "utf8"));
  } catch {}
  const result = checkWrite(input);
  if (result.block) {
    console.error(result.reason);
    process.exit(2);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
