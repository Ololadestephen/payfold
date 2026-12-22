import { lltv, price } from "./market";
const virtualShares = 1_000_000n;
const basisPoints = 10_000n;
const secondsPerYear = 365n * 24n * 60n * 60n;
const wad = 10n ** 18n;
const up = (a: bigint, b: bigint) => (a + b - 1n) / b;
export const ceiling = (collateral: bigint) =>
  (((collateral * price) / 10n ** 12n) * lltv) / wad;
export const percent = (ratio: bigint) =>
  Number((ratio * basisPoints) / wad) / 100 + "%";

// Morpho Blue uses virtual shares and the first three Taylor terms for accrual.
export function position(
  market: readonly bigint[],
  user: readonly bigint[],
  rate: bigint,
  time: bigint,
) {
  const [assets, shares, loans, loanShares, last, fee] = market;
  const [supplyShares, borrowShares, collateral] = user;
  if (!last || time < last || fee !== 0n || loans > assets)
    throw Error("Unexpected local market state.");
  const first = rate * (time - last);
  const second = (first * first) / (2n * wad);
  const interest =
    (loans * (first + second + (second * first) / (3n * wad))) / wad;
  const debt = up(
    borrowShares * (loans + interest + 1n),
    loanShares + virtualShares,
  );
  const supply =
    (supplyShares * (assets + interest + 1n)) / (shares + virtualShares);
  const limit = ceiling(collateral);
  const apr = rate * secondsPerYear;
  return {
    debt,
    supply,
    collateral,
    limit,
    supplyShares,
    borrowShares,
    liquidity: assets - loans,
    total: assets + interest,
    borrowed: loans + interest,
    apr,
    supplyApr: assets ? (apr * (loans + interest)) / (assets + interest) : 0n,
  };
}
export type Snapshot = ReturnType<typeof position> & {
  cash: bigint;
  tokens: bigint;
  cashApproval: bigint;
  tokenApproval: bigint;
  block: bigint;
  timestamp: bigint;
};
export const actions = {
  Borrow: ["Deposit", "Borrow", "Repay", "Release"],
  Earn: ["Supply", "Withdraw"],
} as const;
export type Action = (typeof actions)[keyof typeof actions][number];
export const inCompute = (a: Action) => a === "Deposit" || a === "Release";
export const needsApproval = (a: Action) =>
  a === "Deposit" || a === "Supply" || a === "Repay";
const min = (a: bigint, b: bigint) => (a < b ? a : b);
export function maximum(s: Snapshot, a: Action) {
  switch (a) {
    case "Deposit":
      return s.tokens;
    case "Release":
      return s.debt
        ? s.collateral -
            min(
              s.collateral,
              (up((s.debt + 1n) * wad, lltv) * 10n ** 12n) / price,
            )
        : s.collateral;
    case "Borrow":
      return min(s.liquidity, s.limit - min(s.debt + 1n, s.limit));
    case "Repay":
      return min(s.cash, s.debt);
    case "Supply":
      return s.cash;
    case "Withdraw":
      return min(s.supply, s.liquidity);
    default:
      throw Error("Unknown market action.");
  }
}
export function validate(s: Snapshot, a: Action, n: bigint) {
  if (n <= 0n || n > maximum(s, a))
    throw Error("Amount exceeds the available limit.");
  if (a === "Borrow" && n + s.debt >= s.limit)
    throw Error("Leave a buffer below the liquidation threshold.");
  if (a === "Release" && s.debt && ceiling(s.collateral - n) <= s.debt)
    throw Error("Repay more before releasing this collateral.");
  if (a === "Deposit" && ceiling(n) === 0n)
    throw Error("Deposit enough Compute to back at least 0.000001 USDC.");
}
