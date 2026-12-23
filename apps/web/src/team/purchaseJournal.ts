import { receiptWait } from "../network/release";
import {
  erc20Abi,
  isAddressEqual,
  isHash,
  numberToHex,
  zeroHash,
  type Address,
  type Hex,
  type Transaction,
} from "viem";
import type { Account } from "../account";
import {
  conversionCompute,
  purchaseCall,
  type PurchaseTerms,
} from "../network/conversionRoute";
import { client, requireCheck, type Config } from "../network/local";
import { transferDelta } from "../network/swapChecks";
import {
  attemptKey,
  requireIdleWallet,
  encodeAttempt,
  purchaseKey,
} from "../settlement/journal";
import { checkWallet } from "../settlement/transactions";
import { checkMarket, simulatePurchase, type PurchaseQuote } from "./purchase";

const rejectedByUser = 4001;
const unauthorized = 4100;

type Pending = PurchaseTerms & {
  blockNumber: bigint;
  blockHash: Hex;
  nonce: number;
  hash?: Hex;
};

function validOrigin(entry: Pending, config: Config) {
  return (
    typeof entry.blockNumber === "bigint" &&
    entry.blockNumber >= BigInt(config.deploymentBlock) &&
    isHash(entry.blockHash) &&
    entry.blockHash !== zeroHash &&
    Number.isSafeInteger(entry.nonce) &&
    entry.nonce >= 0
  );
}

export function pendingPurchase(
  config: Config,
  buyer: Address,
): Pending | undefined {
  const raw = localStorage.getItem(purchaseKey(config, buyer));
  if (raw === null) return;
  try {
    const entry: Pending = JSON.parse(raw, (_, v) =>
      typeof v === "string" && /^\d{1,78}n$/.test(v)
        ? BigInt(v.slice(0, -1))
        : v,
    );
    if (
      validOrigin(entry, config) &&
      typeof entry.value === "bigint" &&
      typeof entry.floor === "bigint" &&
      typeof entry.deadline === "bigint" &&
      (entry.hash === undefined ||
        (isHash(entry.hash) && entry.hash !== zeroHash))
    ) {
      purchaseCall(entry);
      return entry;
    }
  } catch {
    /* Invalid saved terms must block a second purchase. */
  }
  throw Error(
    "Cannot read the saved purchase. Check wallet history before retrying.",
  );
}

function walletDeclined(error: unknown) {
  return (
    error &&
    typeof error === "object" &&
    "code" in error &&
    (error.code === rejectedByUser || error.code === unauthorized)
  );
}

export async function submitPurchase(
  config: Config,
  account: Account,
  review: PurchaseQuote,
) {
  const { buyer, value, floor, deadline } = review;
  requireCheck(
    !account.local && isAddressEqual(account.address, buyer),
    "Connect the browser wallet receiving Compute.",
  );
  requireCheck(
    config.computePurchases,
    "Purchases are disabled in this sandbox session.",
  );
  const key = purchaseKey(config, buyer);
  const { provider } = account;
  async function send() {
    requireIdleWallet(config, buyer);
    await checkWallet(config, provider, buyer);
    const {
      gas,
      blockNumber: activeBlock,
      blockHash: activeHash,
    } = await simulatePurchase(config, review);
    const [nonce, pending, block, originBlock] = await Promise.all([
      client.getTransactionCount({ address: buyer, blockNumber: activeBlock }),
      client.getTransactionCount({ address: buyer, blockTag: "pending" }),
      provider.request({
        method: "eth_getBlockByNumber",
        params: [numberToHex(activeBlock), false],
      }),
      client.getBlock({ blockNumber: activeBlock }),
    ]);
    requireCheck(
      nonce === pending &&
        block?.hash === activeHash &&
        originBlock.hash === activeHash,
      "Wallet or block changed. Refresh the quote.",
    );
    const entry: Pending = {
      value,
      floor,
      deadline,
      nonce,
      blockNumber: activeBlock,
      blockHash: activeHash,
    };
    const call = purchaseCall(entry);
    localStorage.setItem(key, encodeAttempt(entry));
    try {
      const hash = await provider.request({
        method: "eth_sendTransaction",
        params: [
          {
            ...call,
            value: numberToHex(value),
            from: buyer,
            gas: numberToHex(gas),
            nonce: numberToHex(nonce),
          },
        ],
      });
      if (isHash(hash) && hash !== zeroHash)
        localStorage.setItem(key, encodeAttempt({ ...entry, hash }));
    } catch (error) {
      if (walletDeclined(error)) {
        localStorage.removeItem(key);
        throw Error("Purchase declined in your wallet.");
      }
      // Unknown broadcast status. Keep the request for read-only recovery.
    }
  }
  if (!navigator.locks) return send();
  return navigator.locks.request(
    attemptKey(config, buyer),
    { ifAvailable: true },
    (lock) => {
      requireCheck(lock, "Another wallet request is in progress.");
      return send();
    },
  );
}

function checkPurchaseCall(tx: Transaction, buyer: Address, saved: Pending) {
  const call = purchaseCall(saved);
  requireCheck(
    tx.nonce === saved.nonce &&
      isAddressEqual(tx.from, buyer) &&
      tx.to &&
      isAddressEqual(tx.to, call.to) &&
      tx.value === call.value &&
      tx.input === call.data,
    "Transaction does not match the reviewed purchase.",
  );
}

export async function verifyPurchase(
  config: Config,
  buyer: Address,
  supplied?: string,
) {
  const key = purchaseKey(config, buyer);
  const raw = localStorage.getItem(key);
  const saved = pendingPurchase(config, buyer);
  const hash = saved?.hash ?? supplied;
  requireCheck(
    saved && hash && isHash(hash) && hash !== zeroHash,
    "Enter the transaction hash from your wallet.",
  );
  const receipt = await client.waitForTransactionReceipt({
    hash,
    timeout: 12000,
    ...receiptWait(500),
    checkReplacement: false,
  });
  const [tx, origin, block] = await Promise.all([
    client.getTransaction({ hash }),
    client.getBlock({ blockNumber: saved.blockNumber }),
    client.getBlock({ blockNumber: receipt.blockNumber }),
    checkMarket(config, receipt.blockNumber),
  ]);
  requireCheck(
    origin.hash === saved.blockHash &&
      block.number > saved.blockNumber &&
      receipt.transactionHash === hash &&
      receipt.blockHash === block.hash &&
      block.transactions[receipt.transactionIndex] === hash &&
      tx.hash === hash &&
      tx.blockHash === block.hash,
    "Purchase receipt is not canonical.",
  );
  checkPurchaseCall(tx, buyer, saved);
  let result;
  if (receipt.status === "success") {
    const delivered = transferDelta(receipt.logs, buyer, conversionCompute);
    requireCheck(
      delivered >= saved.floor,
      "Could not verify the minimum Compute credit.",
    );
    const balance = await client.readContract({
      address: conversionCompute,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [buyer],
      blockNumber: block.number,
    });
    result = {
      hash,
      delivered,
      balance,
      value: tx.value,
      gas: receipt.gasUsed * receipt.effectiveGasPrice,
      block: block.number,
    };
  }
  if (localStorage.getItem(key) === raw) localStorage.removeItem(key);
  return result;
}
