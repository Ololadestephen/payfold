import {
  createPublicClient,
  numberToHex,
  isHash,
  zeroHash,
  type Hex,
  type Address,
} from "viem";
import { readTransport } from "./readTransport";
import endpoints from "./montra-endpoints.json";
export const MAINNET = import.meta.env.MODE === "mainnet";
const ELYSIUM_CHAIN_ID = 99901;
const MAINNET_RECEIPT_TIMEOUT_MS = 120000;
const MAINNET_RECEIPT_POLL_MS = 2500;
export function receiptWait(interval?: number) {
  return MAINNET
    ? {
        timeout: MAINNET_RECEIPT_TIMEOUT_MS,
        pollingInterval: MAINNET_RECEIPT_POLL_MS,
        checkReplacement: false,
      }
    : interval
      ? { pollingInterval: interval }
      : {};
}
const readers = [endpoints.marketRpc, endpoints.secondaryRpc].map((url) =>
  createPublicClient({
    transport: readTransport(url),
    cacheTime: 0,
  }),
);
type BlockRef = { number: bigint | null; hash: Hex | null } | null;
function coversBlock(head: BlockRef, number: bigint, hash: Hex) {
  return (
    head !== null &&
    head.number !== null &&
    !!head.hash &&
    head.hash !== zeroHash &&
    head.number >= number &&
    (head.number !== number || head.hash === hash)
  );
}
function isMissingFinalized(error: unknown) {
  return (
    error instanceof Error &&
    /finalized block not found/i.test(error.message)
  );
}
async function readOptionalFinalized(reader: (typeof readers)[number]) {
  try {
    return await reader.getBlock({ blockTag: "finalized" });
  } catch (error) {
    if (isMissingFinalized(error)) return null;
    throw error;
  }
}
async function crossConfirmFinalized(
  missingReader: (typeof readers)[number],
  latest: bigint,
  finalized: NonNullable<BlockRef>,
) {
  if (finalized.number === null || !finalized.hash || latest < finalized.number)
    return false;
  const matched = await missingReader
    .getBlock({ blockNumber: finalized.number })
    .catch(() => null);
  return (
    matched !== null &&
    matched.number === finalized.number &&
    matched.hash === finalized.hash
  );
}
const inFlightInclusions = new Map<string, Promise<void>>();
const inFlightHeads = new Map<
  number,
  Promise<{ chain: number; latest: BlockRef }>
>();

function readChainAndLatest(index: number, reader: (typeof readers)[number]) {
  const existing = inFlightHeads.get(index);
  if (existing) return existing;
  const pending = Promise.all([
    reader.getChainId(),
    reader.getBlock({ blockTag: "latest" }),
  ])
    .then(([chain, latest]) => ({ chain, latest }))
    .finally(() => {
      inFlightHeads.delete(index);
    });
  inFlightHeads.set(index, pending);
  return pending;
}

function confirmIncluded(number: bigint, hash: Hex) {
  if (number <= 0n || !isHash(hash) || hash === zeroHash)
    return Promise.reject(Error("Invalid block reference."));
  const key = `${number}:${hash.toLowerCase()}`;
  const existing = inFlightInclusions.get(key);
  if (existing) return existing;
  const pending = Promise.all(
    readers.map(async (reader, index) => {
      const [{ chain, latest }, block] = await Promise.all([
        readChainAndLatest(index, reader),
        reader.getBlock({ blockNumber: number }),
      ]);
      const valid =
        chain === ELYSIUM_CHAIN_ID &&
        block.number === number &&
        block.hash === hash &&
        coversBlock(latest, number, hash);
      if (!valid)
        throw Error(
          "Waiting for both networks to confirm the same Elysium block.",
        );
    }),
  )
    .then(() => undefined)
    .finally(() => {
      inFlightInclusions.delete(key);
    });
  inFlightInclusions.set(key, pending);
  return pending;
}

