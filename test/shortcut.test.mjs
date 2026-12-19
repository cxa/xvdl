import assert from "node:assert/strict";
import { stat } from "node:fs/promises";
import test from "node:test";

const shortcutUrl = new URL("../shortcuts/XVDL.shortcut", import.meta.url);

test("signed XVDL shortcut artifact exists and is non-empty", async () => {
  const info = await stat(shortcutUrl);
  assert.ok(info.isFile(), "shortcuts/XVDL.shortcut must be a regular file");
  assert.ok(info.size > 10_000, `shortcuts/XVDL.shortcut looks unexpectedly small: ${info.size} bytes`);
});
