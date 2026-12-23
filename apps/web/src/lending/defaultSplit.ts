export function defaultSplit(collateral: bigint) {
  const lender = (collateral * 4n) / 5n;
  return { lender, borrower: collateral - lender };
}
