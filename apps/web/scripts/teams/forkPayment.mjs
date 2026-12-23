import {
  encodeFunctionData,
  isHash,
  zeroHash,
  erc20Abi,
  isAddressEqual,
  parseEventLogs,
} from "viem";
import { compute } from "../../src/lending/market.ts";
import { amount } from "../../src/amounts.ts";
import { requireTeam } from "./identity.mjs";

export function forkPayments(node, session) {
  async function head(scope) {
    const { config } = await session();
    requireTeam(
      config.deploymentBlockHash === scope,
      "Local fork changed. Reload Payfold.",
    );
    return node.getBlockNumber({ cacheTime: 0 });
  }
  async function verify(scope, draft, hash) {
    await head(scope);
    return verifyTransfer(node, draft, hash);
  }
  return { head, verify };
}
export async function verifyTransfer(node, draft, hash) {
  const [tx, receipt] = await Promise.all([
    node.getTransaction({ hash }),
    node.getTransactionReceipt({ hash }),
  ]);
  const block = await node.getBlock({ blockNumber: receipt.blockNumber });
  const value = amount(draft.shares);
  const transfers = parseEventLogs({
    abi: erc20Abi,
    eventName: "Transfer",
    logs: receipt.logs.filter((log) => isAddressEqual(log.address, compute)),
  });
  const delivery = transfers[0]?.args;
  requireTeam(
    isHash(block.hash) &&
      block.hash !== zeroHash &&
      block.number === receipt.blockNumber &&
      receipt.status === "success" &&
      receipt.transactionHash === hash &&
      tx.hash === hash &&
      receipt.blockNumber > BigInt(draft.head) &&
      receipt.blockHash === block.hash &&
      tx.blockHash === block.hash &&
      tx.to &&
      isAddressEqual(tx.to, compute) &&
      isAddressEqual(tx.from, draft.payer) &&
      tx.value === 0n &&
      tx.input ===
        encodeFunctionData({
          abi: erc20Abi,
          functionName: "transfer",
          args: [draft.recipient, value],
        }) &&
      transfers.length === 1 &&
      delivery.value === value &&
      isAddressEqual(delivery.from, draft.payer) &&
      isAddressEqual(delivery.to, draft.recipient),
    "This transaction doesn’t match the prepared payment. Check Activity before doing anything else.",
  );
  return { hash: block.hash, blockNumber: receipt.blockNumber };
}