export async function confirmPublicInclusion(number: bigint, hash: Hex) {
  if (number <= 0n || !isHash(hash) || hash === zeroHash)
    throw Error("Invalid block reference.");
  const checks = await Promise.all(
    readers.map(async (reader) => {
      const [chain, latest, finalized, block] = await Promise.all([
        reader.getChainId(),
        reader.getBlock({ blockTag: "latest" }),
        readOptionalFinalized(reader).catch(() => null),
        reader.getBlock({ blockNumber: number }),
      ]);
      const valid =
        chain === ELYSIUM_CHAIN_ID &&
        block.number === number &&
        block.hash === hash &&
        coversBlock(latest, number, hash);
      if (!valid)
        throw Error(
          "Waiting for both networks to confirm the same Elysium block.",
        );
      return { reader, latest: latest.number, finalized };
    }),
  );
  const covered = checks.map((c) => coversBlock(c.finalized, number, hash));
  if (covered.every(Boolean)) return { finalized: true };
  if (checks.every((c) => c.finalized !== null)) return { finalized: false };
  const anchor = checks.find((c) => coversBlock(c.finalized, number, hash));
  const missing = checks.find((c) => c.finalized === null);
  if (!anchor?.finalized || !missing) return { finalized: false };
  return {
    finalized: await crossConfirmFinalized(
      missing.reader,
      missing.latest,
      anchor.finalized,
    ),
  };
}
export async function confirmPublicBlock(number: bigint, hash: Hex) {
  const { finalized } = await confirmPublicInclusion(number, hash);
  if (!finalized)
    throw Error(
      "Waiting for both networks to confirm the same Elysium block.",
    );
}
export function feeLimits() {
  const price = import.meta.env.VITE_PAYFOLD_MAX_GAS_PRICE_WEI;
  const fee = import.meta.env.VITE_PAYFOLD_MAX_FEE_WEI;
  if (
    ![price, fee].every(
      (v) => typeof v === "string" && /^[1-9]\d{0,30}$/.test(v),
    )
  )
    throw Error("Network fee limits are unavailable.");
  return { price: BigInt(price), fee: BigInt(fee) };
}
export function boundedGas(
  estimate: bigint,
  price: bigint,
  limits: ReturnType<typeof feeLimits>,
) {
  const gas = (estimate * 12n + 9n) / 10n;
  if (
    estimate <= 0n ||
    price <= 0n ||
    price > limits.price ||
    gas * price > limits.fee
  )
    throw Error("Network fees exceed the release limit. Try later.");
  return { gas: numberToHex(gas), gasPrice: numberToHex(price) };
}
type Tx = { from: Address; to: Address; data: Hex; value?: Hex; chainId?: Hex };
export async function capTransaction(tx: Tx) {
  if (tx.chainId !== undefined && Number(tx.chainId) !== ELYSIUM_CHAIN_ID)
    throw Error("Select Elysium.");
  const [chain, gas, price] = await Promise.all([
    readers[0].getChainId(),
    readers[0].estimateGas({
      account: tx.from,
      to: tx.to,
      data: tx.data,
      value: BigInt(tx.value ?? 0),
    }),
    readers[0].getGasPrice(),
  ]);
  if (chain !== ELYSIUM_CHAIN_ID) throw Error("Unexpected network.");
  return {
    ...tx,
    ...boundedGas(gas, price, feeLimits()),
    chainId: numberToHex(ELYSIUM_CHAIN_ID),
  };
}
async function fallbackFinalized(
  underlying: { request: (...args: never[]) => Promise<unknown> },
  input: { method: string; params?: unknown },
  options: unknown,
  error: unknown,
) {
  const params = Array.isArray(input.params) ? input.params : [];
  if (
    input.method !== "eth_getBlockByNumber" ||
    params[0] !== "finalized" ||
    !isMissingFinalized(error)
  )
    throw error;
  const fallback = (await readers[1].request(
    input as Parameters<(typeof readers)[1]["request"]>[0],
  )) as { number?: Hex; hash?: Hex } | null;
  if (!fallback?.number || !fallback?.hash) throw error;
  const matched = (await (
    underlying.request as (req: unknown, opts: unknown) => Promise<unknown>
  )(
    {
      method: "eth_getBlockByNumber",
      params: [fallback.number, Boolean(params[1])],
    },
    options,
  )) as { number?: Hex; hash?: Hex } | null;
  if (matched?.number !== fallback.number || matched?.hash !== fallback.hash)
    throw error;
  return matched;
}

async function verifyReceiptInclusion(response: unknown) {
  const receipt = response as { blockNumber: Hex; blockHash: Hex };
  // Null preserves viem's pending-receipt polling until both RPCs agree on inclusion.
  try {
    await confirmIncluded(BigInt(receipt.blockNumber), receipt.blockHash);
    return response;
  } catch {
    return null;
  }
}

export function releaseTransport() {
  const transport = readTransport(endpoints.marketRpc);
  return (...args: Parameters<typeof transport>) => {
    const underlying = transport(...args);
    const request = async (
      ...[input, options]: Parameters<typeof underlying.request>
    ) => {
      let response: unknown;
      try {
        response = await underlying.request(input, options);
      } catch (error) {
        response = await fallbackFinalized(underlying, input, options, error);
      }
      return input.method === "eth_getTransactionReceipt" && response
        ? verifyReceiptInclusion(response)
        : response;
    };
    return { ...underlying, request: request as typeof underlying.request };
  };
}
