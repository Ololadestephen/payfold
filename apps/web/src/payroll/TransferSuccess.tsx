import { CircleCheck } from "lucide-react";
import type { Address, Hex } from "viem";
import { display } from "../amounts";
import { MAINNET } from "../network/release";
import { TxHash } from "../ui";
import { decimals, type Currency, type verifyTransfer } from "./transfer";

export type CompletedTransfer = {
  currency: Currency;
  amountText: string;
  giftText?: string;
  to: Address;
  email?: string;
  hash: Hex;
  finalized: boolean;
  emailId?: string;
  mailStatus?: string | null;
  mailNotice?: string;
  mailRetryable?: boolean;
};

export type ApprovedStep = {
  step: "approve" | "revoke";
  hash: Hex;
};

export type VerifiedTransfer = Awaited<ReturnType<typeof verifyTransfer>>;

export type TransferOutcome =
  | { kind: "reverted"; message: string; hash: Hex }
  | { kind: "step"; step: "approve" | "revoke"; message: string; hash: Hex }
  | { kind: "sent"; message: string; completed: CompletedTransfer };

export function describeTransferOutcome(
  result: VerifiedTransfer,
  reviewActionLabel: string,
): TransferOutcome {
  if (result.status === "reverted") {
    const message =
      result.step === "send" && (result.order.nativeGift ?? 0n) > 0n
        ? "Transfer reverted. No Compute or HYPE moved. You can remove the HYPE gift and review again."
        : "Transfer reverted. No payment was made.";
    return { kind: "reverted", message, hash: result.hash };
  }
  if (result.step === "approve" || result.step === "revoke") {
    const pendingFinality = result.finalized === false;
    const message =
      result.step === "approve"
        ? (pendingFinality
            ? "Compute approval included on Elysium (awaiting finality)."
            : "Compute approval confirmed.") +
          ` Click ${reviewActionLabel} to send Compute and HYPE.`
        : (pendingFinality
            ? "Previous Compute approval cleared on Elysium (awaiting finality)."
            : "Previous Compute approval cleared.") +
          " Review again to continue.";
    return { kind: "step", step: result.step, message, hash: result.hash };
  }
  const { order } = result;
  const amountText = display(order.value, decimals[order.currency]);
  const giftText =
    order.nativeGift && order.nativeGift > 0n
      ? display(order.nativeGift)
      : undefined;
  const giftSuffix = giftText ? " + " + giftText + " HYPE" : "";
  const message =
    amountText +
    " " +
    order.currency +
    giftSuffix +
    (result.finalized === false
      ? " included on Elysium (awaiting finality)."
      : " sent.");
  return {
    kind: "sent",
    message,
    completed: {
      currency: order.currency,
      amountText,
      giftText,
      to: order.to,
      hash: result.hash,
      finalized: result.finalized !== false,
    },
  };
}

export function StepApprovedNotice({
  approved,
  buttonLabel,
}: {
  approved: ApprovedStep;
  buttonLabel: string;
}) {
  const isApprove = approved.step === "approve";
  return (
    <div className="transferStepDone" role="status">
      <CircleCheck size={18} aria-hidden />
      <div>
        <strong>
          {isApprove
            ? "Step 1 of 2 complete: Compute approved."
            : "Previous Compute approval cleared."}
        </strong>
        <p>
          {isApprove
            ? `Click ${buttonLabel} below to finish sending your payment.`
            : `Click ${buttonLabel} below to approve the exact amount.`}
        </p>
        <TxHash hash={approved.hash} label="approval transaction hash" />
      </div>
    </div>
  );
}

export function TransferSuccess({
  completed,
  busy = false,
  onSendAgain,
  onRetryEmail,
}: {
  completed: CompletedTransfer;
  busy?: boolean;
  onSendAgain: () => void;
  onRetryEmail?: () => void;
}) {
  const {
    currency,
    amountText,
    giftText,
    to,
    email,
    hash,
    finalized,
    mailStatus,
    mailNotice,
    mailRetryable,
  } = completed;
  return (
    <div className="transferSuccess" role="region" aria-label="Transfer summary">
      <div className="transferSuccessHead">
        <CircleCheck size={28} aria-hidden />
        <div>
          <h2>Transfer successful</h2>
          <p className="hint">
            {finalized
              ? MAINNET
                ? "Confirmed on Elysium."
                : "Confirmed."
              : "Included on Elysium (awaiting finality)."}
          </p>
        </div>
      </div>

      <dl className="connection">
        <dt>Amount sent</dt>
        <dd>
          <strong>
            {amountText} {currency}
            {giftText ? ` + ${giftText} HYPE` : ""}
          </strong>
        </dd>
        {email && (
          <>
            <dt>Recipient email</dt>
            <dd>{email}</dd>
          </>
        )}
        <dt>Recipient wallet</dt>
        <dd className="wallet-address">{to}</dd>
        <dt>Transaction</dt>
        <dd className="transferSuccessTx">
          <TxHash full hash={hash} label="completed transfer hash" />
          <a className="textLink" href={"#/transaction/" + hash}>
            View receipt
          </a>
        </dd>
      </dl>

      {email && mailStatus === "Submitted" && !mailNotice && (
        <p className="hint">Notification email sent to {email}.</p>
      )}
      {mailNotice && <p role="status">{mailNotice}</p>}
      {mailRetryable && onRetryEmail && (
        <button
          type="button"
          className="outline"
          disabled={busy}
          onClick={onRetryEmail}
        >
          Check &amp; send notification email
        </button>
      )}

      <div className="transferSuccessActions">
        <button
          type="button"
          className="primary"
          disabled={busy}
          onClick={onSendAgain}
        >
          Send again
        </button>
        <a className="outline" href="#/activity">
          View activity
        </a>
      </div>
    </div>
  );
}
