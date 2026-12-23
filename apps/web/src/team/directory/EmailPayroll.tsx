import { EmailListDraft } from "./EmailListDraft";
import { useRef, useState } from "react";
import type { Account } from "../../account";
import { amount, display } from "../../amounts";
import { MAINNET, type Config } from "../../network/local";
import { TransferForm } from "../../payroll/TransferForm";
import { teamApi, TeamFailure, type Directory, type EmailPayment } from "./api";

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
      return "Email submitted to Resend. Delivery hasn’t been confirmed.";
    case "Rejected":
      return "Email rejected. Share the receipt link privately.";
    case "Preview":
      return "Preview only. No email sent.";
    default:
      return "Email status unknown. Check Resend before contacting the recipient.";
  }
}

export function EmailPaymentList({
  payments,
  excludeId,
  live,
  busy,
  onConfirm,
}: {
  payments: EmailPayment[];
  excludeId?: string;
  live: boolean;
  busy: boolean;
  onConfirm: (id: string, hash: string) => void;
}) {
  const rows = payments.filter((row) => row.id !== excludeId);
  if (!rows.length) return null;
  return (
    <ul className="teamRows">
      {rows.map((row) => (
        <li key={row.id}>
          <strong>
            {row.shares} Compute
            {row.nativeGift ? ` + ${row.nativeGift} HYPE` : ""} · {row.email}
          </strong>
          <p>
            {new Date(row.created).toLocaleString()} · {row.recipient}
          </p>
          {row.hash ? (
            <>
              <p role="status">
                Paid · {emailDeliveryStatus(row.mail)} Don’t send again.
              </p>
              <a className="textLink" href={"#/transaction/" + row.hash}>
                View transaction
              </a>
              <label>
                Recipient receipt link
                <input
                  readOnly
                  value={location.origin + "/#/paid/" + row.hash}
                  onFocus={(e) => e.target.select()}
                />
              </label>
            </>
          ) : (
            <details>
              <summary>Prepared · Check Activity if you already signed</summary>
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
      ))}
    </ul>
  );
}
type Props = {
  config: Config;
  account: Account;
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
        onConfirm={(id, hash) => void confirm(id, hash)}
      />
    </div>
  );
}
