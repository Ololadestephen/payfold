import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const cwd = new URL("../../../contracts/", import.meta.url);
execFileSync("bash", ["test/artifact_test.sh"], { cwd, stdio: "inherit" });
const abi = execFileSync(
  "forge",
  ["inspect", "--offline", "Payfold", "abi", "--json"],
  { cwd, encoding: "utf8" },
);
// Avoid resetting an active wallet review when tests regenerate the same ABI.
const path = new URL("../src/abi.ts", import.meta.url);
const source = `export const abi = ${abi.trim()} as const;\n`;
if (!existsSync(path) || readFileSync(path, "utf8") !== source) {
  writeFileSync(path, source);
}
