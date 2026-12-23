import { getAddress, type Address } from "viem";
import { amount, display } from "../amounts";
import { client } from "../network/local";

// Conservative estimate multiplier (~250k gas) derived strictly from live gasPrice.
// Never promises a fixed number of future transactions or a fixed USD amount.
const suggestionGasUnits = 250_000n;
const lowBalanceGasUnits = 120_000n;

export function suggestedGasGift(gasPrice: bigint): bigint {
  if (gasPrice <= 0n) return 0n;
  const raw = gasPrice * suggestionGasUnits;
  // Round up cleanly to at most 6 decimal places when >= 1e12 wei, else keep exact wei.
  const step = 10n ** 12n;
  if (raw < step) return raw;
  return ((raw + step - 1n) / step) * step;
}

export function isLowNativeBalance(balance: bigint, gasPrice: bigint): boolean {
  if (balance === 0n) return true;
  if (gasPrice <= 0n) return false;
  return balance < gasPrice * lowBalanceGasUnits;
}

export type RecipientGasInfo = {
  recipient: Address;
  balance: bigint;
  gasPrice: bigint;
  suggested: bigint;
  low: boolean;
};

export async function readRecipientGas(
  recipient: Address,
): Promise<RecipientGasInfo | undefined> {
  try {
    const normalized = getAddress(recipient);
    const [balance, gasPrice] = await Promise.all([
      client.getBalance({ address: normalized }),
      client.getGasPrice(),
    ]);
    return {
      recipient: normalized,
      balance,
      gasPrice,
      suggested: suggestedGasGift(gasPrice),
      low: isLowNativeBalance(balance, gasPrice),
    };
  } catch {
    // Unavailable balance or fee estimate must never block an ordinary payment.
    return undefined;
  }
}

export function parseOptionalGift(input: string): bigint {
  const trimmed = input.trim();
  if (!trimmed || /^0+(?:\.0+)?$/.test(trimmed)) return 0n;
  try {
    return amount(trimmed, 18);
  } catch {
    throw Error(
      "Enter a valid HYPE amount (0 or positive, up to 18 decimals).",
    );
  }
}

export function formatHype(wei: bigint): string {
  return display(wei, 18) + " HYPE";
}

export function repeatedDestinations<T extends { recipient: Address }>(
  items: readonly T[],
): Address[] {
  const counts = new Map<string, { address: Address; count: number }>();
  for (const item of items) {
    const key = item.recipient.toLowerCase();
    const entry = counts.get(key);
    if (entry) entry.count += 1;
    else counts.set(key, { address: item.recipient, count: 1 });
  }
  return [...counts.values()]
    .filter((entry) => entry.count > 1)
    .map((entry) => entry.address);
}
