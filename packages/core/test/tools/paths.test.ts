import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveInsideCwd } from "../../src/tools/paths.js";
import { makeTmp } from "./helpers.js";

describe("resolveInsideCwd", () => {
  it("returns a path inside cwd for a relative file", () => {
    const cwd = makeTmp();
    writeFileSync(join(cwd, "a.txt"), "x");
    expect(resolveInsideCwd(cwd, "a.txt")).toBe(join(cwd, "a.txt"));
  });

  it("returns null for parent traversal and absolute outside paths", () => {
    const cwd = makeTmp();
    expect(resolveInsideCwd(cwd, "../x")).toBeNull();
    expect(resolveInsideCwd(cwd, "/etc/passwd")).toBeNull();
  });

  it("returns null for a symlink pointing outside cwd", () => {
    const cwd = makeTmp();
    const outside = makeTmp();
    writeFileSync(join(outside, "secret.txt"), "s");
    symlinkSync(join(outside, "secret.txt"), join(cwd, "link.txt"));
    mkdirSync(join(cwd, "d"));
    expect(resolveInsideCwd(cwd, "link.txt")).toBeNull();
  });

  it("returns cwd itself for '.'", () => {
    const cwd = makeTmp();
    expect(resolveInsideCwd(cwd, ".")).toBe(cwd);
  });
});
