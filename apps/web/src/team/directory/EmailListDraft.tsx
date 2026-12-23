import { useState } from "react";
import { amount, display } from "../../amounts";
import { invoiceLimit } from "../review";
import type { EmailPayment } from "./api";

function checkList(text: string, shares: string) {
  const emails = text
    .toLowerCase()
    .split(/[,;\n]/)
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (!emails.length) return {};
  if (emails.length > invoiceLimit)
    return { error: `Enter up to ${invoiceLimit} addresses.` };
  if (
    emails.some(
      (email) =>
        email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email),
    )
  )
    return { error: "Check each email address." };
  if (new Set(emails).size !== emails.length)
    return { error: "Remove duplicate addresses." };
  if (!shares) return {};
  try {
    const each = amount(shares);
    return {
      emails,
      each: display(each),
      total: display(each * BigInt(emails.length)),
    };
  } catch {
    return { error: "Enter a positive Compute amount per person." };
  }
}

export function EmailListDraft({
  select,
  payments,
  hidden,
}: {
  select: (email: string, shares: string) => void;
  payments: EmailPayment[];
  hidden: boolean;
}) {
  const [text, setText] = useState("");
  const [shares, setShares] = useState("");
  const list = checkList(text, shares);
  return (
    <details className="emailListDraft" hidden={hidden}>
      <summary>Prepare multiple payments</summary>
      <p>
        Choose one recipient at a time. Each payment needs a separate review and
        signature.
      </p>
      <label>
        Recipient list
        <textarea
          value={text}
          rows={3}
          maxLength={4096}
          placeholder={`Up to ${invoiceLimit} emails, one per line`}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <label>
        Compute per person
        <input
          inputMode="decimal"
          value={shares}
          maxLength={100}
          onChange={(e) => setShares(e.target.value)}
        />
      </label>
      {list.error && <p role="alert">{list.error}</p>}
      {list.emails && (
        <>
          <p role="status">
            <strong>{list.total} Compute total</strong> · {list.emails.length} ×{" "}
            {list.each} Compute
          </p>
          <ul>
            {list.emails.map((email) => (
              <li key={email}>
                <button
                  type="button"
                  className="textLink"
                  onClick={() => select(email, list.each)}
                >
                  {email}
                </button>
                {payments.some(
                  (row) => row.email === email && row.shares === list.each,
                ) && (
                  <span>
                    Matching payment on file. Check Activity before sending
                    again.
                  </span>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </details>
  );
}
