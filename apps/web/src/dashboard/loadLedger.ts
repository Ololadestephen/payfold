import { readLogRanges } from "../network/logRanges";
import type { MinedHeader } from "../network/confirmation";
import { erc20Abi, isAddressEqual, type Address, type Hex } from "viem";
import { abi } from "../abi";
import { client, compute, type Config } from "../network/protocol";
import { reviewInvoices, type ReviewRow } from "../team/review";

const pageSize = 12;

type Entry = {
  id: bigint;
  hash: Hex;
  block: bigint;
  action: "Created" | "Canceled" | "Replaced" | "Verified payment";
  index: number;
};

function activityFor(rows: ReviewRow[], events: Entry[]) {
  const activity: Entry[] = [];
  for (const row of rows) {
    if (!("invoice" in row)) continue;
    activity.push(
      ...events.filter(
        (event) =>
          event.id === row.id &&
          (event.action === "Created" || event.action === row.status),
      ),
    );
    if (row.status === "Verified payment")
      activity.push({
        id: row.id,
        hash: row.receipt.hash,
        block: row.invoice.settlementBlock,
        index: row.receipt.logIndex,
        action: row.status,
      });
  }
  return activity.sort((a, b) =>
    a.block === b.block ? b.index - a.index : a.block > b.block ? -1 : 1,
  );
}

function scopedRows(rows: ReviewRow[], matches: (address: Address) => boolean) {
  return rows.filter(
    (row) =>
      !("invoice" in row) ||
      matches(row.invoice.recipient) ||
      matches(row.invoice.terms.expectedPayer) ||
      matches(row.invoice.paidBy),
  );
}
async function invoiceEvents(
  config: Config,
  toBlock: bigint,
  matches: (address: Address) => boolean,
) {
  const logs = await readLogRanges(
    BigInt(config.deploymentBlock),
    toBlock,
    (bounds) =>
      client.getContractEvents({
        address: config.address,
        abi,
        strict: true,
        ...bounds,
      }),
  );
  const ids = new Set<bigint>();
  const events: Entry[] = [];

  for (const log of logs) {
    if (log.removed || !isAddressEqual(log.address, config.address)) continue;
    const data = {
      hash: log.transactionHash,
      block: log.blockNumber,
      index: log.logIndex,
    };
    switch (log.eventName) {
      case "InvoiceCreated":
        if (matches(log.args.recipient) || matches(log.args.expectedPayer))
          ids.add(log.args.id);
        events.push({ ...data, id: log.args.id, action: "Created" });
        break;
      case "InvoicePaid":
        if (matches(log.args.payer)) ids.add(log.args.id);
        break;
      case "InvoiceCanceled":
        events.push({ ...data, id: log.args.id, action: "Canceled" });
        break;
      case "InvoiceReplaced":
        events.push({ ...data, id: log.args.oldId, action: "Replaced" });
        break;
      default:
        continue;
    }
  }
  return { ids, events };
}
export async function loadLedger(config: Config, wallet?: Address, page = 0) {
  const head = await client.getBlock();
  const matches = (address: Address) =>
    !wallet || isAddressEqual(address, wallet);
  const { ids, events } = await invoiceEvents(config, head.number, matches);
  const sorted = [...ids].sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));
  const start = page * pageSize;
  const [snapshot, balance] = await Promise.all([
    reviewInvoices(config, sorted.slice(start, start + pageSize), head),
    wallet
      ? client.readContract({
          address: compute,
          abi: erc20Abi,
          functionName: "balanceOf",
          args: [wallet],
          blockNumber: head.number,
        })
      : undefined,
  ]);
  const rows = scopedRows(snapshot.rows, matches);
  return {
    rows,
    balance,
    block: snapshot.block,
    activity: activityFor(rows, events),
    more: sorted.length > start + pageSize,
  };
}
export type Ledger = Awaited<ReturnType<typeof loadLedger>>;

export async function invoiceHistory(
  config: Config,
  head: MinedHeader,
  wallet?: Address,
) {
  const matches = (address: Address) =>
    !wallet || isAddressEqual(address, wallet);
  const { ids, events } = await invoiceEvents(config, head.number, matches);
  const all = [...ids];
  const rows: ReviewRow[] = [];
  // Check even an empty session before presenting it as verified.
  for (let start = 0; start < Math.max(1, all.length); start += pageSize) {
    const page = await reviewInvoices(
      config,
      all.slice(start, start + pageSize),
      head,
    );
    rows.push(...page.rows);
  }
  const scoped = scopedRows(rows, matches);
  return {
    entries: activityFor(scoped, events),
    incomplete: scoped.some(
      (row) =>
        row.status === "Receipt unverified" || row.status === "Unavailable",
    ),
  };
}
