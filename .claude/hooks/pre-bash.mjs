import { pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";

const ENV_FILE = /(^|[\s/'"])\.env(\.(?!example\b)[\w.-]+)?(?=$|[\s'";&|])/;

export function checkBash(input) {
  const command = input?.tool_input?.command ?? "";
  if (/\bgit\s+commit\b/.test(command) && /co-authored-by/i.test(command)) {
    return { block: true, reason: "No Co-Authored-By line in commits (repo rule)." };
  }
  if (/\bgit\s+add\b/.test(command) && ENV_FILE.test(command)) {
    return { block: true, reason: "Do not git add .env files (only .env.example is allowed)." };
  }
  if (/sk-ant-[A-Za-z0-9_-]{10,}/.test(command)) {
    return { block: true, reason: "No API key in bash commands." };
  }
  if (/(^|[;&|]\s*)gh\s+pr\s+merge\b/.test(command)) {
    return {
      block: true,
      reason:
        "Do not use gh pr merge. Merge with the merge-module skill (keeps commits and dates).",
    };
  }
  return { block: false };
}

function main() {
  let input = {};
  try {
    input = JSON.parse(readFileSync(0, "utf8"));
  } catch {}
  const result = checkBash(input);
  if (result.block) {
    console.error(result.reason);
    process.exit(2);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
