import { killAllBashGroups } from "./tools/bash.js";

/**
 * bash children run in their own process group, so a terminal signal reaches only node:
 * kill the groups, then exit with the conventional code.
 */
export function exitOnSignals(): void {
  for (const [signal, code] of [
    ["SIGINT", 130],
    ["SIGTERM", 143],
    ["SIGHUP", 129],
  ] as const) {
    process.on(signal, () => {
      killAllBashGroups();
      process.exit(code);
    });
  }
}
