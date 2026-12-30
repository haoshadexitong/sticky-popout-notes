import * as fs from "node:fs";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const TESTS_DIR = path.join(ROOT_DIR, "tests");

const testFiles = fs
  .readdirSync(TESTS_DIR)
  .filter((name) => name.endsWith(".test.mjs"))
  .sort()
  .map((name) => path.join(TESTS_DIR, name));

if (testFiles.length === 0) {
  console.error("No *.test.mjs files found under tests/");
  process.exit(1);
}

const result = spawnSync(process.execPath, ["--test", ...testFiles], {
  cwd: ROOT_DIR,
  stdio: "inherit"
});

process.exit(result.status ?? 1);
