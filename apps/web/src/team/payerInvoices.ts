import { isAddressEqual, zeroAddress, type Address } from "viem";
import type { ReviewRow } from "./review";

export type KnownInvoice = Extract<ReviewRow, { invoice: object }>;

export function payerInvoices(rows: readonly ReviewRow[], payer: Address) {
  const assigned: KnownInvoice[] = [];
  const unassigned: KnownInvoice[] = [];
  let incomplete = false;
  for (const row of rows) {
    if (!("invoice" in row)) {
      incomplete = true;
      continue;
    }
    const { invoice } = row;
    if (invoice.status !== 0 || isAddressEqual(invoice.recipient, payer))
      continue;
    const { expectedPayer } = invoice.terms;
    if (isAddressEqual(expectedPayer, payer)) assigned.push(row);
    else if (expectedPayer === zeroAddress) unassigned.push(row);
  }
  return { assigned, unassigned, incomplete };
}
