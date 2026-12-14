import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ToolContext } from "../../src/tools/types.js";

export function makeTmp(): string {
  return realpathSync(mkdtempSync(join(tmpdir(), "htcode-")));
}

export function makeCtx(cwd: string): ToolContext {
  return { cwd, readFiles: new Set<string>() };
}
