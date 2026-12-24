import { MAINNET } from "../network/release";
import type { Account } from "../account";
import { useEffect, useState } from "react";
import { type Address } from "viem";
import { display } from "../amounts";
import { UsdEstimate } from "../MarketPrice";
import { useTransactionNotice } from "../TransactionNotice";
import { usePortfolioWallet } from "../contributor/portfolio/WalletContext";
import { explain } from "../network/errors";
import type { Config } from "../network/local";
import { Modal, TxHash } from "../ui";
import { GasGiftOption } from "./GasGiftOption";
import {
  isLowNativeBalance,
  parseOptionalGift,
  suggestedGasGift,
  type RecipientGasInfo,
} from "./gasGift";
import {
  decimals,
  pendingTransfer,
  reviewTransfer,
  submitTransfer,
  verifyTransfer,
  walletFunds,
  type Currency,
} from "./transfer";
import "./payroll.css";

export type TransferReview = Awaited<ReturnType<typeof reviewTransfer>>;
export type PendingSavedTransfer = NonNullable<
  ReturnType<typeof pendingTransfer>
>;

export function TransferReviewModal({
  currency,
  from,
  review,
  email,
  busy,
  onClose,
  onConfirm,
}: {
  currency: Currency;
  from: Address;
  review: TransferReview;
  email?: string;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const format = (value: bigint) => display(value, decimals[currency]);
  const gift = review.order.nativeGift ?? 0n;
  const step = review.step ?? "send";
  const title =
    step === "approve"
      ? "Approve Compute for transfer"
      : step === "revoke"
        ? "Clear previous Compute approval"
        : "Send " + currency;
  const confirmLabel =
    step === "approve"
      ? "Approve " + format(review.order.value) + " Compute"
      : step === "revoke"
        ? "Clear approval"
        : gift > 0n
          ? "Confirm transfer & HYPE gift"
          : "Confirm transfer";
  const totalNative =
    review.estimatedFee !== undefined
      ? (step === "send" ? gift : 0n) + review.estimatedFee
      : undefined;

  return (
    <Modal title={title} onClose={onClose}>
      <h3>
        {format(review.order.value)} {currency}
        {gift > 0n && ` + ${display(gift)} HYPE`}
      </h3>
      {currency === "Compute" && <UsdEstimate shares={review.order.value} />}
      {email && (
        <p className="wallet-address">
          Check <strong>{email}</strong> carefully. This transfer is final even
          if they never sign in.
        </p>
      )}
      <dl className="connection">
        <dt>Sender</dt>
        <dd className="wallet-address">From {from}</dd>
        <dt>Recipient</dt>
        <dd className="wallet-address">To {review.order.to}</dd>
        {currency === "Compute" && (
          <>
            <dt>Extra HYPE gift</dt>
            <dd>{gift > 0n ? `${display(gift)} HYPE` : "None"}</dd>
          </>
        )}
        <dt>Network</dt>
        <dd>
          {MAINNET ? "Elysium mainnet" : "Local Elysium fork (test funds only)"}
        </dd>
        <dt>Estimated sender fee</dt>
        <dd>
          {review.estimatedFee !== undefined
            ? `${display(review.estimatedFee)} HYPE (${review.gas.toLocaleString("en-US")} gas)`
            : review.gas !== undefined
              ? `${review.gas.toLocaleString("en-US")} gas (paid in HYPE)`
              : "Paid separately in HYPE"}
        </dd>
        {totalNative !== undefined && (
          <>
            <dt>Total estimated HYPE spend</dt>
            <dd>{display(totalNative)} HYPE</dd>
          </>
        )}
      </dl>
      <p>
        {step === "approve"
          ? "Approve the exact Compute amount first. You’ll sign the transfer separately."
          : step === "revoke"
            ? "Clear the previous Payfold Compute approval before approving this exact amount."
            : gift > 0n
              ? "Compute and HYPE arrive together or neither is sent. If the transfer fails, you may still pay a network fee and your approval may remain."
              : "Check the full address. This transfer won’t settle any open invoices."}
      </p>
      <button className="primary" disabled={busy} onClick={onConfirm}>
        {confirmLabel}
      </button>
    </Modal>
  );
}

export function PendingTransferBox({
  pending,
  busy,
  onVerify,
}: {
  pending: PendingSavedTransfer;
  busy: boolean;
  onVerify: (hash?: string) => void;
}) {
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const hash = String(new FormData(e.currentTarget).get("hash") ?? "");
        onVerify(hash);
      }}
    >
      <p>
        Check the previous {pending.order.currency} transfer to{" "}
        {pending.order.to} before sending again.
      </p>
      {pending.hash ? (
        <TxHash full hash={pending.hash} label="pending transfer hash" />
      ) : (
        <label>
          Transaction hash from your wallet
          <input required name="hash" />
        </label>
      )}
      <button className="outline" disabled={busy}>
        Verify transfer
      </button>
    </form>
  );
}

