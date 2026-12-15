import { readdir } from "node:fs/promises";
import { resolveInsideCwd } from "./paths.js";
import { asObject, fail, ok, type Tool } from "./types.js";

const IGNORED = new Set([".git", "node_modules"]);

export const listFilesTool: Tool = {
  readOnly: true,
  definition: {
    name: "list_files",
    description:
      "List the entries of a directory (not recursive). The path is relative to the project directory and defaults to '.'. " +
      "Directories end with '/'. Skips .git and node_modules.",
    input_schema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Directory path relative to the project directory (default '.').",
        },
      },
    },
  },
  async execute(input, ctx) {
    const obj = asObject(input ?? {});
    if (!obj) return fail("Invalid input: expected an object.");
    if (obj.path !== undefined && typeof obj.path !== "string") {
      return fail("Invalid input: 'path' must be a string.");
    }
    const p = (obj.path as string | undefined) || ".";
    const abs = resolveInsideCwd(ctx.cwd, p);
    if (abs === null)
      return fail(`Cannot list '${p}': not found or outside the project directory.`);
    try {
      const entries = await readdir(abs, { withFileTypes: true });
      const names = entries
        .filter((e) => !IGNORED.has(e.name))
        .map((e) => (e.isDirectory() ? `${e.name}/` : e.name))
        .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      return ok(names.join("\n"));
    } catch (e) {
      return fail(`Cannot list '${p}': ${e instanceof Error ? e.message : String(e)}`);
    }
  },
};
