import { PriceSource, UsdEstimate } from "../MarketPrice";
import { zeroAddress } from "viem";
import { date } from "../ui";

import { display } from "../amounts";
import { invoiceLink } from "../links";
import type { Config } from "../network/local";
import { summarizeRows, type ReviewSnapshot } from "./review";

export function InvoiceRow({
  config,
  id,
  row,
  current,
  labels,
  remove,
}: {
  config: Config;
  id: bigint;
  row?: ReviewSnapshot["rows"][number];
  current: boolean;
  labels?: ReadonlyMap<string, string>;
  remove: (id: bigint) => void;
}) {
  const invoice = row && "invoice" in row ? row.invoice : undefined;
  const label = invoice && labels?.get(invoice.recipient.toLowerCase());
  return (
    <li>
      <div className="row">
        <h3>Invoice #{id.toString()}</h3>
        <p
          className={
            row?.status === "Verified payment" ? "verifiedPayment" : undefined
          }
        >
          {row?.status ?? (current ? "Unavailable" : "Checking")}
        </p>
      </div>
      {invoice && (
        <dl>
          <dt>Amount</dt>
          <dd>
            <UsdEstimate shares={invoice.terms.shares} />
            {display(invoice.terms.shares)} Compute
          </dd>
          <dt>Recipient</dt>
          <dd>
            {label && (
              <span className="recipientLabel">
                Browser label <bdi>{label}</bdi>
              </span>
            )}
            <span>{invoice.recipient}</span>
          </dd>
          <dt>Delivery</dt>
          <dd>
            {invoice.terms.mode === 0
              ? "Keep shares"
              : "Receive underlying assets"}
          </dd>
          <dt>Expected payer</dt>
          <dd>
            {invoice.terms.expectedPayer === zeroAddress
              ? "Any eligible wallet"
              : invoice.terms.expectedPayer}
          </dd>
          <dt>Expiry</dt>
          <dd>{date(invoice.terms.expiresAt)}</dd>
        </dl>
      )}
      <div className="teamActions">
        {invoice && (
          <a
            className="textLink"
            href={invoiceLink(config, id)}
            aria-label={
              row?.status === "Verified payment"
                ? `View receipt for invoice ${id}`
                : `Review invoice ${id}`
            }
          >
            {row?.status === "Verified payment"
              ? "View receipt"
              : "Review invoice"}
          </a>
        )}
        <button
          className="textLink"
          aria-label={`Remove invoice ${id}`}
          onClick={() => remove(id)}
        >
          Remove
        </button>
      </div>
    </li>
  );
}

export function ReviewTotals({
  current,
  snapshot,
}: {
  current: boolean;
  snapshot?: ReviewSnapshot;
}) {
  if (!current) return <p role="status">Checking invoice status…</p>;
  if (!snapshot)
    return (
      <p role="alert">Could not verify the network. Refresh to try again.</p>
    );
  const { outstanding, incomplete, openCount, paid } = summarizeRows(
    snapshot.rows,
  );
  return (
    <section className="teamTotals" aria-label="Invoice totals">
      <h2 className="invoiceTotal">
        {display(outstanding)} Compute outstanding
      </h2>
      <UsdEstimate shares={outstanding} />
      <p role="status">
        {openCount} open {openCount === 1 ? "invoice" : "invoices"}. Checked at
        block {snapshot.block.toLocaleString("en-US")}.
        {incomplete && " Total incomplete. Some invoices are unavailable."}
      </p>
      <PriceSource />
      {!!paid.size && (
        <>
          <h2>Verified payments by payer</h2>
          <ul>
            {[...paid].map(([payer, shares]) => (
              <li key={payer}>
                <UsdEstimate shares={shares} />
                <span>
                  {display(shares)} Compute from {payer}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
