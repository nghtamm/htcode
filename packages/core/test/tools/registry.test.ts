import { describe, expect, it } from "vitest";
import { createToolRegistry, defaultTools } from "../../src/tools/registry.js";

describe("registry", () => {
  it("lists the six default tools in a fixed order", () => {
    const reg = createToolRegistry(defaultTools());
    expect(reg.definitions.map((d) => d.name)).toEqual([
      "read_file",
      "list_files",
      "glob",
      "grep",
      "edit_file",
      "bash",
    ]);
    expect(reg.get("read_file")?.definition.name).toBe("read_file");
  });

  it("returns undefined for unknown tools", () => {
    expect(createToolRegistry(defaultTools()).get("nope")).toBeUndefined();
  });
});
