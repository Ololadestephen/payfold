import { formatUnits, maxUint256 } from "viem";

const BPS_PER_WHOLE = 10_000n;

function units(input: string, decimals: number) {
  const value = input.trim();
  if (value.length > 100 || !/^\d+(\.\d+)?$/.test(value))
    throw new Error("Enter a positive decimal amount.");
  const [whole, fraction = ""] = value.split(".");
  if (fraction.length > decimals)
    throw new Error(`Use at most ${decimals} decimal places.`);
  const result = BigInt(whole + fraction.padEnd(decimals, "0"));
  if (result > maxUint256) throw new Error("Amount is too large.");
  return result;
}

export function amount(input: string, decimals = 18) {
  const value = units(input, decimals);
  if (!value) throw new Error("Enter an amount above zero.");
  return value;
}

export function basisPoints(percent: string) {
  const bps = units(percent, 2);
  if (bps >= BPS_PER_WHOLE)
    throw new Error("Choose a tolerance from 0 to 99.99%.");
  return bps;
}

export function minimum(q: bigint, bps: bigint) {
  if (q <= 0n || q > maxUint256)
    throw new Error(
      "Increase the share amount. Each asset must have a positive estimate.",
    );
  if (bps < 0n || bps >= BPS_PER_WHOLE)
    throw new Error("Tolerance outside allowed range.");
  return q - (q * bps) / BPS_PER_WHOLE;
}

export function display(value: bigint, decimals = 18) {
  return formatUnits(value, decimals);
}
