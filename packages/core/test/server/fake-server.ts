// A server for end-to-end tests: the real stdio server and tools, a scripted model. It never
// reads .env and never imports the Anthropic provider. Env: HTCODE_FAKE_SCENARIO, HTCODE_FAKE_MARKER
// (a unique string for a command, so a test can look for leftovers), HTCODE_FAKE_PIDFILE.
import "../../src/server/console-to-stderr.js";
import { writeFileSync } from "node:fs";
import { runStdioServer } from "../../src/server/stdio.js";
import { exitOnSignals } from "../../src/signals.js";
import { fakeMessage, providerFrom, text, toolUse } from "../agent/helpers.js";

const scenario = process.env.HTCODE_FAKE_SCENARIO ?? "fix";
const marker = process.env.HTCODE_FAKE_MARKER ?? "none";
if (process.env.HTCODE_FAKE_PIDFILE)
  writeFileSync(process.env.HTCODE_FAKE_PIDFILE, `${process.pid}`);

if (scenario === "crash") {
  console.error("fake server: crashing on purpose");
  process.exit(3);
}

if (scenario === "die-on-turn") {
  process.stdin.on("data", (c) => {
    if (String(c).includes('"turn/start"')) process.exit(3);
  });
}

let requests = 0;
const provider = providerFrom(async (req) => {
  const n = requests++;
  if (scenario === "two") {
    if (n === 0) return fakeMessage([text("first answer")], "end_turn");
    const sawFirst = JSON.stringify(req.messages).includes("alpha-one");
    return fakeMessage(
      [
        text(
          sawFirst ? "second answer saw the first prompt" : "second answer lost the first prompt",
        ),
      ],
      "end_turn",
    );
  }
  if (scenario === "sleep") {
    if (n > 0) return fakeMessage([text("after the sleep")], "end_turn");
    const command = `sleep 300 # ${marker}`;
    return fakeMessage([toolUse("t1", "bash", { command })], "tool_use");
  }
  if (scenario === "long-bash") {
    if (n > 0) return fakeMessage([text("after the long command")], "end_turn");
    // A newline, a DEL and a right-to-left override: none of them may reach the terminal raw.
    const command = `echo ${"x".repeat(300)}\n\u007f\u202e echo ${marker}`;
    return fakeMessage([toolUse("t1", "bash", { command })], "tool_use");
  }
  // "fix": read, edit, run the tests, then answer
  const steps = [
    fakeMessage(
      [text("Reading. "), toolUse("t1", "read_file", { path: "src/sum.js" })],
      "tool_use",
    ),
    fakeMessage(
      [
        toolUse("t2", "edit_file", {
          path: "src/sum.js",
          old_string: "return a - b;",
          new_string: "return a + b;",
        }),
      ],
      "tool_use",
    ),
    fakeMessage([toolUse("t3", "bash", { command: "npm test" })], "tool_use"),
    fakeMessage([text("Fixed it.")], "end_turn"),
  ];
  return steps[n] ?? fakeMessage([text("Done.")], "end_turn");
});

exitOnSignals();
await runStdioServer({ provider, stdin: process.stdin, stdout: process.stdout });
process.exit(0);
