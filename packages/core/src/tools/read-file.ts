import { readFile } from "node:fs/promises";
import { resolveInsideCwd } from "./paths.js";
import { asObject, fail, ok, type Tool } from "./types.js";

const DEFAULT_LIMIT = 2000;
const MAX_LINE_CHARS = 2000;

export const readFileTool: Tool = {
  readOnly: true,
  definition: {
    name: "read_file",
    description:
      "Read a text file. The path is relative to the project directory. Returns lines prefixed with line numbers (1-based). " +
      "Reads up to 2000 lines; use offset and limit to read further. You must read a file before editing it with edit_file.",
    input_schema: {
      type: "object",
      properties: {
        path: { type: "string", description: "File path relative to the project directory." },
        offset: { type: "number", description: "First line to read, starting at 1." },
        limit: { type: "number", description: "Maximum number of lines to return (default 2000)." },
      },
      required: ["path"],
    },
  },
  async execute(input, ctx) {
    const obj = asObject(input);
    if (!obj) return fail("Invalid input: expected an object with a string 'path'.");
    if (typeof obj.path !== "string" || obj.path === "") {
      return fail("Invalid input: 'path' must be a non-empty string.");
    }
    for (const key of ["offset", "limit"] as const) {
      const v = obj[key];
      if (v !== undefined && (typeof v !== "number" || !Number.isInteger(v) || v < 1)) {
        return fail(`Invalid input: '${key}' must be an integer >= 1.`);
      }
    }
    const offset = (obj.offset as number | undefined) ?? 1;
    const limit = (obj.limit as number | undefined) ?? DEFAULT_LIMIT;

    const abs = resolveInsideCwd(ctx.cwd, obj.path);
    if (abs === null)
      return fail(`Cannot read '${obj.path}': not found or outside the project directory.`);

    let buf: Buffer;
    try {
      buf = await readFile(abs);
    } catch (e) {
      return fail(`Cannot read '${obj.path}': ${e instanceof Error ? e.message : String(e)}`);
    }
    if (buf.includes(0)) return fail(`Cannot read '${obj.path}': binary file.`);

    const lines = buf.toString("utf8").split("\n");
    if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
    const total = lines.length;
    if (offset > 1 && offset > total) {
      return fail(`offset ${offset} is past end of file (${total} lines)`);
    }
    const slice = lines.slice(offset - 1, offset - 1 + limit);
    const body = slice
      .map(
        (l, i) =>
          `${String(offset + i).padStart(6)}\t${l.length > MAX_LINE_CHARS ? l.slice(0, MAX_LINE_CHARS) : l}`,
      )
      .join("\n");

    ctx.readFiles.add(abs);
    const last = offset - 1 + slice.length;
    if (last < total) {
      return ok(
        `${body}\n[${total - last} more lines. Call read_file again with offset ${last + 1} to continue.]`,
      );
    }
    return ok(body);
  },
};
