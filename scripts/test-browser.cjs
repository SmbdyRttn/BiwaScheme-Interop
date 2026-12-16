const { spawnSync } = require("node:child_process");
const result = spawnSync(process.execPath, ["--test", "tests/browser.test.cjs"], {
  stdio: "inherit",
  env: { ...process.env, TEST_BROWSER: "1" }
});
if (result.error) throw result.error;
process.exitCode = result.status === null ? 1 : result.status;
