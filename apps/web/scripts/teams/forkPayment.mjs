import {
  encodeFunctionData,
  isHash,
  zeroHash,
  erc20Abi,
  isAddressEqual,
  parseEventLogs,
} from "viem";
import { abi } from "../../src/abi.ts";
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
    const { config } = await session();
    requireTeam(
      config.deploymentBlockHash === scope,
      "Local fork changed. Reload Payfold.",
    );
    return verifyTransfer(node, draft, hash, config.address);
  }
  async function hasActivity(wallet) {
    try {
      return (await node.getTransactionCount({ address: wallet })) > 0;
    } catch {
      return false;
    }
  }
  return { head, verify, hasActivity };
}
function expectedGiftWei(draft) {
  const raw = draft.nativeGift;
  if (raw === undefined || raw === null) return undefined;
  if (raw === "" || raw === "0") return 0n;
  return amount(raw, 18);
}
export async function verifyTransfer(node, draft, hash, payfoldAddress) {
  const [tx, receipt] = await Promise.all([
    node.getTransaction({ hash }),
    node.getTransactionReceipt({ hash }),
  ]);
  const block = await node.getBlock({ blockNumber: receipt.blockNumber });
  const value = amount(draft.shares);
  const expectedGift = expectedGiftWei(draft);
  const transfers = parseEventLogs({
    abi: erc20Abi,
    eventName: "Transfer",
    logs: receipt.logs.filter((log) => isAddressEqual(log.address, compute)),
  });
  const delivery = transfers[0]?.args;
  const baseValid =
    isHash(block.hash) &&
    block.hash !== zeroHash &&
    block.number === receipt.blockNumber &&
    receipt.status === "success" &&
    receipt.transactionHash === hash &&
    tx.hash === hash &&
    receipt.blockNumber > BigInt(draft.head) &&
    receipt.blockHash === block.hash &&
    tx.blockHash === block.hash &&
    !!tx.to &&
    isAddressEqual(tx.from, draft.payer) &&
    transfers.length === 1 &&
    delivery.value === value &&
    isAddressEqual(delivery.from, draft.payer) &&
    isAddressEqual(delivery.to, draft.recipient);

  const isPlainTransfer =
    (expectedGift === undefined || expectedGift === 0n) &&
    !!tx.to &&
    isAddressEqual(tx.to, compute) &&
    tx.value === 0n &&
    tx.input ===
      encodeFunctionData({
        abi: erc20Abi,
        functionName: "transfer",
        args: [draft.recipient, value],
      });

  const contractGift = expectedGift ?? tx.value;
  let isContractPayment = false;
  if (
    payfoldAddress &&
    !!tx.to &&
    isAddressEqual(tx.to, payfoldAddress) &&
    contractGift >= 0n &&
    tx.value === contractGift &&
    tx.input ===
      encodeFunctionData({
        abi,
        functionName: "sendCompute",
        args: [draft.recipient, value, contractGift],
      })
  ) {
    const directEvents = parseEventLogs({
      abi,
      eventName: "DirectPayment",
      logs: receipt.logs.filter((log) =>
        isAddressEqual(log.address, payfoldAddress),
      ),
    });
    const ev = directEvents[0]?.args;
    isContractPayment =
      directEvents.length === 1 &&
      isAddressEqual(ev.sender, draft.payer) &&
      isAddressEqual(ev.recipient, draft.recipient) &&
      ev.shares === value &&
      ev.nativeGift === contractGift;
  }

  requireTeam(
    baseValid && (isPlainTransfer || isContractPayment),
    "This transaction doesn’t match the prepared payment. Check Activity before doing anything else.",
  );
  return {
    hash: block.hash,
    blockNumber: receipt.blockNumber,
    nativeGift: isContractPayment ? contractGift : 0n,
  };
}
