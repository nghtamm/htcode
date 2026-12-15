import { realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";

/** Path of `real` relative to `realCwd`, or null when it is outside. Both must be real paths. */
export function relativeInside(realCwd: string, real: string): string | null {
  const rel = relative(realCwd, real);
  if (rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel)) return null;
  return rel;
}

/**
 * Resolves `p` against `cwd` and follows symlinks. Returns the real absolute
 * path, or null when it escapes `cwd` (or does not exist).
 */
export function resolveInsideCwd(cwd: string, p: string): string | null {
  try {
    const realCwd = realpathSync(cwd);
    const real = realpathSync(resolve(realCwd, p));
    return relativeInside(realCwd, real) === null ? null : real;
  } catch {
    return null;
  }
}
