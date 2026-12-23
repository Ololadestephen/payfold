import { useState } from "react";
import type { Address } from "viem";
import { display } from "../amounts";
import { invoiceLink } from "../links";
import { UsdEstimate } from "../MarketPrice";
import type { Config } from "../network/local";
import { date } from "../ui";
import { payerInvoices } from "./payerInvoices";
import { preparePayroll, type PreparationEntry } from "./preparePayroll";
import type { ReviewSnapshot } from "./review";

function PreparationList({
  config,
  entries,
}: {
  config: Config;
  entries: readonly PreparationEntry[];
}) {
  return (
    <ul className="payrollReviewList">
      {entries.map(({ row, reason }) => (
        <li key={row.id.toString()}>
          <a className="textLink" href={invoiceLink(config, row.id)}>
            Review invoice #{row.id.toString()}
          </a>
          <p>
            {display(row.invoice.terms.shares)} Compute. Expires{" "}
            {date(row.invoice.terms.expiresAt)}
          </p>
          {reason && <p className="hint">{reason}</p>}
        </li>
      ))}
    </ul>
  );
}

export function PayrollPreparation({
  config,
  snapshot,
  payer,
  balance,
  gas,
}: {
  config: Config;
  snapshot: ReviewSnapshot;
  payer: Address;
  balance: bigint;
  gas: bigint;
}) {
  const [includeUnassigned, setIncludeUnassigned] = useState(false);
  const { assigned, unassigned, incomplete } = payerInvoices(
    snapshot.rows,
    payer,
  );
  const { review, attention, reviewShares } = preparePayroll(
    assigned,
    includeUnassigned ? unassigned : [],
    balance,
    gas,
  );
  return (
    <section className="payrollPreparation" aria-label="Payroll preparation">
      <h2>Payroll preparation</h2>
      <p>
        Assigned invoices come first, with the earliest expiry first in each
        group. Review each invoice here or select eligible invoices above to pay
        together.
      </p>
      {unassigned.length > 0 && (
        <label className="includeUnassigned">
          <input
            type="checkbox"
            checked={includeUnassigned}
            onChange={(event) => setIncludeUnassigned(event.target.checked)}
          />
          Include eligible unassigned invoices
        </label>
      )}
      {incomplete && (
        <p className="hint">
          This list covers the invoices Payfold could read.
        </p>
      )}
      <h3>Within Compute balance</h3>
      {!!review.length ? (
        <>
          <p>
            <UsdEstimate shares={reviewShares} />
            {display(reviewShares)} Compute across {review.length}{" "}
            {review.length === 1 ? "invoice" : "invoices"}
          </p>
          <PreparationList config={config} entries={review} />
        </>
      ) : (
        <p>No invoices in this group.</p>
      )}
      {attention.length > 0 && (
        <>
          <h3>Needs attention</h3>
          <PreparationList config={config} entries={attention} />
        </>
      )}
    </section>
  );
}
