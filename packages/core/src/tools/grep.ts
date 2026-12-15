import { realpath, stat } from "node:fs/promises";
import { relative } from "node:path";
import { Worker } from "node:worker_threads";
import { listCandidates, type Candidate } from "./glob.js";
import type { GrepJob, GrepJobResult } from "./grep-worker.js";
import { resolveInsideCwd } from "./paths.js";
import { asObject, fail, ok, type Tool, type ToolOutcome } from "./types.js";

const MAX_MATCHES = 200;
const MAX_LINE = 300;
const MAX_FILE_BYTES = 1024 * 1024;
const BINARY_SNIFF_BYTES = 8192;
/** Budget for reading and matching. A regex like (a+)+$ can backtrack for hours. */
const DEFAULT_TIMEOUT_MS = 10_000;

/** Runs the search in a worker thread; kills it and resolves "timeout" after `timeoutMs`. */
function runInWorker(job: GrepJob, timeoutMs: number): Promise<GrepJobResult | "timeout"> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./grep-worker.ts", import.meta.url), { workerData: job });
    const timer = setTimeout(() => {
      void worker.terminate();
      resolve("timeout");
    }, timeoutMs);
    worker.once("message", (result: GrepJobResult) => {
      clearTimeout(timer);
      void worker.terminate();
      resolve(result);
    });
    worker.once("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    worker.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`grep worker exited with code ${code}`));
    });
  });
}

/** A `path` that is a regular file searches only that file; otherwise the glob filter picks files. */
async function candidates(
  cwd: string,
  globFilter: string | undefined,
  path: string | undefined,
): Promise<Candidate[] | string> {
  const abs = path ? resolveInsideCwd(cwd, path) : null;
  if (abs !== null && (await stat(abs)).isFile()) {
    return [
      {
        abs,
        rel: relative(await realpath(cwd), abs)
          .split("\\")
          .join("/"),
      },
    ];
  }
  // Like ripgrep: a glob without '/' matches at any depth.
  const pattern = !globFilter ? "**/*" : globFilter.includes("/") ? globFilter : `**/${globFilter}`;
  return listCandidates(cwd, pattern, path);
}

/** Builds the grep tool. `timeoutMs` exists so tests do not have to wait for the default. */
export function createGrepTool({ timeoutMs = DEFAULT_TIMEOUT_MS } = {}): Tool {
  return {
    readOnly: true,
    definition: {
      name: "grep",
      description:
        "Search file contents with a JavaScript regular expression. Returns 'relative/path:line: text' lines " +
        `(max ${MAX_MATCHES}, text cut to ${MAX_LINE} chars). Skips node_modules and .git (unless path points into them), binary files and files over 1 MB. ` +
        "Dot-files and dot-directories (e.g. .env, .github) are skipped unless path or glob names them explicitly. " +
        "When path is a file, that file is searched even if glob is given.",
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
      const flags = obj.ignore_case ? "i" : "";
      try {
        new RegExp(obj.pattern, flags); // syntax check only; the worker does the matching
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
        const job: GrepJob = {
          pattern: obj.pattern,
          flags,
          files,
          maxMatches: MAX_MATCHES,
          maxLine: MAX_LINE,
          maxFileBytes: MAX_FILE_BYTES,
          sniffBytes: BINARY_SNIFF_BYTES,
        };
        const result = await runInWorker(job, timeoutMs);
        if (result === "timeout") {
          return fail(
            `Search timed out after ${timeoutMs} ms; narrow the path or simplify the pattern.`,
          );
        }
        const { lines, capped } = result;
        if (lines.length === 0) return ok("No matches.");
        if (capped) lines.push("[more matches not shown, narrow the pattern or path]");
        return ok(lines.join("\n"));
      } catch (e) {
        return fail(`grep failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
  };
}

export const grepTool = createGrepTool();