type Props = {
  config: Config;
  currency: Currency;
  destination?: Address;
  initial?: string;
  initialGift?: string;
  emailPayment?: {
    email: string;
    beforeSign?: (nativeGift?: string) => void;
    verified: (hash: string, nativeGift?: string) => Promise<void>;
  };
};
export function TransferForm(props: Props) {
  const { account } = usePortfolioWallet();
  if (!account) return <p>Sign in to send {props.currency}.</p>;
  return (
    <Payment
      key={[
        account.address,
        props.config.deploymentBlockHash,
        props.destination,
        props.initial,
      ].join(":")}
      {...props}
      account={account}
    />
  );
}

function Payment({
  config,
  currency,
  account,
  destination,
  initial,
  initialGift,
  emailPayment,
}: Props & { account: Account }) {
  const from = account.address;
  const [draft, setDraft] = useState({
    to: destination ?? "",
    text: initial ?? "",
    giftEnabled: initialGift !== undefined,
    giftText: initialGift ?? "",
  });
  const [balance, setBalance] = useState<bigint>();
  const [recipientGas, setRecipientGas] = useState<RecipientGasInfo>();
  const [review, setReview] =
    useState<Awaited<ReturnType<typeof reviewTransfer>>>();
  const [pending, setPending] = useState<ReturnType<typeof pendingTransfer>>();
  const [status, setStatus] = useState({ busy: false, error: "" });
  const { to, text, giftEnabled, giftText } = draft;
  const { busy, error } = status;

  const notify = useTransactionNotice();
  const format = (value: bigint) => display(value, decimals[currency]);
  useEffect(() => {
    let active = true;
    async function refresh() {
      try {
        setPending(pendingTransfer(config, from));
        const funds = await walletFunds(config, from, currency, destination);
        if (active) {
          setBalance(funds.balance);
          if (
            destination &&
            funds.recipientBalance !== undefined &&
            funds.gasPrice !== undefined
          ) {
            setRecipientGas({
              recipient: destination,
              balance: funds.recipientBalance,
              gasPrice: funds.gasPrice,
              suggested: suggestedGasGift(funds.gasPrice),
              low: isLowNativeBalance(funds.recipientBalance, funds.gasPrice),
            });
          } else {
            setRecipientGas(undefined);
          }
        }
      } catch {
        if (active)
          setStatus((s) => ({
            ...s,
            error:
              "Check your network and saved wallet activity before sending.",
          }));
      }
    }
    void refresh();
    window.addEventListener("payfold:transfer", refresh);
    return () => {
      active = false;
      window.removeEventListener("payfold:transfer", refresh);
    };
  }, [config, from, currency, destination]);
  async function run(action: () => Promise<void>) {
    setStatus({ busy: true, error: "" });
    try {
      await action();
    } catch (e) {
      const message = explain(e);
      setStatus({ busy: false, error: message });
      notify(message, "attention");
    } finally {
      setStatus((s) => ({ ...s, busy: false }));
      window.dispatchEvent(new Event("payfold:transfer"));
    }
  }
  async function verify(supplied?: string) {
    const result = await verifyTransfer(config, from, supplied);
    setPending(undefined);

    if (result.status === "reverted") {
      notify(
        result.step === "send" && (result.order.nativeGift ?? 0n) > 0n
          ? "Transfer reverted. No Compute or HYPE moved. You can remove the HYPE gift and review again."
          : "Transfer reverted. No payment was made.",
        "attention",
        result.hash,
      );
      return;
    }
    if (result.step === "approve" || result.step === "revoke") {
      const pendingFinality = result.finalized === false;
      notify(
        result.step === "approve"
          ? pendingFinality
            ? "Compute approval included on Elysium (awaiting finality). Review again to sign the payment and HYPE gift."
            : "Compute approval confirmed. Review again to sign the payment and HYPE gift."
          : pendingFinality
            ? "Previous Compute approval cleared on Elysium (awaiting finality). Review again to continue."
            : "Previous Compute approval cleared. Review again to continue.",
        "success",
        result.hash,
      );
      return;
    }
    const { order } = result;
    const giftSuffix =
      order.nativeGift && order.nativeGift > 0n
        ? " + " + display(order.nativeGift) + " HYPE"
        : "";
    notify(
      display(order.value, decimals[order.currency]) +
        " " +
        order.currency +
        giftSuffix +
        (result.finalized === false
          ? " included on Elysium (awaiting finality)."
          : " sent."),
      "success",
      result.hash,
    );
    if (emailPayment) {
      if (
        order.currency === currency &&
        order.to === destination &&
        format(order.value) === initial &&
        order.from === from
      )
        await emailPayment.verified(
          result.hash,
          order.nativeGift && order.nativeGift > 0n
            ? display(order.nativeGift)
            : undefined,
        );
      return;
    }
    setDraft({
      to: destination ?? "",
      text: "",
      giftEnabled: false,
      giftText: "",
    });
  }
  function confirm() {
    if (!review) return;
    const checked = review;
    setReview(undefined);
    void run(async () => {
      if (emailPayment?.beforeSign && (checked.step ?? "send") === "send") {
        emailPayment.beforeSign(
          checked.order.nativeGift && checked.order.nativeGift > 0n
            ? display(checked.order.nativeGift)
            : undefined,
        );
      }
      const tx = await submitTransfer(config, account, checked);
      notify(
        "Transaction signed. Waiting for Elysium confirmation…",
        "success",
        tx,
      );
      await verify(tx);
    });
  }
  return (
    <div className="payrollForm">
      {balance !== undefined && (
        <p>
          Available · {format(balance)} {currency}
        </p>
      )}
      {pending ? (
        <PendingTransferBox
          pending={pending}
          busy={busy}
          onVerify={(hash) => void run(() => verify(hash))}
        />
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              const giftWei =
                currency === "Compute" && giftEnabled
                  ? parseOptionalGift(giftText)
                  : 0n;
              setReview(
                giftWei > 0n
                  ? await reviewTransfer(
                      config,
                      from,
                      currency,
                      to,
                      text,
                      giftWei,
                    )
                  : await reviewTransfer(config, from, currency, to, text),
              );
            });
          }}
        >
          <label>
            Receiving wallet
            <input
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              required
              readOnly={!!destination}
              value={to}
              placeholder="0x…"
              onChange={(e) => {
                setDraft((d) => ({ ...d, to: e.target.value }));
                setReview(undefined);
              }}
            />
          </label>
          <label>
            {currency} amount
            <input
              inputMode="decimal"
              required
              readOnly={!!emailPayment}
              value={text}
              placeholder="0.00"
              onChange={(e) => {
                setDraft((d) => ({ ...d, text: e.target.value }));
                setReview(undefined);
              }}
            />
          </label>
          {currency === "Compute" && (
            <GasGiftOption
              id={"transfer-gas-" + (destination ?? "direct")}
              recipient={to}
              gasInfo={recipientGas}
              skipLookup={!!destination}
              enabled={giftEnabled}
              value={giftText}
              disabled={busy}
              onToggle={(next, suggested) => {
                setDraft((d) => ({
                  ...d,
                  giftEnabled: next,
                  giftText: next ? d.giftText || suggested || "" : "",
                }));
                setReview(undefined);
              }}
              onChange={(value) => {
                setDraft((d) => ({ ...d, giftText: value }));
                setReview(undefined);
              }}
            />
          )}
          {currency === "USDC" && !!balance && (
            <button
              type="button"
              className="textLink"
              disabled={busy}
              onClick={() => setDraft((d) => ({ ...d, text: format(balance) }))}
            >
              Use all USDC
            </button>
          )}
          <button className="primary" disabled={busy || !!review}>
            Review {currency} transfer
          </button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      {busy && <p role="status">Checking transfer…</p>}
      {review && (
        <TransferReviewModal
          currency={currency}
          from={from}
          review={review}
          email={emailPayment?.email}
          busy={busy}
          onClose={() => setReview(undefined)}
          onConfirm={confirm}
        />
      )}
    </div>
  );
}
