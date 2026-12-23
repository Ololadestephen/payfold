import { MAINNET } from "../network/release";
import type { Account } from "../account";
import { useEffect, useState } from "react";
import { type Address } from "viem";
import { display } from "../amounts";
import { useTransactionNotice } from "../TransactionNotice";
import { usePortfolioWallet } from "../contributor/portfolio/WalletContext";
import { explain } from "../network/errors";
import type { Config } from "../network/local";
import { Modal } from "../ui";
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

type Props = {
  config: Config;
  currency: Currency;
  destination?: Address;
  initial?: string;
  emailPayment?: { email: string; verified: (hash: string) => Promise<void> };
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
  emailPayment,
}: Props & { account: Account }) {
  const from = account.address;
  const [to, setTo] = useState<string>(destination ?? "");
  const [text, setText] = useState(initial ?? "");
  const [balance, setBalance] = useState<bigint>();
  const [review, setReview] =
    useState<Awaited<ReturnType<typeof reviewTransfer>>>();
  const [pending, setPending] = useState<ReturnType<typeof pendingTransfer>>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const notify = useTransactionNotice();
  const format = (value: bigint) => display(value, decimals[currency]);
  useEffect(() => {
    let active = true;
    async function refresh() {
      try {
        setPending(pendingTransfer(config, from));
        const funds = await walletFunds(config, from, currency);
        if (active) setBalance(funds.balance);
      } catch {
        if (active)
          setError(
            "Check your network and saved wallet activity before sending.",
          );
      }
    }
    void refresh();
    window.addEventListener("payfold:transfer", refresh);
    return () => {
      active = false;
      window.removeEventListener("payfold:transfer", refresh);
    };
  }, [config, from, currency]);
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      const message = explain(e);
      setError(message);
      notify(message, "attention");
    } finally {
      setBusy(false);
      window.dispatchEvent(new Event("payfold:transfer"));
    }
  }
  async function verify(supplied?: string) {
    const result = await verifyTransfer(config, from, supplied);
    setPending(undefined);

    if (result.status === "reverted") {
      notify(
        "Transfer reverted. No payment was made.",
        "attention",
        result.hash,
      );
      return;
    }
    const { order } = result;
    notify(
      display(order.value, decimals[order.currency]) +
        " " +
        order.currency +
        " sent.",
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
        await emailPayment.verified(result.hash);
      return;
    }
    setText("");
    if (!destination) setTo("");
  }
  function confirm() {
    if (!review) return;
    const checked = review;
    setReview(undefined);
    void run(async () => {
      const tx = await submitTransfer(config, account, checked);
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
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const hash = String(
              new FormData(e.currentTarget).get("hash") ?? "",
            );
            void run(() => verify(hash));
          }}
        >
          <p>
            Check the previous {pending.order.currency} transfer to{" "}
            {pending.order.to} before sending again.
          </p>
          {!pending.hash && (
            <label>
              Transaction hash from your wallet
              <input required name="hash" />
            </label>
          )}
          <button className="outline" disabled={busy}>
            Verify transfer
          </button>
        </form>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () =>
              setReview(await reviewTransfer(config, from, currency, to, text)),
            );
          }}
        >
          <label>
            Receiving wallet
            <input
              autoComplete="off"
              required
              readOnly={!!destination}
              value={to}
              placeholder="0x…"
              onChange={(e) => setTo(e.target.value)}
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
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          {currency === "USDC" && !!balance && (
            <button
              type="button"
              className="textLink"
              disabled={busy}
              onClick={() => setText(format(balance))}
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
        <Modal title={"Send " + currency} onClose={() => setReview(undefined)}>
          <h3>
            {format(review.order.value)} {currency}
          </h3>
          {emailPayment && (
            <p className="wallet-address">
              Check {emailPayment.email} carefully. This transfer is final even
              if they never sign in.
            </p>
          )}
          <p className="wallet-address">From {from}</p>
          <p className="wallet-address">To {review.order.to}</p>
          <p>
            {MAINNET
              ? "Elysium mainnet."
              : "Local Elysium fork · Test funds only."}{" "}
            Check the full address. This sends tokens directly, independently of
            any invoices.
          </p>
          <button className="primary" disabled={busy} onClick={confirm}>
            Confirm transfer
          </button>
        </Modal>
      )}
    </div>
  );
}
