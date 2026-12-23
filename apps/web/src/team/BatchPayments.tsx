import { MAINNET } from "../network/release";
import { useState } from "react";
import { zeroAddress } from "viem";
import type { Account } from "../account";
import { display } from "../amounts";
import { explain } from "../network/errors";
import { assets, type Config } from "../network/protocol";
import {
  batchAllowance,
  batchStep,
  type BatchAction,
} from "../settlement/batch";
import type { Session } from "../settlement/session";
import { simulate } from "../settlement/transactions";
import { useTransactionNotice } from "../TransactionNotice";
import { date, Modal, short } from "../ui";
import { payerInvoices } from "./payerInvoices";
import type { ReviewSnapshot } from "./review";

type Props = {
  config: Config;
  session: Session;
  account: Account;
  snapshot?: ReviewSnapshot;
};
type Review = { action: BatchAction; gas: bigint; snapshot: ReviewSnapshot };

function Confirmation({
  review,
  account,
  config,
  confirm,
  close,
}: {
  review: Review;
  account: Account;
  config: Config;
  confirm: () => void;
  close: () => void;
}) {
  const { action, gas } = review;
  const step = batchStep(action);
  const titles = {
    approve: "Approve batch",
    pay: "Pay invoices",
    revoke: "Clear previous approval",
  };
  const labels = {
    approve: "Approve " + display(action.total) + " Compute",
    pay: "Pay " + action.items.length + " invoices",
    revoke: "Clear approval",
  };
  return (
    <Modal title={titles[step]} onClose={close}>
      <div className="batchDetails">
        <strong>
          {display(action.total)} Compute across {action.items.length} invoices
        </strong>
        <p>From {account.address}</p>
        <p>Payfold contract {config.address}</p>
        {action.items.map(({ id, recipient, terms }) => (
          <section key={String(id)}>
            <strong>
              #{String(id)} · {display(terms.shares)} Compute
            </strong>
            <p>To {recipient}</p>
            <p>
              {terms.expectedPayer === zeroAddress
                ? "Unassigned"
                : "Assigned to you"}{" "}
              · Expires {date(terms.expiresAt)}
            </p>
            {terms.mode === 0 ? (
              <p>Keep shares</p>
            ) : (
              <p>
                Minimum delivery ·{" "}
                {terms.minimumOut
                  .map(
                    (value, i) =>
                      display(value, assets[i].decimals) +
                      " " +
                      assets[i].symbol,
                  )
                  .join(", ")}
              </p>
            )}
          </section>
        ))}
        <p>
          {step === "pay"
            ? "All payments must succeed together. A failed payment leaves the approval in place."
            : step === "approve"
              ? "Approve exactly this total. Review again to pay in a separate transaction."
              : "The current allowance of " +
                display(action.allowed) +
                " Compute differs from this total. Clear it before approving the new amount."}
        </p>
        <p className="hint">
          {MAINNET ? "Elysium mainnet ·" : "Local fork · Test funds only ·"}{" "}
          Estimated gas {gas.toLocaleString("en-US")}
        </p>
      </div>
      <button className="primary" onClick={confirm}>
        {labels[step]}
      </button>
    </Modal>
  );
}

export function BatchPayments({ config, session, account, snapshot }: Props) {
  const [selected, setSelected] = useState<bigint[]>([]);
  const [review, setReview] = useState<Review>();
  const [busy, setBusy] = useState(false);
  const notify = useTransactionNotice();
  if (!snapshot) return null;
  const { assigned, unassigned } = payerInvoices(
    snapshot.rows,
    account.address,
  );
  const eligible = [...assigned, ...unassigned].filter(
    (row) => row.status === "Open",
  );
  if (eligible.length < 2) return null;
  const items = eligible
    .filter((row) => selected.includes(row.id))
    .map(({ id, invoice: { terms, recipient } }) => ({ id, terms, recipient }))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const total = items.reduce((sum, item) => sum + item.terms.shares, 0n);
  const blocked = busy || session.blocked;
  async function check(current: ReviewSnapshot) {
    setBusy(true);
    try {
      const allowed = await batchAllowance(
        config,
        account.address,
        current.block,
      );
      const action: BatchAction = { kind: "batch", items, total, allowed };
      const gas = await simulate(config, account.address, action);
      setReview({ snapshot: current, action, gas });
    } catch (error) {
      notify(explain(error), "attention");
      session.refresh();
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="teamTotals" aria-label="Batch payment">
      <h2>Pay invoices together</h2>
      <p>
        Choose at least two invoices. All selected payments must succeed
        together.
      </p>
      {eligible.map(({ id, invoice }) => (
        <label key={String(id)} className="includeUnassigned">
          <input
            type="checkbox"
            disabled={blocked}
            checked={selected.includes(id)}
            onChange={() =>
              setSelected((ids) =>
                ids.includes(id)
                  ? ids.filter((value) => value !== id)
                  : [...ids, id],
              )
            }
          />
          <span>
            Invoice #{String(id)} · {display(invoice.terms.shares)} Compute ·{" "}
            {short(invoice.recipient)}
            {invoice.terms.expectedPayer === zeroAddress ? " · Unassigned" : ""}
          </span>
        </label>
      ))}
      <p aria-live="polite">
        {items.length} selected · {display(total)} Compute
      </p>
      <button
        className="primary"
        disabled={blocked || items.length < 2}
        onClick={() => void check(snapshot)}
      >
        {busy ? "Checking batch…" : "Review batch"}
      </button>
      {review?.snapshot === snapshot && !blocked && (
        <Confirmation
          review={review}
          account={account}
          config={config}
          close={() => setReview(undefined)}
          confirm={() => {
            setReview(undefined);
            void session.send(account, review.action);
          }}
        />
      )}
    </section>
  );
}
