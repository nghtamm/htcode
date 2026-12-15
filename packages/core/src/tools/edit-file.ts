import { readFile, writeFile } from "node:fs/promises";
import { resolveInsideCwd } from "./paths.js";
import { asObject, fail, ok, type Tool } from "./types.js";

function countMatches(text: string, needle: string): number {
  let count = 0;
  let from = 0;
  for (;;) {
    const i = text.indexOf(needle, from);
    if (i === -1) return count;
    count++;
    from = i + 1;
  }
}

export const editFileTool: Tool = {
  readOnly: false,
  definition: {
    name: "edit_file",
    description:
      "Edit a file by replacing old_string with new_string. The path is relative to the project directory. " +
      "You must read the file with read_file first. old_string must match exactly once in the file " +
      "(include enough surrounding lines to make it unique).",
    input_schema: {
      type: "object",
      properties: {
        path: { type: "string", description: "File path relative to the project directory." },
        old_string: {
          type: "string",
          description: "Exact text to replace. Must appear exactly once.",
        },
        new_string: { type: "string", description: "Replacement text." },
      },
      required: ["path", "old_string", "new_string"],
    },
  },
  async execute(input, ctx) {
    const obj = asObject(input);
    if (!obj)
      return fail("Invalid input: expected an object with 'path', 'old_string' and 'new_string'.");
    if (typeof obj.path !== "string" || obj.path === "") {
      return fail("Invalid input: 'path' must be a non-empty string.");
    }
    if (typeof obj.old_string !== "string" || obj.old_string === "") {
      return fail("Invalid input: 'old_string' must be a non-empty string.");
    }
    if (typeof obj.new_string !== "string")
      return fail("Invalid input: 'new_string' must be a string.");
    const {
      path,
      old_string: oldStr,
      new_string: newStr,
    } = obj as {
      path: string;
      old_string: string;
      new_string: string;
    };

    const abs = resolveInsideCwd(ctx.cwd, path);
    if (abs === null)
      return fail(`Cannot edit '${path}': not found or outside the project directory.`);
    if (!ctx.readFiles.has(abs))
      return fail(`You must read '${path}' with read_file before editing it.`);

    try {
      const text = await readFile(abs, "utf8");
      const n = countMatches(text, oldStr);
      if (n === 0)
        return fail(
          `old_string not found in '${path}'. Re-read the file and copy the text exactly.`,
        );
      if (n > 1) {
        return fail(
          `old_string matches ${n} times in '${path}'. Include more surrounding context so it matches exactly once.`,
        );
      }
      const i = text.indexOf(oldStr);
      await writeFile(abs, text.slice(0, i) + newStr + text.slice(i + oldStr.length), "utf8");
      return ok(`Edited '${path}'.`);
    } catch (e) {
      return fail(`Cannot edit '${path}': ${e instanceof Error ? e.message : String(e)}`);
    }
  },
};
