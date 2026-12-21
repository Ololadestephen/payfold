import type { MinedHeader } from "../network/confirmation";
import type { Hex } from "viem";
import { invoiceLink, routeFor } from "../links";
import {
  checkChain,
  client,
  preview,
  readInvoice,
  verifyReceipt,
  type Config,
  type Invoice,
  type VerifiedReceipt,
} from "../network/protocol";

export const invoiceLimit = 12;

export type ReviewRow =
  | { id: bigint; status: "Unavailable" }
  | {
      id: bigint;
      invoice: Invoice;
      status: "Verified payment";
      receipt: VerifiedReceipt;
    }
  | {
      id: bigint;
      invoice: Invoice;
      status:
        | "Open"
        | "Below minimum"
        | "Estimate unavailable"
        | "Receipt unverified"
        | "Canceled"
        | "Replaced"
        | "Expired";
    };

async function readRow(
  config: Config,
  id: bigint,
  block: bigint,
): Promise<ReviewRow> {
  let invoice: Invoice;
  try {
    invoice = await readInvoice(config, id, block);
  } catch {
    return { id, status: "Unavailable" };
  }

  const { status, terms } = invoice;
  if (status === 1) {
    try {
      const receipt = await verifyReceipt(config, id, invoice);
      return { id, invoice, status: "Verified payment", receipt };
    } catch {
      return { id, invoice, status: "Receipt unverified" };
    }
  }
  if (status === 2) return { id, invoice, status: "Canceled" };
  if (status === 3) return { id, invoice, status: "Replaced" };
  if (status === 4) return { id, invoice, status: "Expired" };
  if (terms.mode === 0) return { id, invoice, status: "Open" };
  try {
    const estimate = await preview(terms.shares, block);
    const below = terms.minimumOut.some(
      (floor, index) => floor > estimate[index],
    );
    return { id, invoice, status: below ? "Below minimum" : "Open" };
  } catch {
    return { id, invoice, status: "Estimate unavailable" };
  }
}

export type ReviewSnapshot = {
  block: bigint;
  blockHash: Hex;
  rows: ReviewRow[];
};

export async function reviewInvoices(
  config: Config,
  ids: readonly bigint[],
  head?: MinedHeader,
): Promise<ReviewSnapshot> {
  const { number, hash } = head ?? (await client.getBlock());
  await checkChain(config, number);
  const rows = await Promise.all(ids.map((id) => readRow(config, id, number)));
  if ((await client.getBlock({ blockNumber: number })).hash !== hash)
    throw Error(
      "The review block changed. Refresh to check the invoices again.",
    );
  return { block: number, blockHash: hash, rows };
}

export function summarizeRows(rows: readonly ReviewRow[]) {
  const paid = new Map<string, bigint>();
  let outstanding = 0n;
  let openCount = 0;
  let incomplete = false;
  for (const row of rows) {
    if (!("invoice" in row)) {
      incomplete = true;
      continue;
    }
    const { invoice } = row;
    if (invoice.status === 0) {
      openCount++;
      outstanding += invoice.terms.shares;
    }
    if (row.status === "Verified payment") {
      const payer = invoice.paidBy;
      const key = payer.toLowerCase();
      paid.set(key, (paid.get(key) ?? 0n) + invoice.terms.shares);
    }
  }
  return { outstanding, openCount, incomplete, paid };
}

export function storedIds(config: Config, stored: string | null) {
  const ids = new Set<bigint>();
  if (!stored || stored.length > invoiceLimit * 200) return [];
  const links: unknown = JSON.parse(stored);
  if (!Array.isArray(links)) return [];
  for (const link of links.slice(0, invoiceLimit)) {
    if (typeof link !== "string" || !link.startsWith("#/invoice/")) continue;
    const route = routeFor(config, link);
    if (route.page === "invoice") ids.add(route.id);
  }
  return [...ids];
}

export function serializeIds(config: Config, ids: readonly bigint[]) {
  return JSON.stringify(ids.map((id) => invoiceLink(config, id)));
}
