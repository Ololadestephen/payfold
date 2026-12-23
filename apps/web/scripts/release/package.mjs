import { build } from "vite";
import { rolldown } from "rolldown";
import { mkdtemp, copyFile, writeFile, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { settlementHash } from "../../src/network/settlement.ts";
import { mainnetPayments } from "../hosted/mainnetPayments.mjs";

export function settings(env) {
  const release = {
    PAYFOLD_ORIGIN: "https://payfold.heclab.xyz",
    PAYFOLD_RUNTIME_HASH: settlementHash,
  };
  for (const name of [
    "PRIVY_APP_ID",
    "PAYFOLD_ADDRESS",
    "PAYFOLD_BLOCK",
    "PAYFOLD_BLOCK_HASH",
    "PAYFOLD_MAX_GAS_PRICE_WEI",
    "PAYFOLD_MAX_FEE_WEI",
  ]) {
    const value = env["VITE_" + name];
    if (!value || value !== value.trim())
      throw Error("Missing or invalid VITE_" + name);
    release[name] = value;
  }
  if (
    !/^[a-z0-9-]+$/i.test(release.PRIVY_APP_ID) ||
    ![release.PAYFOLD_MAX_FEE_WEI, release.PAYFOLD_MAX_GAS_PRICE_WEI].every(
      (n) => /^[1-9]\d{0,30}$/.test(n),
    )
  )
    throw Error("Invalid app or fee settings");
  mainnetPayments(release);
  return release;
}

async function assemble(release, target) {
  await build({ mode: "mainnet", build: { outDir: resolve(target, "site") } });
  const server = await rolldown({
    input: "scripts/hosted/mainnet.mjs",
    platform: "node",
  });
  try {
    await server.write({
      file: target + "/server.mjs",
      format: "esm",
      codeSplitting: false,
    });
  } finally {
    await server.close();
  }
  await writeFile(target + "/release.json", JSON.stringify(release));
  await copyFile("scripts/hosted/fly.toml", target + "/fly.toml");
  for (const name of ["Dockerfile", "recovery.mjs"])
    await copyFile("scripts/release/" + name, target + "/" + name);
}
if (import.meta.main) {
  const check = process.argv[2] === "--check";
  if (check)
    Object.assign(process.env, {
      VITE_PRIVY_APP_ID: "offline-review",
      VITE_PAYFOLD_ADDRESS: "0x" + "12".repeat(20),
      VITE_PAYFOLD_BLOCK: "1",
      VITE_PAYFOLD_BLOCK_HASH: "0x" + "34".repeat(32),
      VITE_PAYFOLD_MAX_GAS_PRICE_WEI: "1",
      VITE_PAYFOLD_MAX_FEE_WEI: "1",
    });
  const release = settings(process.env);
  if (!check) await mainnetPayments(release).head(release.PAYFOLD_BLOCK_HASH);
  const target = await mkdtemp(resolve("node_modules/.payfold-release-"));
  let keep = false;
  try {
    await assemble(release, target);
    keep = !check;
    console.log(
      check
        ? "Offline packaging check passed with synthetic metadata."
        : "Verified release directory " + target,
    );
  } finally {
    if (!keep) await rm(target, { recursive: true, force: true });
  }
}
