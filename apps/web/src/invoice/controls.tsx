import { UsdEstimate } from "../MarketPrice";
import { useState } from "react";
import { Wallet, RefreshCw } from "lucide-react";
import { isAddressEqual } from "viem";
import { invoiceLink } from "../links";
import { display } from "../amounts";
import { CopyValue, Modal } from "../ui";
import type { Account } from "../account";
import { client } from "../network/local";
import type { Config } from "../network/protocol";
import { GasGiftOption } from "../payroll/GasGiftOption";
import { parseOptionalGift } from "../payroll/gasGift";
import type { Snapshot } from "./read";
import type { Session } from "../settlement/session";
import { simulate } from "../settlement/transactions";
import { explain } from "../network/errors";

export type InvoiceProps = {
  config: Config;
  id: bigint;
  data: Snapshot;
  account?: Account;
  connect: () => void;
  session: Pick<Session, "blocked" | "send" | "refresh" | "setMessage">;
};
const titles = {
  approve: "Approve shares",
  revoke: "Clear previous approval",
  pay: "Pay invoice",
  cancel: "Cancel invoice",
};

export function InvoiceControls({
  config,
  id,
  data,
  account,
  connect,
  session,
  label,
}: InvoiceProps & { label: string }) {
  const { invoice, action, wallet, gas } = data;
  const [confirm, setConfirm] = useState<
    "cancel" | "approve" | "revoke" | "pay"
  >();
  const [cancelGas, setCancelGas] = useState<bigint>();
  const [payGas, setPayGas] = useState<bigint>();
  const [payFee, setPayFee] = useState<bigint>();
  const [giftEnabled, setGiftEnabled] = useState(false);
  const [giftText, setGiftText] = useState("");
  const [reviewedGift, setReviewedGift] = useState(0n);
  const { terms, recipient, status, successor } = invoice;
  const owner = account && isAddressEqual(account.address, recipient);
  const quantity = display(terms.shares) + " Compute";
  const valid = confirm === "cancel" ? owner : confirm === action;
  const approved = wallet && wallet.allowance > 0n;
  async function reviewPay() {
    if (!account) return;
    try {
      const giftWei = giftEnabled ? parseOptionalGift(giftText) : 0n;
      const [simGas, gasPrice, nativeBalance] = await Promise.all([
        giftWei > 0n
          ? simulate(config, account.address, {
              kind: "pay",
              id,
              nativeGift: giftWei,
            })
          : Promise.resolve(gas ?? 0n),
        client.getGasPrice().catch(() => undefined),
        client.getBalance({ address: account.address }).catch(() => undefined),
      ]);
      const fee =
        gasPrice !== undefined && simGas > 0n
          ? (simGas + simGas / 5n) * gasPrice
          : undefined;
      const needed = (fee ?? 0n) + giftWei;
      if (
        nativeBalance !== undefined &&
        needed > 0n &&
        nativeBalance < needed
      ) {
        throw Error(
          nativeBalance === 0n
            ? "You need HYPE on Elysium to cover network fees for this payment."
            : `Your wallet has ${display(nativeBalance)} HYPE, which is below the estimated ${display(needed)} HYPE needed.`,
        );
      }
      setPayGas(simGas || gas);
      setPayFee(fee);
      setReviewedGift(giftWei);
      setConfirm("pay");
    } catch (error) {
      session.setMessage(explain(error));
    }
  }
  async function cancel() {
    if (!account) return;
    try {
      setCancelGas(
        await simulate(config, account.address, { kind: "cancel", id }),
      );
      setConfirm("cancel");
    } catch (error) {
      session.setMessage(explain(error));
    }
  }
  if (status === 1)
    return data.receipt ? null : (
      <button className="outline wide" onClick={session.refresh}>
        <RefreshCw />
        Verify settlement
      </button>
    );
  return (
    <>
      {approved && (
        <p className="hint">
          Current allowance of {display(wallet.allowance)} Compute.{" "}
          {status !== 0 || data.failure
            ? "Approval can remain after cancellation or failure. Manage it in your wallet."
            : ""}
        </p>
      )}
      {status === 3 ? (
        <div className="stack">
          <strong>This invoice was replaced</strong>
          <a className="primary" href={invoiceLink(config, successor)}>
            Review new invoice
          </a>
        </div>
      ) : status !== 0 ? (
        <p>This invoice is {label.toLowerCase()} and cannot be paid.</p>
      ) : owner ? (
        <div className="stack">
          <a className="primary" href={invoiceLink(config, id) + "/replace"}>
            Replace invoice
          </a>
          <button
            className="quiet danger"
            disabled={session.blocked}
            onClick={cancel}
          >
            Cancel invoice
          </button>
        </div>
      ) : !account ? (
        <button className="primary" onClick={connect}>
          <Wallet />
          Sign in
        </button>
      ) : action ? (
        <>
          <p className="row">
            <strong>
              {action === "revoke"
                ? "Clear existing approval first"
                : action === "approve"
                  ? "Approval required"
                  : "Ready to submit"}
            </strong>
            <span>Est. gas {gas?.toLocaleString("en-US")}</span>
          </p>
          {action === "pay" && (
            <GasGiftOption
              id={"invoice-gas-" + String(id)}
              recipient={recipient}
              enabled={giftEnabled}
              value={giftText}
              disabled={session.blocked}
              onToggle={(next, suggested) => {
                setGiftEnabled(next);
                setGiftText(next ? giftText || suggested || "" : "");
                setConfirm(undefined);
              }}
              onChange={(value) => {
                setGiftText(value);
                setConfirm(undefined);
              }}
            />
          )}
          <button
            className="primary"
            disabled={session.blocked}
            onClick={() => {
              if (action === "pay") void reviewPay();
              else setConfirm(action);
            }}
          >
            {titles[action]}
          </button>
        </>
      ) : (
        <button className="outline wide" onClick={session.refresh}>
          <RefreshCw />
          Recheck invoice
        </button>
      )}
      {confirm && account && valid && status === 0 && (
        <Modal title={titles[confirm]} onClose={() => setConfirm(undefined)}>
          {confirm !== "cancel" && <UsdEstimate shares={terms.shares} />}
          <p>
            {confirm === "approve"
              ? `Allow Payfold to spend exactly ${quantity}. You’ll sign the payment separately. If it fails, the approval may remain.`
              : confirm === "revoke"
                ? `Clear your existing ${wallet ? display(wallet.allowance) + " " : ""}Compute approval to Payfold before approving exactly ${quantity}.`
                : confirm === "pay"
                  ? reviewedGift > 0n
                    ? `Spend ${quantity} plus ${display(reviewedGift)} HYPE for the recipient on invoice #${id}. If either transfer fails, neither is sent. You may still pay a network fee.`
                    : `Spend ${quantity} on invoice #${id}. Payment can fail if conditions change.`
                  : `Cancel invoice #${id}? This cannot be undone.`}
          </p>
          <div className="detailList">
            <span>
              {confirm === "approve" || confirm === "revoke"
                ? "Spender"
                : "Recipient"}
            </span>
            <CopyValue
              full
              label="destination"
              value={
                confirm === "approve" || confirm === "revoke"
                  ? config.address
                  : recipient
              }
            />
            {confirm === "pay" && reviewedGift > 0n && (
              <>
                <span>Extra HYPE gift</span>
                <strong>{display(reviewedGift)} HYPE</strong>
              </>
            )}
            <span>Signing with {account.name}</span>
            <CopyValue full label="account" value={account.address} />
          </div>
          <p className="hint">
            {confirm === "pay" && payFee !== undefined
              ? `Estimated network fee ${display(payFee)} HYPE (${(payGas ?? gas)?.toLocaleString("en-US")} gas)${reviewedGift > 0n ? ` · Total estimated HYPE spend ${display(payFee + reviewedGift)} HYPE` : ""}`
              : `Estimated gas ${(confirm === "cancel" ? cancelGas : (payGas ?? gas))?.toLocaleString("en-US")}`}
          </p>
          <button
            className="primary"
            disabled={session.blocked}
            onClick={() => {
              setConfirm(undefined);
              void session.send(
                account,
                confirm === "pay" && reviewedGift > 0n
                  ? { kind: "pay", id, nativeGift: reviewedGift }
                  : { kind: confirm, id },
              );
            }}
          >
            Confirm{" "}
            {confirm === "approve"
              ? "approval"
              : confirm === "revoke"
                ? "revocation"
                : confirm === "pay"
                  ? "payment"
                  : "cancellation"}
          </button>
        </Modal>
      )}
    </>
  );
}
