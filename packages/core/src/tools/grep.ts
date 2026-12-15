import { realpathSync } from "node:fs";
import { open, readFile, stat } from "node:fs/promises";
import { relative } from "node:path";
import { listCandidates, type Candidate } from "./glob.js";
import { resolveInsideCwd } from "./paths.js";
import { asObject, fail, ok, type Tool, type ToolOutcome } from "./types.js";

const MAX_MATCHES = 200;
const MAX_LINE = 300;
const MAX_FILE_BYTES = 1024 * 1024;
const BINARY_SNIFF_BYTES = 8192;

async function looksBinary(abs: string): Promise<boolean> {
  const fh = await open(abs, "r");
  try {
    const buf = Buffer.alloc(BINARY_SNIFF_BYTES);
    const { bytesRead } = await fh.read(buf, 0, BINARY_SNIFF_BYTES, 0);
    return buf.subarray(0, bytesRead).includes(0);
  } finally {
    await fh.close();
  }
}

/** A `path` that is a regular file searches only that file; otherwise the glob filter picks files. */
async function candidates(
  cwd: string,
  globFilter: string | undefined,
  path: string | undefined,
): Promise<Candidate[] | string> {
  const abs = path ? resolveInsideCwd(cwd, path) : null;
  if (abs !== null && (await stat(abs)).isFile()) {
    return [{ abs, rel: relative(realpathSync(cwd), abs).split("\\").join("/") }];
  }
  // Like ripgrep: a glob without '/' matches at any depth.
  const pattern = !globFilter ? "**/*" : globFilter.includes("/") ? globFilter : `**/${globFilter}`;
  return listCandidates(cwd, pattern, path);
}

export const grepTool: Tool = {
  readOnly: true,
  definition: {
    name: "grep",
    description:
      "Search file contents with a JavaScript regular expression. Returns 'relative/path:line: text' lines " +
      `(max ${MAX_MATCHES}, text cut to ${MAX_LINE} chars). Skips node_modules, .git, binary files and files over 1 MB.`,
    input_schema: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "JavaScript regular expression." },
        path: {
          type: "string",
          description:
            "Directory or single file to search, relative to the project directory (default '.').",
        },
        glob: {
          type: "string",
          description:
            "Only search files matching this glob, for example '**/*.ts'. Without '/' it matches at any depth (default all).",
        },
        ignore_case: { type: "boolean", description: "Case-insensitive match (default false)." },
      },
      required: ["pattern"],
    },
  },
  async execute(input, ctx): Promise<ToolOutcome> {
    const obj = asObject(input);
    if (!obj) return fail("Invalid input: expected an object.");
    if (typeof obj.pattern !== "string" || obj.pattern === "") {
      return fail("Invalid input: 'pattern' must be a non-empty string.");
    }
    if (obj.path !== undefined && typeof obj.path !== "string") {
      return fail("Invalid input: 'path' must be a string.");
    }
    if (obj.glob !== undefined && typeof obj.glob !== "string") {
      return fail("Invalid input: 'glob' must be a string.");
    }
    if (obj.ignore_case !== undefined && typeof obj.ignore_case !== "boolean") {
      return fail("Invalid input: 'ignore_case' must be a boolean.");
    }
    let re: RegExp;
    try {
      re = new RegExp(obj.pattern, obj.ignore_case ? "i" : "");
    } catch (e) {
      return fail(`Invalid regex: ${e instanceof Error ? e.message : String(e)}`);
    }
    try {
      const files = await candidates(
        ctx.cwd,
        obj.glob as string | undefined,
        obj.path as string | undefined,
      );
      if (typeof files === "string") return fail(files);
      const lines: string[] = [];
      let capped = false;
      outer: for (const f of files) {
        try {
          if ((await stat(f.abs)).size > MAX_FILE_BYTES) continue;
          if (await looksBinary(f.abs)) continue;
          const text = await readFile(f.abs, "utf8");
          const fileLines = text.split(/\r?\n/);
          for (let i = 0; i < fileLines.length; i++) {
            if (!re.test(fileLines[i]!)) continue;
            if (lines.length >= MAX_MATCHES) {
              capped = true;
              break outer;
            }
            lines.push(`${f.rel}:${i + 1}: ${fileLines[i]!.slice(0, MAX_LINE)}`);
          }
        } catch {
          continue; // unreadable file: skip
        }
      }
      if (lines.length === 0) return ok("No matches.");
      if (capped) lines.push("[more matches not shown, narrow the pattern or path]");
      return ok(lines.join("\n"));
    } catch (e) {
      return fail(`grep failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  },
};
