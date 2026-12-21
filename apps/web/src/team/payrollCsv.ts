import { display } from "../amounts";
import { invoiceLink } from "../links";
import { assets } from "../network/montra";
import { LOCAL_CHAIN_ID, type Config } from "../network/local";
import type { ReviewSnapshot } from "./review";

const millisecondsPerSecond = 1000;

const header = [
  "chain_id",
  "settlement_contract",
  "deployment_block_hash",
  "review_block",
  "review_block_hash",
  "invoice_id",
  "payer",
  "recipient",
  "composite_address",
  "shares_spent",
  "shares_spent_raw",
  "delivery",
  "compute_received",
  ...assets.map(({ symbol }) => symbol + "_received"),
  "settlement_block",
  "settlement_block_hash",
  "settlement_time_utc",
  "transaction_hash",
  "event_log_index",
  "historical_usd",
  "receipt_url",
];

function csvLine(fields: readonly (string | number | bigint)[]) {
  return fields
    .map((field) => '"' + String(field).replaceAll('"', '""') + '"')
    .join(",");
}

export function payrollCsv(
  config: Config,
  snapshot: ReviewSnapshot,
  origin: string,
) {
  const lines = [csvLine(header)];
  for (const row of snapshot.rows) {
    if (row.status !== "Verified payment") continue;
    const { invoice, receipt } = row;
    const { terms } = invoice;
    const inKind = terms.mode === 1;
    lines.push(
      csvLine([
        LOCAL_CHAIN_ID,
        config.address,
        config.deploymentBlockHash,
        snapshot.block,
        snapshot.blockHash,
        row.id,
        invoice.paidBy,
        invoice.recipient,
        terms.composite,
        display(terms.shares),
        terms.shares,
        inKind ? "Underlying assets" : "Compute shares",
        inKind ? "" : display(receipt.amounts[0]),
        ...assets.map(({ decimals }, index) =>
          inKind ? display(receipt.amounts[index], decimals) : "",
        ),
        invoice.settlementBlock,
        receipt.blockHash,
        new Date(
          Number(receipt.timestamp) * millisecondsPerSecond,
        ).toISOString(),
        receipt.hash,
        receipt.logIndex,
        "Unavailable",
        new URL(invoiceLink(config, row.id), origin).href,
      ]),
    );
  }
  return lines.join("\r\n") + "\r\n";
}
