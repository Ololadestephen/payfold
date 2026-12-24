import { EmailListDraft } from "./EmailListDraft";
import { useRef, useState } from "react";
import { ExternalLink } from "lucide-react";
import type { Account } from "../../account";
import { amount, display } from "../../amounts";
import { MAINNET, type Config } from "../../network/local";
import { TransferForm } from "../../payroll/TransferForm";
import { CopyValue, explorerTxUrl, short } from "../../ui";
import { teamApi, TeamFailure, type Directory, type EmailPayment } from "./api";

const MAX_RESENDS = 3;

function formatCompact(value: string) {
  const [whole, frac] = value.split(".");
  if (!frac || frac.length <= 6) return value;
  const trimmed = frac.slice(0, 6).replace(/0+$/, "");
  return trimmed ? `${whole}.${trimmed}` : whole;
}

function shortTimestamp(ms: number) {
  return new Date(ms).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function emailGiftKey(scope: string, id: string) {
  return `payfold:email-gift:${scope}:${id}`;
}

export function saveReviewedEmailGift(
  scope: string,
  id: string,
  nativeGift?: string,
) {
  try {
    const key = emailGiftKey(scope, id);
    if (nativeGift) localStorage.setItem(key, nativeGift);
    else localStorage.removeItem(key);
  } catch {
    // Storage may be unavailable; server-side recovery still reconciles from the on-chain tx.
  }
}

export function readReviewedEmailGift(
  scope: string,
  id: string,
): string | undefined {
  try {
    const value = localStorage.getItem(emailGiftKey(scope, id))?.trim();
    return value || undefined;
  } catch {
    return undefined;
  }
}

export function clearReviewedEmailGift(scope: string, id: string) {
  try {
    localStorage.removeItem(emailGiftKey(scope, id));
  } catch {
    // Ignore storage cleanup errors.
  }
}

export function emailDeliveryStatus(mail: string | null) {
  switch (mail) {
    case "Submitted":
      return "Email sent";
    case "Rejected":
      return "Paid · Email rejected. Share the receipt link privately. Don’t send again.";
    case "Preview":
      return "Preview only";
    default:
      return "Email status unknown";
  }
}

export function EmailPaymentList({
  payments,
  excludeId,
  live,
  busy,
  resendingId,
  onConfirm,
  onResend,
}: {
  payments: EmailPayment[];
  excludeId?: string;
  live: boolean;
  busy: boolean;
  resendingId?: string;
  onConfirm: (id: string, hash: string) => void;
  onResend?: (id: string) => void;
}) {
  const rows = payments.filter((row) => row.id !== excludeId);
  if (!rows.length) return null;
  return (
    <ul className="emailPaymentList">
      {rows.map((row) => {
        const compactShares = formatCompact(row.shares);
        const exactShares =
          row.shares +
          " Compute" +
          (row.nativeGift ? ` + ${row.nativeGift} HYPE` : "");
        const mailFailed =
          row.mail === "Rejected" || row.mail === "Unconfirmed";
        const canResend =
          !!row.hash &&
          live &&
          !!onResend &&
          (row.resendCount ?? 0) < MAX_RESENDS;
        return (
          <li key={row.id} className="emailPaymentRow">
            <div className="emailPaymentTop">
              <strong title={exactShares}>
                {compactShares} Compute
                {row.nativeGift ? ` + ${row.nativeGift} HYPE` : ""}
              </strong>
              <span className="emailPaymentRecipient">{row.email}</span>
            </div>
            <p className="emailPaymentMeta">
              <span>{shortTimestamp(row.created)}</span>
              <span title={row.recipient}>{short(row.recipient)}</span>
            </p>
            {row.hash ? (
              <>
                <div className="emailPaymentBadges" role="status">
                  <span
                    className={
                      row.recipientSeenAt
                        ? "statusPill signedIn"
                        : "statusPill"
                    }
                    title={
                      row.recipientSeenAt
                        ? "Signed in " + shortTimestamp(row.recipientSeenAt)
                        : undefined
                    }
                  >
                    {row.recipientSeenAt
                      ? "Recipient signed in"
                      : "Not signed in yet"}
                  </span>
                  <span
                    className={
                      mailFailed ? "statusPill warn" : "statusPill"
                    }
                  >
                    {emailDeliveryStatus(row.mail)}
                  </span>
                </div>
                <div className="emailPaymentActions">
                  {canResend && (
                    <button
                      type="button"
                      className="outline"
                      disabled={busy || resendingId === row.id}
                      onClick={() => onResend(row.id)}
                    >
                      {resendingId === row.id
                        ? "Sending…"
                        : "Send notification again"}
                    </button>
                  )}
                  <CopyValue
                    link
                    value={location.origin + "/#/paid/" + row.hash}
                    label="recipient receipt link"
                  />
                  {MAINNET ? (
                    <a
                      className="textLink txHashLink"
                      href={explorerTxUrl(row.hash)}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={"View " + row.hash + " on Elysium explorer"}
                    >
                      {short(row.hash)}
                      <ExternalLink size={14} aria-hidden />
                    </a>
                  ) : (
                    <a
                      className="textLink"
                      href={"#/transaction/" + row.hash}
                    >
                      View receipt
                    </a>
                  )}
                </div>
              </>
            ) : (
              <details className="emailRecovery">
                <summary>Not verified yet · Enter tx hash</summary>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    onConfirm(
                      row.id,
                      String(new FormData(e.currentTarget).get("hash")),
                    );
                  }}
                >
                  <label>
                    Original transaction hash
                    <input name="hash" required pattern="0x[a-fA-F0-9]{64}" />
                  </label>
                  <button disabled={busy} className="outline">
                    Verify and record payment
                    {live ? " and notify recipient" : ""}
                  </button>
                </form>
              </details>
            )}
          </li>
        );
      })}
    </ul>
  );
}
type Props = {
  config: Config;
  account: Pick<Account, "address" | "team">;
  list: Directory;
  payments: EmailPayment[];
  update: (rows: EmailPayment[]) => void;
};
export function EmailPayroll({
  config,
  account,
  list,
  payments,
  update,
}: Props) {
  const { request } = teamApi(account, config.deploymentBlockHash);
  const recipient = useRef<HTMLInputElement>(null);
  const quantity = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<EmailPayment>();
  const [busy, setBusy] = useState(false);
  const [resendingId, setResendingId] = useState<string>();
  const [error, setError] = useState("");
  function save(row: EmailPayment) {
    update([row, ...payments.filter((p) => p.id !== row.id)]);
  }
  async function prepare(fields: FormData) {
    setBusy(true);
    setError("");
    try {
      const email = String(fields.get("email")).trim().toLowerCase();
      const shares = String(fields.get("shares"));
      const row = await request("preparePayment", { email, shares });
      if (
        row.payer !== account.address ||
        row.email !== email ||
        row.shares !== display(amount(shares)) ||
        row.hash
      )
        throw Error();
      save(row);
      setDraft(row);
    } catch (e) {
      setError(
        e instanceof TeamFailure
          ? e.message
          : "We couldn’t confirm the wallet. No transfer was requested.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function confirm(id: string, hash: string, nativeGift?: string) {
    setDraft(undefined);
    setBusy(true);
    setError("");
    const persistedGift =
      nativeGift ?? readReviewedEmailGift(config.deploymentBlockHash, id);
    try {
      save(
        await request("confirmPayment", {
          id,
          hash: hash.trim(),
          ...(persistedGift ? { nativeGift: persistedGift } : {}),
        }),
      );
      clearReviewedEmailGift(config.deploymentBlockHash, id);
    } catch {
      setError(
        "We couldn’t confirm the receipt. Don’t pay again. Check Activity and verify the original transaction below.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function resend(id: string) {
    setResendingId(id);
    setError("");
    try {
      save(await request("resendPayment", { id }));
    } catch (e) {
      setError(
        e instanceof TeamFailure
          ? e.message
          : "Couldn’t send the notification right now. Share the receipt link instead.",
      );
    } finally {
      setResendingId(undefined);
    }
  }
  return (
    <div className="emailPayroll">
      <h3>Pay directly by email</h3>
      <p>
        {MAINNET
          ? "Privy finds or creates an Elysium wallet for this email. Double-check the address before sending."
          : "Privy will find or create a real wallet for this email. Use an address you have permission to test. Only the Compute is simulated."}
      </p>
      {list.testSender && (
        <p>
          Email delivery is limited to the Resend account address. Share the
          receipt link privately with other recipients.
        </p>
      )}
      {!list.live && <p>Preview mode · No email will be sent.</p>}
      {error && <p role="alert">{error}</p>}
      <EmailListDraft
        payments={payments}
        hidden={busy || !!draft}
        select={(email, shares) => {
          if (!recipient.current || !quantity.current) return;
          recipient.current.value = email;
          quantity.current.value = shares;
          setError("");
          recipient.current.focus();
        }}
      />
      {busy ? (
        <p role="status">Checking payment details…</p>
      ) : draft ? (
        <>
          <p>
            Paying <strong>{draft.email}</strong>.{" "}
            {list.live && "We’ll email them after the transfer is verified."}
          </p>
          <TransferForm
            config={config}
            currency="Compute"
            initial={draft.shares}
            destination={draft.recipient}
            emailPayment={{
              email: draft.email,
              beforeSign: (nativeGift) =>
                saveReviewedEmailGift(
                  config.deploymentBlockHash,
                  draft.id,
                  nativeGift,
                ),
              verified: (hash, nativeGift) =>
                confirm(draft.id, hash, nativeGift),
            }}
          />
          <button className="textLink" onClick={() => setDraft(undefined)}>
            Back to recipient
          </button>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void prepare(new FormData(e.currentTarget));
          }}
        >
          <label>
            Recipient email
            <input
              ref={recipient}
              name="email"
              type="email"
              required
              maxLength={254}
            />
          </label>
          <label>
            Compute amount
            <input
              ref={quantity}
              name="shares"
              required
              inputMode="decimal"
              placeholder="0.01"
            />
          </label>
          <button className="primary">Find or create wallet</button>
        </form>
      )}
      <EmailPaymentList
        payments={payments}
        excludeId={draft?.id}
        live={list.live}
        busy={busy}
        resendingId={resendingId}
        onConfirm={(id, hash) => void confirm(id, hash)}
        onResend={(id) => void resend(id)}
      />
    </div>
  );
}
