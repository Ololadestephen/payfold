import { maxUint256 } from "viem";
import { amount } from "../amounts";
import { compute, assets } from "./montra";

export const maxPriceAge = 5 * 60_000;
const unitsPerShare = 10n ** 18n;
const unitsPerCent = (unitsPerShare * unitsPerShare) / 100n;
export type Price = {
  usd: bigint;
  at: number;
  expires: number;
  block?: number;
  unitPrices?: readonly (bigint | undefined)[];
};

function validTimestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value);
}

function emptyList(value: unknown) {
  return Array.isArray(value) && value.length === 0;
}

export function readPrice(payload: unknown, now: number): Price {
  const { address, value, recipe } = (payload ?? {}) as {
    address?: unknown;
    recipe?: unknown;
    value?: Record<string, unknown>;
  };
  if (
    typeof address !== "string" ||
    address.toLowerCase() !== compute.toLowerCase() ||
    value?.trusted !== true ||
    !emptyList(value.stale) ||
    !emptyList(value.unpriced)
  )
    throw Error("Incomplete Compute valuation.");
  const price = parseQuote(value, now);
  price.block = marketBlock(value.asOfBlock);
  if (Array.isArray(recipe))
    price.unitPrices = assets.map((asset) =>
      constituentPrice(recipe, asset, price),
    );
  return price;
}

function marketBlock(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
    ? value
    : undefined;
}

function constituentPrice(
  recipe: unknown[],
  asset: (typeof assets)[number],
  price: Price,
) {
  const matches = recipe.filter((item): item is Record<string, unknown> => {
    if (!item || typeof item !== "object" || !("address" in item)) return false;
    return (
      typeof item.address === "string" &&
      item.address.toLowerCase() === asset.address.toLowerCase()
    );
  });
  return matches.length === 1
    ? trustedUnitPrice(matches[0], asset, price)
    : undefined;
}

function trustedUnitPrice(
  row: Record<string, unknown>,
  asset: (typeof assets)[number],
  price: Price,
) {
  if (
    row.symbol !== asset.symbol ||
    row.decimals !== asset.decimals ||
    row.trusted !== true ||
    row.blocked ||
    row.usdBasis !== "elysium" ||
    !validTimestamp(row.usdAt) ||
    row.usdAt < price.expires - maxPriceAge ||
    row.usdAt > price.at ||
    typeof row.usd !== "number" ||
    !Number.isFinite(row.usd) ||
    row.usd <= 0
  )
    return;
  try {
    return amount(String(row.usd));
  } catch {
    return undefined;
  }
}

function parseQuote(value: Record<string, unknown>, now: number): Price {
  const { at, inputsAt, usd } = value;
  if (
    typeof usd !== "number" ||
    !Number.isFinite(usd) ||
    usd <= 0 ||
    !validTimestamp(at) ||
    !validTimestamp(inputsAt) ||
    inputsAt > at ||
    at > now ||
    inputsAt + maxPriceAge <= now
  )
    throw Error("Invalid or expired Compute price.");
  return { usd: amount(String(usd)), at, expires: inputsAt + maxPriceAge };
}

export function dollars(shares: bigint, price: Price) {
  const value = shares * price.usd;
  if (value > 0n && value < unitsPerCent) return "<$0.01";
  const cents = (value + unitsPerCent / 2n) / unitsPerCent;
  return (
    "$" +
    (cents / 100n).toLocaleString("en-US") +
    "." +
    String(cents % 100n).padStart(2, "0")
  );
}

export function sharesForUsd(input: string, price: Price) {
  if (price.expires <= Date.now()) throw Error("Refresh the price first.");
  const shares = (amount(input, 2) * unitsPerCent) / price.usd;
  if (!shares || shares > maxUint256)
    throw Error("Amount outside the supported range.");
  return shares;
}
