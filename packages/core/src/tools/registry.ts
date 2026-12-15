import type { ToolDefinition } from "@htcode/providers";
import { bashTool } from "./bash.js";
import { editFileTool } from "./edit-file.js";
import { globTool } from "./glob.js";
import { grepTool } from "./grep.js";
import { listFilesTool } from "./list-files.js";
import { readFileTool } from "./read-file.js";
import type { Tool } from "./types.js";

export function createToolRegistry(tools: Tool[]): {
  definitions: ToolDefinition[];
  get(name: string): Tool | undefined;
} {
  const byName = new Map(tools.map((t) => [t.definition.name, t]));
  return {
    definitions: tools.map((t) => t.definition),
    get: (name) => byName.get(name),
  };
}

export function defaultTools(): Tool[] {
  return [readFileTool, listFilesTool, globTool, grepTool, editFileTool, bashTool];
}
