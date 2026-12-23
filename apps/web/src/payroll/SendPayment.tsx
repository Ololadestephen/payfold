import { useEffect, useState, type FormEvent } from "react";
import { Send } from "lucide-react";
import type { Account } from "../account";
import { amount, display } from "../amounts";
import { PriceSource, UsdEstimate, useMarketPrice } from "../MarketPrice";
import { useTransactionNotice } from "../TransactionNotice";
import { explain } from "../network/errors";
import { MAINNET, SANDBOX, type Config } from "../network/local";
import {
  teamApi,
  TeamFailure,
  type Directory,
  type EmailPayment,
} from "../team/directory/api";
import { EmailPaymentList } from "../team/directory/EmailPayroll";
import {
  classifyDestination,
  resolveComputeAmount,
  type AmountMode,
} from "./destination";
import { GasGiftOption } from "./GasGiftOption";
import { parseOptionalGift } from "./gasGift";
import {
  decimals,
  pendingTransfer,
  reviewTransfer,
  submitTransfer,
  verifyTransfer,
  walletFunds,
} from "./transfer";
import {
  PendingTransferBox,
  TransferForm,
  TransferReviewModal,
  type TransferReview,
} from "./TransferForm";
import "./payroll.css";

type Props = {
  config: Config;
  account?: Account;
  connect: () => void;
};

