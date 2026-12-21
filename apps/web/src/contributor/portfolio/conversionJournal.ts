import {
  isAddressEqual,
  isHash,
  numberToHex,
  zeroHash,
  type Address,
  type Hex,
} from "viem";
import type { Account } from "../../account";
import {
  conversionCall,
  maxConversionShares,
  type ConversionStep,
} from "../../network/conversionRoute";
import { client, requireCheck, type Config } from "../../network/local";
import {
  attemptKey,
  conversionKey,
  encodeAttempt,
  readAttempt,
  redemptionKey,
} from "../../settlement/journal";
import { checkWallet } from "../../settlement/transactions";
import {
  checkConversionFork,
  conversionDelivery,
  type ConversionReview,
} from "./localConversion";

type Request = {
  step: ConversionStep;
  block: bigint;
  blockHash: Hex;
  nonce: number;
  hash?: Hex;
};

const walletRejected = 4001;
const unreadable = "Saved conversion could not be read. Check wallet activity.";

function validShares(shares: unknown) {
  return (
    typeof shares === "bigint" && shares > 0n && shares <= maxConversionShares
  );
}

function validExpiry(expires: number) {
  return Number.isSafeInteger(expires) && expires > 0 && expires < 2 ** 48;
}

function validStep(step: ConversionStep) {
  switch (step.kind) {
    case "revoke":
      return step.shares === 0n;
    case "revokeGrant":
      return step.shares === 0n && step.expires === 0;
    case "approve":
      return validShares(step.shares);
    case "grant":
      return validShares(step.shares) && validExpiry(step.expires);
    case "swap":
      return (
        validShares(step.shares) &&
        validExpiry(step.expires) &&
        typeof step.floor === "bigint" &&
        step.floor > 0n
      );
    default:
      return false;
  }
}

export function pendingConversion(
  config: Config,
  holder: Address,
): Request | undefined {
  const raw = localStorage.getItem(conversionKey(config, holder));
  if (!raw) return;
  let entry: Request;
  try {
    entry = JSON.parse(raw, (_, value) =>
      typeof value === "string" && /^\d{1,78}n$/.test(value)
        ? BigInt(value.slice(0, -1))
        : value,
    ) as Request;
  } catch {
    throw Error(unreadable);
  }
  requireCheck(
    entry?.step &&
      validStep(entry.step) &&
      typeof entry.block === "bigint" &&
      entry.block >= BigInt(config.deploymentBlock) &&
      isHash(entry.blockHash) &&
      entry.blockHash !== zeroHash &&
      Number.isSafeInteger(entry.nonce) &&
      entry.nonce >= 0 &&
      (entry.hash === undefined ||
        (isHash(entry.hash) && entry.hash !== zeroHash)),
    unreadable,
  );
  return entry;
}

export async function submitConversion(
  config: Config,
  account: Account,
  holder: Address,
  review: ConversionReview,
) {
  requireCheck(
    !account.local && isAddressEqual(account.address, holder),
    "Connect the browser wallet holding this Compute.",
  );
  const provider = account.provider;
  const key = conversionKey(config, holder);
  async function send() {
    requireCheck(
      !localStorage.getItem(key) &&
        !readAttempt(config, holder) &&
        !localStorage.getItem(redemptionKey(config, holder)),
      "Check the earlier wallet request before signing.",
    );
    const { step, state, gas } = review;
    const { block, hash: blockHash } = state;
    await checkWallet(config, provider, holder);
    const [head, walletBlock, nonce, pending] = await Promise.all([
      client.getBlock(),
      provider.request({
        method: "eth_getBlockByNumber",
        params: [numberToHex(block), false],
      }),
      client.getTransactionCount({ address: holder, blockNumber: block }),
      client.getTransactionCount({ address: holder, blockTag: "pending" }),
    ]);
    requireCheck(
      head.hash === blockHash &&
        walletBlock?.hash === blockHash &&
        pending === nonce,
      "Local block or wallet nonce changed. Review again.",
    );
    const entry: Request = { step, block, blockHash, nonce };
    localStorage.setItem(key, encodeAttempt(entry));
    try {
      const hash = await provider.request({
        method: "eth_sendTransaction",
        params: [
          {
            from: holder,
            ...conversionCall(step),
            nonce: numberToHex(nonce),
            gas: numberToHex(gas + gas / 5n),
          },
        ],
      });
      if (typeof hash === "string" && isHash(hash) && hash !== zeroHash)
        localStorage.setItem(key, encodeAttempt({ ...entry, hash }));
    } catch (error) {
      if (
        typeof error === "object" &&
        error &&
        "code" in error &&
        error.code === walletRejected
      ) {
        localStorage.removeItem(key);
        throw Error("Wallet request declined. Check remaining allowances.");
      }
    }
  }
  if (!navigator.locks) return send();
  return navigator.locks.request(
    attemptKey(config, holder),
    { ifAvailable: true },
    (lock) => {
      requireCheck(lock, "Another wallet request is in progress.");
      return send();
    },
  );
}

export async function verifyConversion(
  config: Config,
  holder: Address,
  supplied?: Hex,
) {
  const saved = pendingConversion(config, holder);
  const key = conversionKey(config, holder);
  const raw = localStorage.getItem(key);
  const hash = saved?.hash ?? supplied;
  if (!saved || !hash) return;
  const [receipt, tx, start] = await Promise.all([
    client.waitForTransactionReceipt({
      hash,
      timeout: 8000,
      checkReplacement: false,
    }),
    client.getTransaction({ hash }),
    client.getBlock({ blockNumber: saved.block }),
  ]);
  const call = conversionCall(saved.step);
  const matchesCall =
    tx.to &&
    isAddressEqual(tx.to, call.to) &&
    isAddressEqual(tx.from, holder) &&
    tx.input === call.data &&
    tx.value === 0n;
  const matchesOrigin =
    tx.nonce === saved.nonce &&
    receipt.blockNumber > saved.block &&
    start.hash === saved.blockHash;
  requireCheck(
    matchesCall && matchesOrigin,
    "Transaction does not match the saved conversion request.",
  );
  requireCheck(
    tx.hash === hash &&
      receipt.transactionHash === hash &&
      tx.blockHash === receipt.blockHash,
    "Conversion transaction and receipt do not match.",
  );
  await checkConversionFork(config, receipt.blockNumber);
  const canonical = await client.getBlock({ blockNumber: receipt.blockNumber });
  requireCheck(
    canonical.hash === receipt.blockHash,
    "Conversion receipt is not canonical.",
  );
  const delivered =
    receipt.status === "success" && saved.step.kind === "swap"
      ? conversionDelivery(receipt, holder, saved.step.shares, saved.step.floor)
      : undefined;
  if (localStorage.getItem(key) === raw) localStorage.removeItem(key);
  return { hash, delivered, status: receipt.status };
}
