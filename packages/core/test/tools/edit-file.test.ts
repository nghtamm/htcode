import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { editFileTool } from "../../src/tools/edit-file.js";
import { readFileTool } from "../../src/tools/read-file.js";
import { makeCtx, makeTmp } from "./helpers.js";

function setup(content: string) {
  const cwd = makeTmp();
  const file = join(cwd, "f.txt");
  writeFileSync(file, content);
  return { cwd, file, ctx: makeCtx(cwd) };
}

describe("edit_file", () => {
  it("refuses to edit a file that was not read first", async () => {
    const { file, ctx } = setup("hello");
    const r = await editFileTool.execute(
      { path: "f.txt", old_string: "hello", new_string: "bye" },
      ctx,
    );
    expect(r.isError).toBe(true);
    expect(readFileSync(file, "utf8")).toBe("hello");
  });

  it("errors when old_string is not found", async () => {
    const { file, ctx } = setup("hello");
    await readFileTool.execute({ path: "f.txt" }, ctx);
    const r = await editFileTool.execute(
      { path: "f.txt", old_string: "zzz", new_string: "y" },
      ctx,
    );
    expect(r.isError).toBe(true);
    expect(readFileSync(file, "utf8")).toBe("hello");
  });

  it("errors with the match count when old_string appears twice", async () => {
    const { file, ctx } = setup("a a");
    await readFileTool.execute({ path: "f.txt" }, ctx);
    const r = await editFileTool.execute({ path: "f.txt", old_string: "a", new_string: "b" }, ctx);
    expect(r.isError).toBe(true);
    expect(r.content).toContain("2");
    expect(readFileSync(file, "utf8")).toBe("a a");
  });

  it("replaces a unique match", async () => {
    const { file, ctx } = setup("hello world");
    await readFileTool.execute({ path: "f.txt" }, ctx);
    const r = await editFileTool.execute(
      { path: "f.txt", old_string: "world", new_string: "$& there" },
      ctx,
    );
    expect(r.isError).toBe(false);
    expect(readFileSync(file, "utf8")).toBe("hello $& there");
  });

  it("reports bad input without throwing", async () => {
    const ctx = makeCtx(makeTmp());
    const r1 = await editFileTool.execute({ old_string: "a", new_string: "b" }, ctx);
    expect(r1.isError).toBe(true);
    expect(r1.content).toContain("path");
    const r2 = await editFileTool.execute({ path: "f", old_string: 1, new_string: "b" }, ctx);
    expect(r2.isError).toBe(true);
    expect(r2.content).toContain("old_string");
    const r3 = await editFileTool.execute({ path: "f", old_string: "", new_string: "b" }, ctx);
    expect(r3.isError).toBe(true);
  });

  it("counts overlapping matches", async () => {
    const { file, ctx } = setup("aaa");
    await readFileTool.execute({ path: "f.txt" }, ctx);
    const r = await editFileTool.execute(
      { path: "f.txt", old_string: "aa", new_string: "ab" },
      ctx,
    );
    expect(r.isError).toBe(true);
    expect(r.content).toContain("2 times");
    expect(readFileSync(file, "utf8")).toBe("aaa");
  });
});
