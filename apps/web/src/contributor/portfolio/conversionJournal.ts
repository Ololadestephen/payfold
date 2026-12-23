import { receiptWait } from "../../network/release";
import {
  createClient,
  http,
  isAddressEqual,
  isHash,
  numberToHex,
  rpcSchema,
  TransactionNotFoundError,
  zeroHash,
  type Address,
  type Hex,
  type Transaction,
} from "viem";
import type { Account } from "../../account";
import {
  conversionCall,
  maxConversionShares,
  type ConversionStep,
} from "../../network/conversionRoute";
import {
  client,
  LOCAL_RPC_URL,
  requireCheck,
  type Config,
} from "../../network/local";
import {
  attemptKey,
  requireIdleWallet,
  conversionKey,
  encodeAttempt,
} from "../../settlement/journal";
import { checkWallet } from "../../settlement/transactions";
import {
  checkConversionFork,
  conversionDelivery,
  conversionStateAt,
  simulateConversionStep,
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
const mismatch = "Transaction does not match the saved conversion request.";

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
    requireIdleWallet(config, holder);
    const { step, state, gas } = review;
    const { block, hash: blockHash } = state;
    await checkWallet(config, provider, holder);
    const [head, reviewedNonce, pending] = await Promise.all([
      client.getBlock(),
      client.getTransactionCount({ address: holder, blockNumber: block }),
      client.getTransactionCount({ address: holder, blockTag: "pending" }),
    ]);
    requireCheck(
      isHash(head.hash) &&
        head.hash !== zeroHash &&
        head.number >= block &&
        pending === reviewedNonce,
      "The block or wallet nonce changed. Review the swap again.",
    );
    let activeBlock = block;
    let activeBlockHash = blockHash;
    let activeGas = gas;
    if (head.hash !== blockHash) {
      const [freshState, currentNonce] = await Promise.all([
        conversionStateAt(config, holder, head),
        client.getTransactionCount({
          address: holder,
          blockNumber: head.number,
        }),
      ]);
      requireCheck(
        currentNonce === reviewedNonce &&
          freshState.allowed === state.allowed &&
          freshState.granted === state.granted &&
          freshState.expiry === state.expiry &&
          step.shares <= freshState.balance,
        "Balance, approval, or wallet nonce changed. Review again.",
      );
      if ("expires" in step && step.expires > 0) {
        requireCheck(
          BigInt(step.expires) > freshState.timestamp + 30n,
          "Approval or swap window is expiring. Review again.",
        );
      }
      activeGas = await simulateConversionStep(holder, freshState, step);
      activeBlock = head.number;
      activeBlockHash = head.hash;
    }
    const [walletBlock, originBlock] = await Promise.all([
      provider.request({
        method: "eth_getBlockByNumber",
        params: [numberToHex(activeBlock), false],
      }),
      client.getBlock({ blockNumber: activeBlock }),
    ]);
    requireCheck(
      walletBlock?.hash === activeBlockHash &&
        originBlock.hash === activeBlockHash,
      "The block or wallet nonce changed. Review the swap again.",
    );
    const entry: Request = {
      step,
      block: activeBlock,
      blockHash: activeBlockHash,
      nonce: reviewedNonce,
    };
    localStorage.setItem(key, encodeAttempt(entry));
    try {
      const hash = await provider.request({
        method: "eth_sendTransaction",
        params: [
          {
            from: holder,
            ...conversionCall(step),
            nonce: numberToHex(reviewedNonce),
            gas: numberToHex(activeGas + activeGas / 5n),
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
  const tx = await client.getTransaction({ hash });
  requireCheck(matchesConversion(tx, hash, holder, saved), mismatch);
  const gap = await queuedNonceGap(tx, holder);
  if (gap) return { hash, status: "queued" as const, ...gap };
  const [receipt, start] = await Promise.all([
    client.waitForTransactionReceipt({
      hash,
      timeout: 8000,
      ...receiptWait(),
      checkReplacement: false,
    }),
    client.getBlock({ blockNumber: saved.block }),
  ]);
  requireCheck(
    tx.nonce === saved.nonce &&
      receipt.blockNumber > saved.block &&
      start.hash === saved.blockHash,
    mismatch,
  );
  const mined = tx.blockHash ? tx : await client.getTransaction({ hash });
  requireCheck(
    receipt.transactionHash === hash && mined.blockHash === receipt.blockHash,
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

function matchesConversion(
  tx: Transaction,
  hash: Hex,
  holder: Address,
  saved: Request,
) {
  const call = conversionCall(saved.step);
  return (
    tx.hash === hash &&
    tx.to &&
    isAddressEqual(tx.to, call.to) &&
    isAddressEqual(tx.from, holder) &&
    tx.input === call.data &&
    tx.value === 0n
  );
}

async function queuedNonceGap(tx: Transaction, holder: Address) {
  if (tx.blockNumber !== null) return;
  const next = await client.getTransactionCount({
    address: holder,
    blockTag: "pending",
  });
  if (tx.nonce > next) return { nextNonce: next, signedNonce: tx.nonce };
}

type PoolSection = Record<string, Record<string, { hash: Hex }>>;

export async function discardQueuedConversion(
  config: Config,
  holder: Address,
  hash: Hex,
) {
  const key = conversionKey(config, holder);
  async function discard() {
    const saved = pendingConversion(config, holder);
    const raw = localStorage.getItem(key);
    requireCheck(saved && (!saved.hash || saved.hash === hash), mismatch);
    const [version, head, origin, tx] = await Promise.all([
      client.request({ method: "web3_clientVersion" }),
      client.getBlock(),
      client.getBlock({ blockNumber: saved.block }),
      client.getTransaction({ hash }),
    ]);
    await checkConversionFork(config, head.number);
    requireCheck(
      /^anvil\//i.test(version) && origin.hash === saved.blockHash,
      "Select the original local Anvil session.",
    );
    requireCheck(matchesConversion(tx, hash, holder, saved), mismatch);
    requireCheck(
      await queuedNonceGap(tx, holder),
      "This request is no longer queued behind a nonce gap. Check confirmation.",
    );
    const anvil = createClient({
      rpcSchema: rpcSchema<
        [
          {
            Method: "txpool_content";
            Parameters: undefined;
            ReturnType: { pending: PoolSection; queued: PoolSection };
          },
          {
            Method: "anvil_removePoolTransactions";
            Parameters: [Address];
            ReturnType: null;
          },
        ]
      >(),
      transport: http(LOCAL_RPC_URL, {
        retryCount: 0,
        fetchOptions: { redirect: "error" },
      }),
    });
    // Anvil 1.5.1's drop-by-hash skips future-nonce transactions.
    const pool = await anvil.request({ method: "txpool_content" });
    const pending = [pool.pending, pool.queued].flatMap((section) =>
      Object.entries(section)
        .filter(([sender]) => sender.toLowerCase() === holder.toLowerCase())
        .flatMap(([, transactions]) => Object.values(transactions)),
    );
    requireCheck(
      pending.length === 1 && pending[0].hash === hash,
      "This wallet has other local transactions in Anvil. Check wallet activity before discarding.",
    );
    await anvil.request({
      method: "anvil_removePoolTransactions",
      params: [holder],
    });
    try {
      await client.getTransaction({ hash });
    } catch (error) {
      if (error instanceof TransactionNotFoundError) {
        if (localStorage.getItem(key) === raw) localStorage.removeItem(key);
        return;
      }
      throw error;
    }
    throw Error("Anvil still has this transaction. Check confirmation.");
  }
  if (!navigator.locks) return discard();
  return navigator.locks.request(
    attemptKey(config, holder),
    { ifAvailable: true },
    (lock) => {
      requireCheck(lock, "Another wallet request is in progress.");
      return discard();
    },
  );
}
