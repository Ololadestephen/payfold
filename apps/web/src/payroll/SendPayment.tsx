import {
  googleRedirectEvent,
  stashDraft,
  takeDraft,
  type SendDraft,
} from "./sendDraft";
import { useEffect, useState, type FormEvent } from "react";
import { isHash, type Address, type Hex } from "viem";
import { Send } from "lucide-react";
import type { Account } from "../account";
import { amount, display } from "../amounts";
import { PriceSource, UsdEstimate, useMarketPrice } from "../MarketPrice";
import { useTransactionNotice } from "../TransactionNotice";
import { explain } from "../network/errors";
import { MAINNET, SANDBOX, type Config } from "../network/local";
import {
  hasCachedWalletSession,
  teamApi,
  TeamFailure,
  walletTeamAccount,
  type Directory,
  type EmailPayment,
} from "../team/directory/api";
import {
  clearReviewedEmailGift,
  EmailPaymentList,
  readReviewedEmailGift,
  saveReviewedEmailGift,
} from "../team/directory/EmailPayroll";
import { classifyDestination, resolveComputeAmount } from "./destination";
import { GasGiftOption } from "./GasGiftOption";
import { parseOptionalGift } from "./gasGift";
import {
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
import {
  describeTransferOutcome,
  TransferSuccess,
  type CompletedTransfer,
} from "./TransferSuccess";
import { BuyCompute } from "../team/BuyCompute";
import "./payroll.css";

type EmailCompletionDetails = {
  email: string;
  shares: string;
  to: Address;
  finalized?: boolean;
};

type Props = {
  config: Config;
  account?: Account;
  connect: () => void;
};

export function SendPayment({ config, account, connect }: Props) {
  const price = useMarketPrice();
  const notify = useTransactionNotice();
  const [form, setForm] = useState<SendDraft>(
    () =>
      takeDraft(config.deploymentBlockHash) ?? {
        recipient: "",
        amount: "",
        mode: "Compute",
        giftEnabled: false,
        giftText: "",
      },
  );
  useEffect(() => {
    if (account) return;
    const stash = () => stashDraft(config.deploymentBlockHash, form);
    window.addEventListener(googleRedirectEvent, stash);
    return () => window.removeEventListener(googleRedirectEvent, stash);
  }, [account, config.deploymentBlockHash, form]);
  const [walletState, setWalletState] = useState<{
    balance?: bigint;
    pending?: ReturnType<typeof pendingTransfer>;
    review?: TransferReview;
  }>({});
  const [emailState, setEmailState] = useState<{
    directory?: Directory;
    directoryError: string;
    draft?: EmailPayment;
    notice: string;
  }>({ directoryError: "", notice: "" });
  const [completed, setCompleted] = useState<CompletedTransfer>();
  const [resendingId, setResendingId] = useState<string>();
  const [status, setStatus] = useState({ busy: false, error: "" });

  const {
    recipient: recipientInput,
    amount: amountInput,
    mode,
    giftEnabled,
    giftText,
  } = form;
  const { balance, pending, review } = walletState;
  const {
    directory,
    directoryError,
    draft: emailDraft,
    notice: emailNotice,
  } = emailState;
  const { busy, error } = status;
  const clearError = () => setStatus((s) => ({ ...s, error: "" }));
  const setError = (msg: string) => setStatus((s) => ({ ...s, error: msg }));
  const setReview = (next?: TransferReview) =>
    setWalletState((w) => ({ ...w, review: next }));
  const setEmailDraft = (next?: EmailPayment) =>
    setEmailState((e) => ({ ...e, draft: next }));
  const resetForm = () =>
    setForm((f) => ({
      ...f,
      recipient: "",
      amount: "",
      giftEnabled: false,
      giftText: "",
    }));

  const available = !SANDBOX && !!(config.fixedTerm || config.lendingOracle);
  const walletOnlyEmail = !!account && !account.local && !account.team;
  const canPayByEmail = !!account && (!!account.team || walletOnlyEmail);
  const emailSender = account?.team
    ? account
    : walletOnlyEmail
      ? walletTeamAccount(account, config.deploymentBlockHash)
      : undefined;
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
      setWalletState({});
      return;
    }
    const from = account.address;
    let active = true;
    async function refresh() {
      try {
        const nextPending = pendingTransfer(config, from);
        const funds = await walletFunds(config, from, "Compute");
        if (active)
          setWalletState((w) => ({
            ...w,
            pending: nextPending,
            balance: funds.balance,
          }));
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
  }, [account, available, config]);

  useEffect(() => {
    const canAutoLoad =
      !!account?.team ||
      (walletOnlyEmail &&
        hasCachedWalletSession(account.address, config.deploymentBlockHash));
    if (!emailSender || !canAutoLoad || !available) {
      setEmailState({ directoryError: "", notice: "" });
      return;
    }
    let active = true;
    setEmailState((e) => ({ ...e, directoryError: "" }));
    teamApi(emailSender, config.deploymentBlockHash)
      .request("list")
      .then(
        (list) => {
          if (active) setEmailState((e) => ({ ...e, directory: list }));
        },
        (e) => {
          if (active) {
            setEmailState((prev) => ({
              ...prev,
              directory: undefined,
              directoryError:
                e instanceof TeamFailure
                  ? e.message
                  : "Email sending is currently unavailable. You can still send directly to a wallet address.",
            }));
          }
        },
      );
    return () => {
      active = false;
    };
  }, [account, walletOnlyEmail, available, config.deploymentBlockHash]);

  function saveEmailRow(row: EmailPayment) {
    setEmailState((current) =>
      current.directory
        ? {
            ...current,
            directory: {
              ...current.directory,
              payments: [
                row,
                ...(current.directory.payments ?? []).filter(
                  (p) => p.id !== row.id,
                ),
              ],
            },
          }
        : current,
    );
  }

  async function run(action: () => Promise<void>) {
    setStatus({ busy: true, error: "" });
    setEmailState((e) => ({ ...e, notice: "" }));
    try {
      await action();
    } catch (e) {
      const message = e instanceof TeamFailure ? e.message : explain(e);
      setStatus({ busy: false, error: message });
      notify(message, "attention");
    } finally {
      setStatus((s) => ({ ...s, busy: false }));
      window.dispatchEvent(new Event("payfold:transfer"));
    }
  }

  async function verifyDirect(supplied?: string) {
    if (!account) return;
    const result = await verifyTransfer(config, account.address, supplied);
    setWalletState((w) => ({ ...w, pending: undefined }));
    const outcome = describeTransferOutcome(result, "Review payment");
    if (outcome.kind === "reverted") {
      notify(outcome.message, "attention", outcome.hash);
      return;
    }
    if (outcome.kind === "step") {
      notify(outcome.message, "success", outcome.hash);
      return;
    }
    notify(outcome.message, "success", outcome.completed.hash);
    setCompleted(outcome.completed);
    resetForm();
  }

  async function confirmEmail(
    id: string,
    hash: string,
    nativeGift?: string,
    details?: EmailCompletionDetails,
  ) {
    if (!emailSender) return;
    setStatus({ busy: true, error: "" });
    const persistedGift =
      nativeGift ?? readReviewedEmailGift(config.deploymentBlockHash, id);
    const trimmed = hash.trim();
    const validHash = isHash(trimmed) ? (trimmed as Hex) : undefined;
    try {
      const row = await teamApi(emailSender, config.deploymentBlockHash).request(
        "confirmPayment",
        {
          id,
          hash: trimmed,
          ...(persistedGift ? { nativeGift: persistedGift } : {}),
        },
      );
      clearReviewedEmailGift(config.deploymentBlockHash, id);
      saveEmailRow(row);
      setEmailDraft(undefined);
      resetForm();
      const mailFailed = row.mail === "Rejected" || row.mail === "Unconfirmed";
      const notice = mailFailed
        ? "Payment confirmed on-chain, but the email notification wasn’t delivered. Share the receipt link below instead of paying again."
        : "";
      if (notice) setEmailState((e) => ({ ...e, notice }));
      if (row.hash) {
        setCompleted({
          currency: "Compute",
          amountText: row.shares,
          giftText: row.nativeGift,
          to: row.recipient,
          email: row.email,
          hash: row.hash,
          finalized: details?.finalized ?? true,
          emailId: row.id,
          mailStatus: row.mail,
          mailNotice: notice || undefined,
        });
      }
    } catch (err) {
      const message =
        err instanceof TeamFailure
          ? err.message
          : "Your transfer succeeded, but we couldn’t record or send the email notification. Don’t pay again. Verify the original transaction hash under Recent email payments below.";
      setError(message);
      notify(message, "attention", validHash);
      setEmailDraft(undefined);
      if (details && validHash) {
        setCompleted({
          currency: "Compute",
          amountText: details.shares,
          giftText: persistedGift,
          to: details.to,
          email: details.email,
          hash: validHash,
          finalized: details.finalized ?? false,
          emailId: id,
          mailNotice: message,
          mailRetryable: true,
        });
        resetForm();
      }
    } finally {
      setStatus((s) => ({ ...s, busy: false }));
    }
  }

  async function resendEmail(id: string) {
    if (!emailSender) return;
    setResendingId(id);
    clearError();
    try {
      const row = await teamApi(emailSender, config.deploymentBlockHash).request(
        "resendPayment",
        { id },
      );
      saveEmailRow(row);
      const failed = row.mail === "Rejected" || row.mail === "Unconfirmed";
      notify(
        failed
          ? "Email wasn’t delivered. Share the receipt link privately."
          : "Notification sent to " + row.email + ".",
        failed ? "attention" : "success",
      );
    } catch (err) {
      const message =
        err instanceof TeamFailure
          ? err.message
          : "Couldn’t send the notification right now. Share the receipt link instead.";
      setError(message);
      notify(message, "attention");
    } finally {
      setResendingId(undefined);
    }
  }

  async function refreshEmailDirectory() {
    if (!emailSender) return;
    const list = await teamApi(emailSender, config.deploymentBlockHash).request(
      "list",
    );
    setEmailState((e) => ({
      ...e,
      directory: list,
      directoryError: "",
    }));
  }

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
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

    let giftWei = 0n;
    try {
      giftWei = giftEnabled ? parseOptionalGift(giftText) : 0n;
    } catch (err) {
      setError(explain(err));
      return;
    }
    if (!account) {
      connect();
      return;
    }
    if (destination.kind === "wallet") {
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

    // Email destination: supports both Privy accounts and signed Browser wallet sessions.
    if (!emailSender) {
      setError(
        "Sending to an email requires signing in with a browser wallet, email, or Google.",
      );
      return;
    }
    if (account.team && !directory?.payments) {
      setError(
        directoryError ||
          "Email sending requires an authorized Privy sender on this network. You can still send directly to a wallet address.",
      );
      return;
    }
    const email = destination.email;
    void run(async () => {
      const api = teamApi(emailSender, config.deploymentBlockHash);
      let activeDirectory = directory;
      if (!activeDirectory) {
        activeDirectory = await api.request("list");
        setEmailState((e) => ({
          ...e,
          directory: activeDirectory,
          directoryError: "",
        }));
      }
      if (!activeDirectory.payments) {
        throw new TeamFailure(
          "Email sending is unavailable on this network. You can still send directly to a wallet address.",
        );
      }
      const row = await api.request("preparePayment", {
        email,
        shares: resolved.text,
      });
      if (
        row.payer !== account.address ||
        row.email !== email ||
        row.shares !== display(amount(resolved.text)) ||
        row.hash
      )
        throw Error(
          "We couldn’t confirm the recipient wallet. No transfer was requested.",
        );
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
      notify(
        "Transaction signed. Waiting for Elysium confirmation…",
        "success",
        tx,
      );
      await verifyDirect(tx);
    });
  }

  return (
    <article className="reading sendPayment">
      <h1>
        Send <em>payment</em>
      </h1>

      {!available ? (
        <section className="paymentOptions">
          <h2>Direct transfers unavailable here</h2>
          <p>
            {SANDBOX
              ? "Use Invoices to pay with Compute."
              : "Direct Compute transfers aren’t enabled on this session."}
          </p>
          <a className="action" href="#/invoices">
            Invoices
          </a>
        </section>
      ) : (
        <>
          <section className="paymentOptions">
            {pending ? (
              <PendingTransferBox
                pending={pending}
                busy={busy}
                onVerify={(hash) => void run(() => verifyDirect(hash))}
              />
            ) : completed ? (
              <TransferSuccess
                completed={completed}
                busy={busy}
                onSendAgain={() => {
                  setCompleted(undefined);
                  setEmailState((e) => ({ ...e, notice: "" }));
                  clearError();
                  resetForm();
                }}
                onRetryEmail={
                  completed.emailId && completed.email
                    ? () =>
                        void confirmEmail(
                          completed.emailId!,
                          completed.hash,
                          completed.giftText,
                          {
                            email: completed.email!,
                            shares: completed.amountText,
                            to: completed.to,
                            finalized: completed.finalized,
                          },
                        )
                    : undefined
                }
              />
            ) : emailDraft ? (
              <div className="stack">
                <h2>Review email payment</h2>
                <p>
                  Paying <strong>{emailDraft.email}</strong>.{" "}
                  {directory?.live
                    ? "We’ll email them after the transfer is verified."
                    : "Preview only. Share the receipt link after payment. No email will be sent."}
                </p>
                {directory?.testSender && (
                  <p className="hint">
                    Email delivery is limited to the Resend account address.
                    Share the receipt link privately for other addresses.
                  </p>
                )}
                <TransferForm
                  config={config}
                  currency="Compute"
                  initial={emailDraft.shares}
                  initialGift={giftEnabled ? giftText : undefined}
                  destination={emailDraft.recipient}
                  emailPayment={{
                    email: emailDraft.email,
                    beforeSign: (nativeGift) =>
                      saveReviewedEmailGift(
                        config.deploymentBlockHash,
                        emailDraft.id,
                        nativeGift,
                      ),
                    verified: (hash, nativeGift, finalized) =>
                      confirmEmail(emailDraft.id, hash, nativeGift, {
                        email: emailDraft.email,
                        shares: emailDraft.shares,
                        to: emailDraft.recipient,
                        finalized,
                      }),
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
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    required
                    maxLength={254}
                    placeholder="name@example.com or 0x…"
                    value={recipientInput}
                    onChange={(e) => {
                      setForm((f) => ({ ...f, recipient: e.target.value }));
                      clearError();
                    }}
                  />
                </label>

                {isEmail && !account && (
                  <p className="hint">
                    Sign in with a browser wallet, email, or Google to pay by
                    email.
                  </p>
                )}
                {isEmail && account && !canPayByEmail && (
                  <div className="notice">
                    <p>
                      To pay by email, sign in with a browser wallet, email, or
                      Google. To keep using this wallet, enter the recipient’s
                      wallet address.
                    </p>
                    <button type="button" className="outline" onClick={connect}>
                      Switch sign-in
                    </button>
                  </div>
                )}

                {isEmail && walletOnlyEmail && !directory?.payments && (
                  <p className="hint">
                    {directoryError ||
                      "Privy finds or creates a wallet for this email. You’ll sign one quick message with your wallet to prepare and track email payments."}
                  </p>
                )}

                {isEmail && account?.team && !directory?.payments && (
                  <p className="hint">
                    {directoryError ||
                      "Email payments are unavailable for this account. You can still pay a wallet."}
                  </p>
                )}

                {isEmail && canPayByEmail && directory?.payments && (
                  <p className="hint">
                    {MAINNET
                      ? "Privy finds or creates a wallet for this email. Check the address before you send."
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
                        setForm((f) => ({
                          ...f,
                          amount:
                            f.mode === "USD" && previewShares
                              ? display(previewShares)
                              : f.amount,
                          mode: "Compute",
                        }));
                        clearError();
                      }}
                    >
                      Compute
                    </button>
                    <button
                      type="button"
                      className="choice"
                      aria-pressed={mode === "USD"}
                      onClick={() => {
                        setForm((f) => ({ ...f, mode: "USD" }));
                        clearError();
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
                  placeholder="0.00"
                  value={amountInput}
                  onChange={(e) => {
                    setForm((f) => ({ ...f, amount: e.target.value }));
                    clearError();
                  }}
                />

                {previewShares !== undefined && (
                  <p className="hint">
                    {mode === "USD" ? (
                      <>
                        Exact payment ·{" "}
                        <strong>{display(previewShares)} Compute</strong>{" "}
                      </>
                    ) : (
                      <UsdEstimate shares={previewShares} />
                    )}
                  </p>
                )}
                {previewShares !== undefined && <PriceSource />}

                <GasGiftOption
                  skipLookup={!account}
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
                    setForm((f) => ({
                      ...f,
                      giftEnabled: next,
                      giftText: next ? f.giftText || suggested || "" : "",
                    }));
                    setReview(undefined);
                  }}
                  onChange={(value) => {
                    setForm((f) => ({ ...f, giftText: value }));
                    setReview(undefined);
                  }}
                />

                <button
                  className="primary"
                  disabled={busy || !!review}
                  type="submit"
                >
                  <Send size={18} aria-hidden />
                  {!account
                    ? "Sign in to review"
                    : isEmail
                      ? "Continue with email"
                      : "Review payment"}
                </button>
              </form>
            )}

            {!completed && error && <p role="alert">{error}</p>}
            {!completed && emailNotice && <p role="status">{emailNotice}</p>}
            {busy && <p role="status">Checking payment…</p>}
          </section>

          <BuyCompute
            config={config}
            heading="Need Compute?"
            connect={connect}
            onPurchased={() =>
              window.dispatchEvent(new Event("payfold:transfer"))
            }
          />

          {walletOnlyEmail && !directory && emailSender && (
            <p className="hint sendHistoryPrompt">
              <button
                type="button"
                className="textLink"
                disabled={busy}
                onClick={() => void run(refreshEmailDirectory)}
              >
                Recent email payments
              </button>
            </p>
          )}

          {directory?.payments && directory.payments.length > 0 && (
            <details className="overviewPanel sendHistoryPanel">
              <summary>
                Recent email payments ({directory.payments.length})
              </summary>
              <div className="sendHistoryBody">
                <div className="sendHistoryBar">
                  <button
                    type="button"
                    className="textLink"
                    disabled={busy}
                    onClick={() => void run(refreshEmailDirectory)}
                  >
                    Refresh status
                  </button>
                </div>
                <EmailPaymentList
                  payments={directory.payments}
                  excludeId={emailDraft?.id}
                  live={directory.live}
                  busy={busy}
                  resendingId={resendingId}
                  onConfirm={(id, hash) => void confirmEmail(id, hash)}
                  onResend={(id) => void resendEmail(id)}
                />
              </div>
            </details>
          )}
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
