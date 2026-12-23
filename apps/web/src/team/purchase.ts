import { erc20Abi, isHash, zeroAddress, zeroHash, type Address } from "viem";
import { amount, minimum } from "../amounts";
import {
  conversionUsdc,
  conversionQuoteAbi,
  conversionQuoter,
  purchasePath,
  referencePath,
  purchaseCall,
  maxConversionShares,
} from "../network/conversionRoute";
import { client, requireCheck, type Config } from "../network/local";
import { checkChain } from "../network/protocol";
import { checkSwapDependencies } from "../network/swapChecks";

// Same-block reference, including the pool fee. USDC is only a USD estimate.
const maxGas = 3_000_000n;
const millisecondsPerSecond = 1000;
const sampleHype = 10n ** 16n;
export function budgetInHype(cents: bigint, sampleUsdc: bigint) {
  requireCheck(cents > 0n && sampleUsdc > 0n, "USD reference unavailable.");
  const value = (cents * 10_000n * sampleHype) / sampleUsdc;
  requireCheck(
    value > 0n && value <= maxConversionShares,
    "Amount outside the supported range.",
  );
  return value;
}

async function quote(
  blockNumber: bigint,
  path: typeof purchasePath,
  exactAmount: bigint,
) {
  const {
    result: [out],
  } = await client.simulateContract({
    address: conversionQuoter,
    abi: conversionQuoteAbi,
    functionName: "quoteExactInput",
    blockNumber,
    args: [{ exactCurrency: zeroAddress, path, exactAmount }],
  });
  requireCheck(
    out > 0n && out <= maxConversionShares,
    "No usable pool quote. Try a smaller amount.",
  );
  return out;
}

export async function checkMarket(config: Config, blockNumber: bigint) {
  const [decimals] = await Promise.all([
    client.readContract({
      address: conversionUsdc,
      abi: erc20Abi,
      functionName: "decimals",
      blockNumber,
    }),
    checkChain(config, blockNumber),
    checkSwapDependencies(blockNumber),
  ]);
  requireCheck(decimals === 6, "Unexpected USDC precision.");
}

export async function quotePurchase(
  config: Config,
  buyer: Address,
  budget: string,
) {
  const cents = amount(budget, 2);
  const { number: blockNumber, hash: blockHash } = await client.getBlock();
  const [sampleUsdc, balance] = await Promise.all([
    quote(blockNumber, referencePath, sampleHype),
    client.getBalance({ address: buyer, blockNumber }),
    checkMarket(config, blockNumber),
  ]);
  const value = budgetInHype(cents, sampleUsdc);
  const [estimated, smallQuote] = await Promise.all([
    quote(blockNumber, purchasePath, value),
    quote(blockNumber, purchasePath, sampleHype),
  ]);
  requireCheck(
    estimated * sampleHype * 100n >= smallQuote * value * 98n,
    "Price impact exceeds 2%. Try a smaller purchase.",
  );
  return {
    buyer,
    blockNumber,
    blockHash,
    balance,
    sampleUsdc,
    estimated,
    value,
    floor: minimum(estimated, 100n),
    deadline: BigInt(Math.floor(Date.now() / millisecondsPerSecond)) + 120n,
  };
}
export type PurchaseQuote = Awaited<ReturnType<typeof quotePurchase>>;

export async function simulatePurchase(config: Config, review: PurchaseQuote) {
  const { buyer, blockNumber, deadline, value } = review;
  const head = await client.getBlock();
  requireCheck(
    isHash(head.hash) &&
      head.hash !== zeroHash &&
      head.number >= blockNumber &&
      head.timestamp < deadline &&
      BigInt(Math.floor(Date.now() / millisecondsPerSecond)) + 15n < deadline,
    "Quote expired or block changed. Refresh the quote.",
  );
  const request = {
    ...purchaseCall(review),
    account: buyer,
    blockNumber: head.number,
  };
  const [estimate, gasPrice, balance] = await Promise.all([
    client.estimateGas(request),
    client.getGasPrice(),
    client.getBalance({ address: buyer, blockNumber: head.number }),
    client.call(request),
    checkMarket(config, head.number),
  ]);
  const gas = estimate + estimate / 5n;
  requireCheck(
    gas <= maxGas && balance >= value + gas * gasPrice,
    "Check the HYPE balance and leave room for gas.",
  );
  return { gas, blockNumber: head.number, blockHash: head.hash };
}
