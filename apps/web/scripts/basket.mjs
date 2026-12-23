import assert from "node:assert/strict";
import {
  encodeFunctionData,
  parseAbi,
  keccak256,
  formatUnits,
  numberToHex,
} from "viem";
import { pinHash } from "../src/lending/market.ts";
import { settlementHash } from "../src/network/settlement.ts";

// Synthetic micro-USDC per whole token in Compute's on-chain order.
const inputs = [134400000n, 138800000n, 150700000n, 771000000n];
const abi = parseAbi([
  "function setLocalPrices(uint64 timestamp,uint64[4] prices)",
  "function price() view returns (uint256)",
]);

export async function publishBasket(local, address, reporter, send) {
  assert.equal(await local.getChainId(), 31337);
  const meta = await local.request({ method: "anvil_metadata" });
  assert.equal(meta.forkedNetwork?.forkBlockHash, pinHash);
  assert.equal(keccak256(await local.getCode({ address })), settlementHash);
  const { timestamp } = await local.getBlock();
  const data = encodeFunctionData({
    abi,
    functionName: "setLocalPrices",
    args: [timestamp, inputs],
  });
  await send(reporter, data, address);
  const price = await local.readContract({
    address,
    abi,
    functionName: "price",
  });
  assert(price > 0n);
  console.log("Simulated basket USDC per Compute", formatUnits(price, 24));
}

if (import.meta.main) {
  const { node, lendingSession } = await import("./lending-wallet.mjs");
  const { config, instance } = await lendingSession();
  assert.equal(
    config.address,
    config.lendingOracle,
    "Start a fresh --lending fork.",
  );
  await publishBasket(
    node,
    config.address,
    config.recipient,
    async (from, data, to) => {
      const gas = await node.estimateGas({ account: from, to, data });
      assert.equal((await node.getMetadata()).instanceId, instance);
      const hash = await node.request({
        method: "eth_sendTransaction",
        params: [{ from, data, to, gas: numberToHex((gas * 12n) / 10n) }],
      });
      const receipt = await node.waitForTransactionReceipt({
        hash,
        timeout: 30000,
      });
      assert.equal(receipt.status, "success");
      console.log("Local basket update", hash);
    },
  );
}
