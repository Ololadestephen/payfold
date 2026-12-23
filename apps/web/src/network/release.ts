import {
  createPublicClient,
  http,
  numberToHex,
  isHash,
  zeroHash,
  type Hex,
  type Address,
} from "viem";
import endpoints from "./montra-endpoints.json";
export const MAINNET = import.meta.env.MODE === "mainnet";
export function receiptWait(interval?: number) {
  return MAINNET
    ? { timeout: 1200000, pollingInterval: 10000, checkReplacement: false }
    : interval
      ? { pollingInterval: interval }
      : {};
}
const readers = [endpoints.marketRpc, "https://rpc.montramarkets.xyz"].map(
  (url) =>
    createPublicClient({
      transport: http(url, {
        retryCount: 0,
        fetchOptions: { redirect: "error" },
      }),
      cacheTime: 0,
    }),
);
export async function confirmPublicBlock(number: bigint, hash: Hex) {
  if (number <= 0n || !isHash(hash) || hash === zeroHash)
    throw Error("Invalid block reference.");
  await Promise.all(
    readers.map(async (reader) => {
      const [chain, head, block] = await Promise.all([
        reader.getChainId(),
        reader.getBlock({ blockTag: "finalized" }),
        reader.getBlock({ blockNumber: number }),
      ]);
      if (
        chain !== 99901 ||
        head.number < number ||
        block.number !== number ||
        block.hash !== hash ||
        !head.hash ||
        head.hash === zeroHash ||
        (head.number === number && head.hash !== hash)
      )
        throw Error(
          "Waiting for both networks to confirm the same Elysium block.",
        );
    }),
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
  if (tx.chainId !== undefined && Number(tx.chainId) !== 99901)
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
  if (chain !== 99901) throw Error("Unexpected network.");
  return {
    ...tx,
    ...boundedGas(gas, price, feeLimits()),
    chainId: numberToHex(99901),
  };
}
export function releaseTransport() {
  const transport = http(endpoints.marketRpc, {
    retryCount: 0,
    fetchOptions: { redirect: "error" },
  });
  return (...args: Parameters<typeof transport>) => {
    const underlying = transport(...args);
    const request = async (
      ...[input, options]: Parameters<typeof underlying.request>
    ) => {
      const response = await underlying.request(input, options);
      if (input.method === "eth_getTransactionReceipt" && response) {
        const receipt = response as { blockNumber: Hex; blockHash: Hex };
        // Null preserves viem's pending-receipt polling until both RPCs agree.
        try {
          await confirmPublicBlock(
            BigInt(receipt.blockNumber),
            receipt.blockHash,
          );
        } catch {
          return null;
        }
      }
      return response;
    };
    return { ...underlying, request: request as typeof underlying.request };
  };
}