export function SendPayment({ config, account, connect }: Props) {
  const price = useMarketPrice();
  const notify = useTransactionNotice();
  const [recipientInput, setRecipientInput] = useState("");
  const [amountInput, setAmountInput] = useState("");
  const [mode, setMode] = useState<AmountMode>("Compute");
  const [giftEnabled, setGiftEnabled] = useState(false);
  const [giftText, setGiftText] = useState("");
  const [balance, setBalance] = useState<bigint>();
  const [pending, setPending] = useState<ReturnType<typeof pendingTransfer>>();
  const [review, setReview] = useState<TransferReview>();
  const [directory, setDirectory] = useState<Directory>();
  const [directoryError, setDirectoryError] = useState("");
  const [emailDraft, setEmailDraft] = useState<EmailPayment>();
  const [emailNotice, setEmailNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const available = !SANDBOX && !!(config.fixedTerm || config.lendingOracle);
  const destination = classifyDestination(recipientInput);
  const isEmail = destination.kind === "email";

  let previewShares: bigint | undefined;
  try {
    if (amountInput.trim()) {
      previewShares = resolveComputeAmount(amountInput, mode, price).shares;
    }
  } catch {
    // Incomplete or invalid input is validated on submit.
  }

  useEffect(() => {
    if (!account || !available) {
      setBalance(undefined);
      setPending(undefined);
      return;
    }
    const from = account.address;
    let active = true;
    async function refresh() {
      try {
        setPending(pendingTransfer(config, from));
        const funds = await walletFunds(config, from, "Compute");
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
  }, [account, available, config]);

  useEffect(() => {
    if (!account?.team || !available) {
      setDirectory(undefined);
      setDirectoryError("");
      setEmailDraft(undefined);
      return;
    }
    let active = true;
    setDirectoryError("");
    teamApi(account, config.deploymentBlockHash)
      .request("list")
      .then(
        (list) => {
          if (active) setDirectory(list);
        },
        (e) => {
          if (active) {
            setDirectory(undefined);
            setDirectoryError(
              e instanceof TeamFailure
                ? e.message
                : "Email sending is currently unavailable. You can still send directly to a wallet address.",
            );
          }
        },
      );
    return () => {
      active = false;
    };
  }, [account, available, config.deploymentBlockHash]);

  function saveEmailRow(row: EmailPayment) {
    setDirectory((current) =>
      current
        ? {
            ...current,
            payments: [
              row,
              ...(current.payments ?? []).filter((p) => p.id !== row.id),
            ],
          }
        : current,
    );
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setEmailNotice("");
    try {
      await action();
    } catch (e) {
      const message =
        e instanceof TeamFailure ? e.message : explain(e);
      setError(message);
      notify(message, "attention");
    } finally {
      setBusy(false);
      window.dispatchEvent(new Event("payfold:transfer"));
    }
  }

  async function verifyDirect(supplied?: string) {
    if (!account) return;
    const result = await verifyTransfer(config, account.address, supplied);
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
      notify(
        result.step === "approve"
          ? "Compute approval confirmed. Click Review payment to send Compute and HYPE."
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
        " sent.",
      "success",
      result.hash,
    );
    setRecipientInput("");
    setAmountInput("");
    setGiftEnabled(false);
    setGiftText("");
  }

  async function confirmEmail(id: string, hash: string, nativeGift?: string) {
    if (!account?.team) return;
    setEmailDraft(undefined);
    setBusy(true);
    setError("");
    try {
      const row = await teamApi(account, config.deploymentBlockHash).request(
        "confirmPayment",
        {
          id,
          hash: hash.trim(),
          ...(nativeGift ? { nativeGift } : {}),
        },
      );
      saveEmailRow(row);
      setRecipientInput("");
      setAmountInput("");
      setGiftEnabled(false);
      setGiftText("");
      if (row.mail === "Rejected" || row.mail === "Unconfirmed") {
        setEmailNotice(
          "Payment confirmed on-chain, but the email notification wasn’t delivered. Share the receipt link below instead of paying again.",
        );
      }
    } catch {
      setError(
        "Your transfer succeeded, but we couldn’t record or send the email notification. Don’t pay again — verify the original transaction hash under Recent email payments below.",
      );
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!account) {
      connect();
      return;
    }
    if (destination.kind === "empty") {
      setError("Enter a recipient email or Elysium wallet address.");
      return;
    }
    if (destination.kind === "invalid") {
      setError(destination.message);
      return;
    }
    let resolved: ReturnType<typeof resolveComputeAmount>;
    try {
      resolved = resolveComputeAmount(amountInput, mode, price);
    } catch (err) {
      setError(explain(err));
      return;
    }

    if (destination.kind === "wallet") {
      let giftWei = 0n;
      try {
        giftWei = giftEnabled ? parseOptionalGift(giftText) : 0n;
      } catch (err) {
        setError(explain(err));
        return;
      }
      void run(async () => {
        setReview(
          giftWei > 0n
            ? await reviewTransfer(
                config,
                account.address,
                "Compute",
                destination.value,
                resolved.text,
                giftWei,
              )
            : await reviewTransfer(
                config,
                account.address,
                "Compute",
                destination.value,
                resolved.text,
              ),
        );
      });
      return;
    }

    // Email destination: requires a verified Privy sender with email pregeneration enabled.
    if (!account.team) {
      setError(
        "Sending to an email requires signing in with a verified Privy email or Google account. Sign in with Email or Google, or enter the recipient’s wallet address directly.",
      );
      return;
    }
    if (!directory?.payments) {
      setError(
        directoryError ||
          "Email sending requires an authorized Privy sender on this network. You can still send directly to a wallet address.",
      );
      return;
    }
    const email = destination.email;
    void run(async () => {
      const row = await teamApi(account, config.deploymentBlockHash).request(
        "preparePayment",
        { email, shares: resolved.text },
      );
      if (
        row.payer !== account.address ||
        row.email !== email ||
        row.shares !== display(amount(resolved.text)) ||
        row.hash
      )
        throw Error("We couldn’t confirm the recipient wallet. No transfer was requested.");
      saveEmailRow(row);
      setEmailDraft(row);
    });
  }

  function confirmDirectTransfer() {
    if (!review || !account) return;
    const checked = review;
    setReview(undefined);
    void run(async () => {
      const tx = await submitTransfer(config, account, checked);
      await verifyDirect(tx);
    });
  }

  return (
    <article className="reading sendPayment">
      <h1>
        Send <em>payment</em>
      </h1>
      <p>
        Send Compute to any email or wallet address — for individuals or teams.
        No team setup or invoice required.
      </p>

      {!available ? (
        <section className="paymentOptions">
          <h2>Direct transfers unavailable here</h2>
          <p>
            {SANDBOX
              ? "This sandbox supports invoice settlement. Create an invoice to pay with Compute."
              : "Direct Compute transfers aren’t enabled on this session."}
          </p>
          <a className="action" href="#/create">
            Create invoice
          </a>
        </section>
      ) : (
        <>
          <section className="paymentOptions">
            {!account ? (
              <div className="stack">
                <p>
                  Sign in with a Wallet, Email, or Google to send Compute. Use
                  Email or Google to send directly to someone’s email address.
                </p>
                <button className="primary" onClick={connect}>
                  <Send size={18} aria-hidden />
                  Sign in to send
                </button>
              </div>
            ) : pending ? (
              <PendingTransferBox
                pending={pending}
                busy={busy}
                onVerify={(hash) => void run(() => verifyDirect(hash))}
              />
            ) : emailDraft ? (
              <div className="stack">
                <h2>Review email payment</h2>
                <p>
                  Paying <strong>{emailDraft.email}</strong>.{" "}
                  {directory?.live
                    ? "We’ll email them after the transfer is verified."
                    : "Preview mode · No email will be sent; share the receipt link after payment."}
                </p>
                {directory?.testSender && (
                  <p className="hint">
                    Resend test mode only delivers to the Resend account email.
                    Share the receipt link privately for other addresses.
                  </p>
                )}
                <TransferForm
                  config={config}
                  currency="Compute"
                  initial={emailDraft.shares}
                  destination={emailDraft.recipient}
                  emailPayment={{
                    email: emailDraft.email,
                    verified: (hash, nativeGift) =>
                      confirmEmail(emailDraft.id, hash, nativeGift),
                  }}
                />
                <button
                  type="button"
                  className="textLink"
                  onClick={() => setEmailDraft(undefined)}
                >
                  Change recipient or amount
                </button>
              </div>
            ) : (
              <form className="payrollForm" onSubmit={handleSubmit}>
                {balance !== undefined && (
                  <p className="sendBalance">
                    Available · <strong>{display(balance)} Compute</strong>
                    {balance > 0n && <UsdEstimate shares={balance} />}
                  </p>
                )}
                <label htmlFor="send-recipient">
                  Email or wallet address
                  <input
                    id="send-recipient"
                    autoComplete="off"
                    spellCheck={false}
                    required
                    maxLength={254}
                    placeholder="name@example.com or 0x…"
                    value={recipientInput}
                    onChange={(e) => {
                      setRecipientInput(e.target.value);
                      setError("");
                    }}
                  />
                </label>

                {isEmail && !account.team && (
                  <div className="notice">
                    <p>
                      Sending to an email requires signing in with a verified
                      Privy email or Google account so Payfold can find or
                      create the recipient’s wallet. You can switch sign-in or
                      enter a wallet address instead.
                    </p>
                    <button
                      type="button"
                      className="outline"
                      onClick={connect}
                    >
                      Switch sign-in
                    </button>
                  </div>
                )}

                {isEmail && account.team && !directory?.payments && (
                  <p className="hint">
                    {directoryError ||
                      "Email sending requires an authorized Privy sender. You can still send directly to a wallet address."}
                  </p>
                )}

                {isEmail && account.team && directory?.payments && (
                  <p className="hint">
                    {MAINNET
                      ? "Privy finds or creates an Elysium wallet for this email. Recipients need no existing wallet to receive."
                      : "Privy finds or creates a wallet for this email. Only the Compute is simulated on this local fork."}
                  </p>
                )}

                <div className="sendAmountHead">
                  <label htmlFor="send-amount">
                    {mode === "USD"
                      ? "Amount (USD estimate)"
                      : "Amount (Compute)"}
                  </label>
                  <div
                    className="amountMode"
                    role="group"
                    aria-label="Amount unit"
                  >
                    <button
                      type="button"
                      className="choice"
                      aria-pressed={mode === "Compute"}
                      onClick={() => {
                        if (mode === "USD" && previewShares) {
                          setAmountInput(display(previewShares));
                        }
                        setMode("Compute");
                        setError("");
                      }}
                    >
                      Compute
                    </button>
                    <button
                      type="button"
                      className="choice"
                      aria-pressed={mode === "USD"}
                      onClick={() => {
                        setMode("USD");
                        setError("");
                      }}
                    >
                      USD estimate
                    </button>
                  </div>
                </div>

                <input
                  id="send-amount"
                  inputMode="decimal"
                  autoComplete="off"
                  required
                  placeholder={mode === "USD" ? "25.00" : "0.05"}
                  value={amountInput}
                  onChange={(e) => {
                    setAmountInput(e.target.value);
                    setError("");
                  }}
                />

                {previewShares !== undefined && (
                  <p className="hint">
                    {mode === "USD" ? (
                      <>
                        Exact payment ·{" "}
                        <strong>{display(previewShares)} Compute</strong>{" "}
                        (converted from current USD estimate)
                      </>
                    ) : (
                      <UsdEstimate shares={previewShares} />
                    )}
                  </p>
                )}
                <PriceSource />

                {!isEmail && (
                  <GasGiftOption
                    id="send-payment-gas"
                    recipient={
                      destination.kind === "wallet"
                        ? destination.value
                        : undefined
                    }
                    enabled={giftEnabled}
                    value={giftText}
                    disabled={busy}
                    onToggle={(next, suggested) => {
                      setGiftEnabled(next);
                      setGiftText(next ? giftText || suggested || "" : "");
                      setReview(undefined);
                    }}
                    onChange={(value) => {
                      setGiftText(value);
                      setReview(undefined);
                    }}
                  />
                )}

                <button
                  className="primary"
                  disabled={busy || !!review}
                  type="submit"
                >
                  <Send size={18} aria-hidden />
                  {isEmail ? "Continue with email" : "Review payment"}
                </button>
              </form>
            )}

            {error && <p role="alert">{error}</p>}
            {emailNotice && <p role="status">{emailNotice}</p>}
            {busy && <p role="status">Checking payment…</p>}
          </section>

          {directory?.payments && directory.payments.length > 0 && (
            <section className="sendHistory">
              <h2>Recent email payments</h2>
              <EmailPaymentList
                payments={directory.payments}
                excludeId={emailDraft?.id}
                live={directory.live}
                busy={busy}
                onConfirm={(id, hash) => void confirmEmail(id, hash)}
              />
            </section>
          )}

          <section className="sendAlternatives">
            <h2>Other ways to pay</h2>
            <p>
              Paying several people together or want recipient-defined delivery
              minimums?
            </p>
            <div className="sendLinks">
              <a className="textLink" href="#/team">
                Team payroll &amp; batches
              </a>
              <a className="textLink" href="#/create">
                Create an invoice
              </a>
            </div>
          </section>
        </>
      )}

      {review && account && (
        <TransferReviewModal
          currency="Compute"
          from={account.address}
          review={review}
          busy={busy}
          onClose={() => setReview(undefined)}
          onConfirm={confirmDirectTransfer}
        />
      )}
    </article>
  );
}
