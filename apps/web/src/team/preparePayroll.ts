import type { KnownInvoice } from "./payerInvoices";

export type PreparationEntry = {
  row: KnownInvoice;
  reason?:
    | "Below minimum"
    | "Estimate unavailable"
    | "No HYPE for gas"
    | "Insufficient Compute";
};

function compareInvoices(left: KnownInvoice, right: KnownInvoice) {
  const expiry = left.invoice.terms.expiresAt - right.invoice.terms.expiresAt;
  const order = expiry || left.id - right.id;
  return order > 0n ? 1 : order < 0n ? -1 : 0;
}

export function preparePayroll(
  assigned: readonly KnownInvoice[],
  unassigned: readonly KnownInvoice[],
  balance: bigint,
  gas: bigint,
) {
  const review: PreparationEntry[] = [];
  const attention: PreparationEntry[] = [];
  let remaining = balance;
  const ordered = [
    ...[...assigned].sort(compareInvoices),
    ...[...unassigned].sort(compareInvoices),
  ];
  for (const row of ordered) {
    const shares = row.invoice.terms.shares;
    if (row.status === "Below minimum")
      attention.push({ row, reason: "Below minimum" });
    else if (row.status !== "Open")
      attention.push({ row, reason: "Estimate unavailable" });
    else if (gas === 0n) attention.push({ row, reason: "No HYPE for gas" });
    else if (shares > remaining)
      attention.push({ row, reason: "Insufficient Compute" });
    else {
      review.push({ row });
      remaining -= shares;
    }
  }
  return { review, attention, reviewShares: balance - remaining };
}
