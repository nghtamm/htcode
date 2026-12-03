import { expect, test } from "vitest";
import * as core from "../src/index.js";

test("core module loads", () => {
  expect(core).toBeDefined();
});
