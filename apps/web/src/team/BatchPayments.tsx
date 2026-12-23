import { MAINNET } from "../network/release";
import { useState } from "react";
import { zeroAddress } from "viem";
import type { Account } from "../account";
import { display } from "../amounts";
import { explain } from "../network/errors";
import { client } from "../network/local";
import { assets, type Config } from "../network/protocol";
import { parseOptionalGift, repeatedDestinations } from "../payroll/gasGift";
import {
  batchAllowance,
  batchStep,
  batchTotalGifts,
  type BatchAction,
  type BatchItem,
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
type Review = {
  action: BatchAction;
  gas: bigint;
  estimatedFee?: bigint;
  snapshot: ReviewSnapshot;
};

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
  const { action, gas, estimatedFee } = review;
  const step = batchStep(action);
  const totalGifts = batchTotalGifts(action.items);
  const totalNativeSpend =
    estimatedFee !== undefined
      ? (step === "pay" ? totalGifts : 0n) + estimatedFee
      : undefined;
  const titles = {
    approve: "Approve batch",
    pay: "Pay invoices",
    revoke: "Clear previous approval",
  };
  const labels = {
    approve: "Approve " + display(action.total) + " Compute",
    pay:
      totalGifts > 0n
        ? "Pay " + action.items.length + " invoices + " + display(totalGifts) + " HYPE"
        : "Pay " + action.items.length + " invoices",
    revoke: "Clear approval",
  };
  return (
    <Modal title={titles[step]} onClose={close}>
      <div className="batchDetails">
        <strong>
          {display(action.total)} Compute
          {totalGifts > 0n ? ` + ${display(totalGifts)} HYPE` : ""} across{" "}
          {action.items.length} invoices
        </strong>
        <p>From {account.address}</p>
        <p>Payfold contract {config.address}</p>
        {action.items.map(({ id, recipient, terms, nativeGift }) => (
          <section key={String(id)}>
            <strong>
              #{String(id)} · {display(terms.shares)} Compute
              {nativeGift && nativeGift > 0n
                ? ` + ${display(nativeGift)} HYPE`
                : ""}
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
            <p>
              Extra HYPE gift ·{" "}
              {nativeGift && nativeGift > 0n
                ? `${display(nativeGift)} HYPE`
                : "0 HYPE"}
            </p>
          </section>
        ))}
        <dl className="connection">
          <dt>Total HYPE gifts</dt>
          <dd>{display(totalGifts)} HYPE</dd>
          <dt>Estimated sender network fee</dt>
          <dd>
            {estimatedFee !== undefined
              ? `${display(estimatedFee)} HYPE (${gas.toLocaleString("en-US")} gas)`
              : `${gas.toLocaleString("en-US")} gas (paid in HYPE)`}
          </dd>
          {totalNativeSpend !== undefined && (
            <>
              <dt>Total estimated HYPE spend</dt>
              <dd>{display(totalNativeSpend)} HYPE</dd>
            </>
          )}
        </dl>
        <p>
          {step === "pay"
            ? "All payouts and HYPE gifts must succeed together. If any transfer fails, the entire batch reverts while network fees may still be spent and the prior approval may remain. Remove a rejected gift and review again if needed."
            : step === "approve"
              ? "Approve exactly this Compute total. Review again to pay in a separate transaction."
              : "The current allowance of " +
                display(action.allowed) +
                " Compute differs from this total. Clear it before approving the new amount."}
        </p>
        <p className="hint">
          {MAINNET ? "Elysium mainnet" : "Local fork · Test funds only"}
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
  const [gasOpen, setGasOpen] = useState(false);
  const [bulkGift, setBulkGift] = useState("");
  const [giftsById, setGiftsById] = useState<Record<string, string>>({});
  const [giftError, setGiftError] = useState("");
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

  const baseItems = eligible
    .filter((row) => selected.includes(row.id))
    .map(({ id, invoice: { terms, recipient } }) => ({ id, terms, recipient }))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const total = baseItems.reduce((sum, item) => sum + item.terms.shares, 0n);
  const duplicates = repeatedDestinations(baseItems);
  const blocked = busy || session.blocked;

  let previewTotalGifts = 0n;
  let invalidGift = false;
  if (gasOpen) {
    for (const item of baseItems) {
      try {
        previewTotalGifts += parseOptionalGift(
          giftsById[String(item.id)] ?? "",
        );
      } catch {
        invalidGift = true;
      }
    }
  }

  function applyBulkToSelected() {
    try {
      const wei = parseOptionalGift(bulkGift);
      const formatted = wei > 0n ? display(wei) : "";
      setGiftsById((prev) => {
        const next = { ...prev };
        for (const item of baseItems) {
          next[String(item.id)] = formatted;
        }
        return next;
      });
      setGiftError("");
      setReview(undefined);
    } catch (error) {
      setGiftError(explain(error));
    }
  }

  function clearAllGifts() {
    setBulkGift("");
    setGiftsById({});
    setGiftError("");
    setReview(undefined);
  }

  async function check(current: ReviewSnapshot) {
    setBusy(true);
    setGiftError("");
    try {
      const items: BatchItem[] = baseItems.map((item) => {
        const gift = gasOpen
          ? parseOptionalGift(giftsById[String(item.id)] ?? "")
          : 0n;
        return gift > 0n ? { ...item, nativeGift: gift } : item;
      });
      const totalGifts = batchTotalGifts(items);
      const [allowed, gasPrice, nativeBalance] = await Promise.all([
        batchAllowance(config, account.address, current.block),
        client.getGasPrice().catch(() => undefined),
        client
          .getBalance({ address: account.address, blockNumber: current.block })
          .catch(() => undefined),
      ]);
      const action: BatchAction = { kind: "batch", items, total, allowed };
      const step = batchStep(action);
      const gas = await simulate(config, account.address, action);
      const estimatedFee =
        gasPrice !== undefined ? (gas + gas / 5n) * gasPrice : undefined;
      const requiredNative =
        estimatedFee !== undefined
          ? (step === "pay" ? totalGifts : 0n) + estimatedFee
          : step === "pay"
            ? totalGifts
            : 0n;
      if (nativeBalance !== undefined && nativeBalance < requiredNative) {
        throw Error(
          nativeBalance === 0n
            ? "You need HYPE on Elysium to cover network fees and any HYPE gifts."
            : `Your wallet has ${display(nativeBalance)} HYPE, which is below the estimated ${display(requiredNative)} HYPE needed.`,
        );
      }
      if (
        step !== "pay" &&
        totalGifts > 0n &&
        nativeBalance !== undefined &&
        estimatedFee !== undefined &&
        nativeBalance < totalGifts + estimatedFee
      ) {
        throw Error(
          `Your wallet has ${display(nativeBalance)} HYPE, which won’t cover ${display(totalGifts)} HYPE in gifts plus network fees. Lower or clear gifts before approving.`,
        );
      }
      setReview({ snapshot: current, action, gas, estimatedFee });
    } catch (error) {
      const msg = explain(error);
      setGiftError(msg);
      notify(msg, "attention");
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
            onChange={() => {
              setReview(undefined);
              setSelected((ids) =>
                ids.includes(id)
                  ? ids.filter((value) => value !== id)
                  : [...ids, id],
              );
            }}
          />
          <span>
            Invoice #{String(id)} · {display(invoice.terms.shares)} Compute ·{" "}
            {short(invoice.recipient)}
            {invoice.terms.expectedPayer === zeroAddress ? " · Unassigned" : ""}
          </span>
        </label>
      ))}

      {baseItems.length >= 2 && (
        <div className="gasGiftBox">
          <label className="includeUnassigned" htmlFor="batch-gas-toggle">
            <input
              id="batch-gas-toggle"
              type="checkbox"
              disabled={blocked}
              checked={gasOpen}
              onChange={(e) => {
                setGasOpen(e.target.checked);
                if (!e.target.checked) clearAllGifts();
                setReview(undefined);
              }}
            />
            <span>Include gas for recipients (optional HYPE gifts)</span>
          </label>

          {gasOpen && (
            <div className="batchGasControls">
              <div className="batchGasBulk">
                <label htmlFor="batch-gas-bulk">
                  Bulk HYPE for selected recipients
                  <input
                    id="batch-gas-bulk"
                    inputMode="decimal"
                    autoComplete="off"
                    disabled={blocked}
                    placeholder="0.001"
                    value={bulkGift}
                    onChange={(e) => setBulkGift(e.target.value)}
                  />
                </label>
                <button
                  type="button"
                  className="outline"
                  disabled={blocked}
                  onClick={applyBulkToSelected}
                >
                  Apply to selected
                </button>
                <button
                  type="button"
                  className="textLink"
                  disabled={blocked}
                  onClick={clearAllGifts}
                >
                  Clear all
                </button>
              </div>

              {duplicates.length > 0 && (
                <p role="status" className="hint">
                  Repeated destination{" "}
                  {duplicates.map((addr) => short(addr)).join(", ")} appears in
                  multiple selected invoices. Check per-invoice HYPE amounts to
                  avoid topping up the same wallet twice.
                </p>
              )}

              {baseItems.map((item) => {
                const key = String(item.id);
                return (
                  <div key={key} className="batchGasRow">
                    <label htmlFor={"batch-gift-" + key}>
                      Invoice #{key} ({short(item.recipient)}) · Extra HYPE
                      <input
                        id={"batch-gift-" + key}
                        inputMode="decimal"
                        autoComplete="off"
                        disabled={blocked}
                        placeholder="0"
                        value={giftsById[key] ?? ""}
                        onChange={(e) => {
                          setGiftsById((prev) => ({
                            ...prev,
                            [key]: e.target.value,
                          }));
                          setGiftError("");
                          setReview(undefined);
                        }}
                      />
                    </label>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {giftError && <p role="alert">{giftError}</p>}

      <p aria-live="polite">
        {baseItems.length} selected · {display(total)} Compute
        {gasOpen && !invalidGift && previewTotalGifts > 0n
          ? ` + ${display(previewTotalGifts)} HYPE`
          : ""}
      </p>
      <button
        className="primary"
        disabled={blocked || baseItems.length < 2 || invalidGift}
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
