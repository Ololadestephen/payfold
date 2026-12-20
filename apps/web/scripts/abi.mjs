import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const cwd = new URL("../../../contracts/", import.meta.url);
execFileSync("bash", ["test/artifact_test.sh"], { cwd, stdio: "inherit" });
const abi = execFileSync(
  "forge",
  ["inspect", "--offline", "SplitSettlementV1", "abi", "--json"],
  { cwd, encoding: "utf8" },
);
writeFileSync(
  new URL("../src/abi.ts", import.meta.url),
  `export const abi = ${abi.trim()} as const;\n`,
);
