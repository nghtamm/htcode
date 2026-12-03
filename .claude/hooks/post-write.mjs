import { pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

export function checkDashes(text) {
  const lines = [];
  text.split("\n").forEach((line, i) => {
    if (/[\u2014\u2013]/.test(line)) lines.push(i + 1);
  });
  return lines;
}

function main() {
  let input = {};
  try {
    input = JSON.parse(readFileSync(0, "utf8"));
  } catch {}
  const file = input?.tool_input?.file_path ?? "";
  const cwd = process.env.CLAUDE_PROJECT_DIR || process.cwd();

  if (file.endsWith(".md")) {
    let text = "";
    try {
      text = readFileSync(file, "utf8");
    } catch {}
    const lines = checkDashes(text);
    if (lines.length > 0) {
      console.error(
        `${file} co em dash / en dash o dong: ${lines.join(", ")}. Thay bang dau gach ngang thuong (-).`,
      );
      process.exit(2);
    }
    return;
  }

  if (/\.tsx?$/.test(file)) {
    spawnSync("pnpm", ["exec", "prettier", "--write", file], { cwd, encoding: "utf8" });
    const m = file.match(/\/packages\/([^/]+)\//);
    if (!m) return;
    const tsc = spawnSync("pnpm", ["exec", "tsc", "--noEmit", "-p", `packages/${m[1]}`], {
      cwd,
      encoding: "utf8",
    });
    if (tsc.status !== 0) {
      console.error(`tsc loi cho packages/${m[1]}:\n${tsc.stdout}${tsc.stderr}`);
      process.exit(2);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
