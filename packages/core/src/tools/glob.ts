import { glob, realpath, stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { relativeInside, resolveInsideCwd } from "./paths.js";
import { asObject, fail, ok, type Tool, type ToolOutcome } from "./types.js";

const MAX_MATCHES = 500;
const IGNORED = new Set(["node_modules", ".git"]);

export interface Candidate {
  /** Real absolute path (symlinks resolved, inside cwd). */
  abs: string;
  /** Path relative to the real cwd, with '/' separators. */
  rel: string;
}

/**
 * Lists regular files matching `pattern` under `path` (default '.'), skipping
 * node_modules/.git below that root (by name and by real path) and anything whose real
 * path escapes cwd. A `path` that points into node_modules or .git is searched.
 * Each real file appears once. Sorted by rel path.
 * Returns an error message string when `path` is not usable.
 */
export async function listCandidates(
  cwd: string,
  pattern: string,
  path: string | undefined,
): Promise<Candidate[] | string> {
  const p = path || ".";
  const root = resolveInsideCwd(cwd, p);
  if (root === null) return `Cannot search '${p}': not found or outside the project directory.`;
  try {
    if (!(await stat(root)).isDirectory()) return `Cannot search '${p}': path must be a directory.`;
  } catch {
    return `Cannot search '${p}': not found or outside the project directory.`;
  }
  const realCwd = await realpath(cwd);
  const out: Candidate[] = [];
  const seen = new Set<string>();
  const exclude = (entry: string | { name: string }) =>
    IGNORED.has(typeof entry === "string" ? entry : entry.name);
  for await (const match of glob(pattern, { cwd: root, exclude })) {
    let abs: string;
    try {
      abs = await realpath(join(root, match));
    } catch {
      continue; // broken link or file removed meanwhile
    }
    const rel = relativeInside(realCwd, abs);
    if (rel === null || seen.has(abs)) continue;
    // A symlink can lead into node_modules or .git: check the real path too. Relative to the
    // search root, so an explicit `path` inside one of them still works.
    if (
      relative(root, abs)
        .split(sep)
        .some((part) => IGNORED.has(part))
    )
      continue;
    try {
      if (!(await stat(abs)).isFile()) continue;
    } catch {
      continue;
    }
    seen.add(abs);
    out.push({ abs, rel: rel.split(sep).join("/") });
  }
  out.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  return out;
}

export const globTool: Tool = {
  readOnly: true,
  definition: {
    name: "glob",
    description:
      "Find files by glob pattern (for example '**/*.ts'). Returns paths relative to the project directory, sorted, one per line " +
      `(max ${MAX_MATCHES}). Skips node_modules and .git (unless path points into them). ` +
      "Dot-files and dot-directories (e.g. .env, .github) are skipped unless the pattern names them explicitly.",
    input_schema: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "Glob pattern, for example 'src/**/*.ts'." },
        path: {
          type: "string",
          description: "Directory to search, relative to the project directory (default '.').",
        },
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
    try {
      const found = await listCandidates(ctx.cwd, obj.pattern, obj.path as string | undefined);
      if (typeof found === "string") return fail(found);
      if (found.length === 0) return ok("No files matched.");
      const lines = found.slice(0, MAX_MATCHES).map((c) => c.rel);
      if (found.length > MAX_MATCHES) {
        lines.push(`[${found.length - MAX_MATCHES} more matches not shown]`);
      }
      return ok(lines.join("\n"));
    } catch (e) {
      return fail(`glob failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  },
};
