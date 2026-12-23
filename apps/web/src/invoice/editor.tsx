import { DraftSteps } from "./Stepper";
import { payoutDraft } from "./payoutDraft";
import { InvoiceValue, ShareEstimate } from "../MarketPrice";
import { invoiceDefaults } from "../contributor/proposal";
import { useQuote, type Quote } from "./quote";
import { useState, useEffect } from "react";
import {
  isAddress,
  isAddressEqual,
  getAddress,
  toHex,
  zeroAddress,
} from "viem";
import { Layers, Boxes, Wallet } from "lucide-react";
import {
  compute,
  assets,
  client,
  type Config,
  type Invoice,
} from "../network/protocol";
import { amount, basisPoints, minimum, display } from "../amounts";
import { simulate, type Terms } from "../settlement/transactions";
import { CopyValue, Delivery, date } from "../ui";
import { explain } from "../network/errors";
import { SANDBOX } from "../network/local";
import type { Account } from "../account";
import type { Session } from "../settlement/session";
import { invoiceLink } from "../links";

type Props = {
  config: Config;
  old?: Invoice;
  id?: bigint;
  account?: Account;
  session: Pick<Session, "blocked" | "send">;
  connect: () => void;
};

type InvoiceDraft = {
  text: string;
  mode: Terms["mode"];
  payer: string;
  days: string;
  tolerance: string;
  custom: string;
  manual: string[];
};

const SECONDS_PER_DAY = 86_400n;
const DEFAULT_TOLERANCE = "1";

function validatePayer(value: string, account?: Account) {
  const address = value.trim();
  if (!address) return;
  if (!isAddress(address)) return "Check the payer address and its checksum.";
  if (address === zeroAddress)
    return "Leave payer empty for an unrestricted invoice.";
  if (account && isAddressEqual(address, account.address))
    return "The payer must be different from the recipient.";
}

function Review({
  terms,
  old,
  quote,
  gas,
}: {
  terms: Terms;
  old?: Invoice;
  quote?: Quote;
  gas: bigint;
}) {
  return (
    <>
      {old && (
        <div className="notice">
          Replacing {display(old.terms.shares)} Compute,{" "}
          {old.terms.mode ? "Underlying assets" : "Keep shares"},{" "}
          {date(old.terms.expiresAt)},{" "}
          {old.terms.expectedPayer === zeroAddress
            ? "Any payer"
            : old.terms.expectedPayer}
          . The previous link will stop accepting payment.
          {old.terms.mode === 1 &&
            terms.mode === 0 &&
            assets.map((a, i) => (
              <div key={a.symbol}>
                {a.symbol} minimum{" "}
                {display(old.terms.minimumOut[i], a.decimals)}
              </div>
            ))}
        </div>
      )}
      <InvoiceValue shares={terms.shares} label="Requested shares" />
      <p>
        {terms.mode ? "Receive underlying assets" : "Keep shares"}. Expires{" "}
        {date(terms.expiresAt)}
      </p>
      <p>
        Assigned payer{" "}
        {terms.expectedPayer === zeroAddress
          ? "Any other wallet"
          : terms.expectedPayer}
      </p>
      {terms.mode === 1 && quote && (
        <>
          {old?.terms.mode === 1 && (
            <Delivery
              kind="replacement"
              floors={terms.minimumOut}
              previous={old.terms.minimumOut}
              block={quote.at}
            />
          )}
          <Delivery
            kind="estimate"
            floors={terms.minimumOut}
            values={quote.estimates}
            block={quote.at}
          />
          {terms.minimumOut.some((floor, i) => floor > quote.estimates[i]) && (
            <p role="alert">
              Below invoice minimum. Payment will be blocked at this estimate.
            </p>
          )}
        </>
      )}
      <p className="hint">
        Estimated gas · {gas.toLocaleString("en-US")} units
      </p>
    </>
  );
}

export function Editor({ config, old, id, account, session, connect }: Props) {
  const [proposal] = useState(() =>
    old ? undefined : invoiceDefaults(config.deploymentBlockHash),
  );
  const [payout] = useState(() =>
    old || invoiceDefaults(config.deploymentBlockHash)
      ? undefined
      : payoutDraft(),
  );
  const [draft, setDraft] = useState<InvoiceDraft>(() => {
    const defaults = old
      ? undefined
      : invoiceDefaults(config.deploymentBlockHash);
    return {
      text: old
        ? display(old.terms.shares)
        : (defaults?.shares ?? payout?.shares ?? "0.25"),
      mode: old?.terms.mode ?? payout?.mode ?? 1,
      payer:
        old && old.terms.expectedPayer !== zeroAddress
          ? old.terms.expectedPayer
          : (defaults?.payer ?? ""),
      days: "7",
      tolerance: DEFAULT_TOLERANCE,
      custom: "",
      manual: [],
    };
  });
  const { text, mode, payer, days, tolerance, custom, manual } = draft;
  const [error, setError] = useState("");
  const [checkPayer, setCheckPayer] = useState(false);
  const payerError = validatePayer(payer, account);
  function edit(changes: Partial<InvoiceDraft>) {
    setError("");
    if ("payer" in changes) setCheckPayer(false);
    setDraft((current) => ({ ...current, ...changes }));
  }
  const [busy, setBusy] = useState(false);
  const quoteAllowed =
    !id ||
    (old?.status === 0 &&
      account &&
      isAddressEqual(old.recipient, account.address));
  const { quote, error: quoteError } = useQuote(
    config,
    quoteAllowed ? text : "",
    mode,
  );
  const [prepared, setReview] = useState<{
    terms: Terms;
    gas: bigint;
    quote?: Quote;
    account: Account;
  }>();
  const review = prepared?.account === account ? prepared : undefined;
  useEffect(() => setReview(undefined), [account]);
  const action = (terms: Terms) =>
    id
      ? { kind: "replace" as const, id, terms }
      : { kind: "create" as const, terms };
  function minimums() {
    if (!mode) return [];
    if (!quote || quote.shares !== amount(text))
      throw Error("Wait for a current estimate.");
    if (tolerance === "manual")
      return assets.map((a, i) => amount(manual[i] ?? "", a.decimals));
    const b = basisPoints(tolerance === "custom" ? custom : tolerance);
    return quote.estimates.map((q) => minimum(q, b));
  }
  async function prepare() {
    if (payerError) {
      setCheckPayer(true);
      return;
    }
    if (!account) return connect();
    setBusy(true);
    setError("");
    try {
      const recipient = account.address;
      const expectedPayer = payer.trim()
        ? getAddress(payer.trim())
        : zeroAddress;
      const shares = amount(text);
      const minimumOut = minimums();
      const block = await client.getBlock();
      const terms: Terms = {
        composite: compute,
        mode,
        shares,
        expectedPayer,
        minimumOut,
        clientRef:
          proposal?.recipient === recipient && proposal.reference
            ? proposal.reference
            : toHex(crypto.getRandomValues(new Uint8Array(32))),
        expiresAt: block.timestamp + BigInt(days) * SECONDS_PER_DAY,
      };
      const gas = await simulate(config, recipient, action(terms));
      setReview({ terms, gas, quote, account });
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(false);
    }
  }
  if (id && (!old || old.status !== 0))
    return (
      <section className="sheet body">
        <h1>This invoice is no longer open</h1>
        <a href={invoiceLink(config, id)}>Review invoice</a>
      </section>
    );
  if (old && (!account || !isAddressEqual(old.recipient, account.address)))
    return (
      <section className="sheet body">
        <h1>Only the recipient can replace this invoice</h1>
        <p>Use the wallet that created this invoice.</p>
        <button className="primary" onClick={connect}>
          {account ? "Manage connected wallet" : "Sign in"}
        </button>
        {id && (
          <a className="textLink" href={invoiceLink(config, id)}>
            Review invoice
          </a>
        )}
      </section>
    );
  const title = id ? "Replace invoice" : "Create invoice";
  return (
    <article className="sheet body editor">
      <h1>{review ? "Review terms" : title}</h1>
      <DraftSteps reviewing={!!review} />
      {payout?.convert && mode === 0 && (
        <p className="notice">
          {SANDBOX
            ? "This invoice pays Compute. USDC swaps are available as quotes in the sandbox."
            : "You’ll receive Compute. You can swap it for USDC in Portfolio after payment."}
        </p>
      )}
      {account && (
        <div className="inline">
          Recipient <CopyValue value={account.address} full label="recipient" />
        </div>
      )}
      {review ? (
        <>
          <Review {...review} old={old} />
          <button
            className="primary"
            disabled={!account || session.blocked}
            onClick={() =>
              account && session.send(account, action(review.terms))
            }
          >
            {title}
          </button>
          <button
            className="quiet"
            disabled={session.blocked}
            onClick={() => setReview(undefined)}
          >
            Edit terms
          </button>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void prepare();
          }}
        >
          <fieldset disabled={busy || session.blocked}>
            <div className="shareEntry">
              <label>
                Share amount
                <div className="field">
                  <input
                    inputMode="decimal"
                    aria-label="Share amount"
                    required
                    value={text}
                    onChange={(e) => edit({ text: e.target.value })}
                  />
                  <strong>Compute</strong>
                </div>
              </label>
              <ShareEstimate
                text={text}
                onApply={(value) => edit({ text: value })}
              />
            </div>
            <div>
              <strong>Delivery</strong>
              <div className="segments" role="group" aria-label="Delivery">
                <button
                  type="button"
                  aria-pressed={!mode}
                  onClick={() => edit({ mode: 0 })}
                >
                  <Layers />
                  Keep shares
                </button>
                <button
                  type="button"
                  aria-pressed={!!mode}
                  onClick={() => edit({ mode: 1 })}
                >
                  <Boxes />
                  Underlying assets
                </button>
              </div>
            </div>
            <div className="terms">
              {mode === 1 && (
                <label>
                  Quantity tolerance
                  <select
                    value={tolerance}
                    onChange={(e) => {
                      const tolerance = e.target.value;
                      const defaults =
                        tolerance === "manual" && quote
                          ? quote.estimates.map((q, i) =>
                              display(
                                minimum(q, basisPoints(DEFAULT_TOLERANCE)),
                                assets[i].decimals,
                              ),
                            )
                          : manual;
                      edit({ tolerance, manual: defaults });
                    }}
                  >
                    {["0.5", "1", "2"].map((p) => (
                      <option value={p} key={p}>
                        {p}%
                      </option>
                    ))}
                    <option value="custom">Custom percentage</option>
                    <option value="manual">Manual minimums</option>
                  </select>
                </label>
              )}
              <label>
                Expires in
                <select
                  value={days}
                  onChange={(e) => edit({ days: e.target.value })}
                >
                  {[1, 3, 7, 14, 30].map((n) => (
                    <option key={n} value={n}>
                      {n} day{n === 1 ? "" : "s"}
                    </option>
                  ))}
                </select>
              </label>
              {mode === 1 && (
                <>
                  {tolerance === "custom" && (
                    <label className="custom">
                      Custom percentage
                      <input
                        required
                        inputMode="decimal"
                        value={custom}
                        onChange={(e) => edit({ custom: e.target.value })}
                      />
                    </label>
                  )}
                  {tolerance === "manual" &&
                    assets.map((a, i) => (
                      <label key={a.symbol}>
                        {a.symbol} minimum
                        <input
                          inputMode="decimal"
                          required
                          value={manual[i] ?? ""}
                          onChange={(e) => {
                            const next = [...manual];
                            next[i] = e.target.value;
                            edit({ manual: next });
                          }}
                        />
                      </label>
                    ))}
                  {quoteError ? (
                    <p role="alert">{quoteError}</p>
                  ) : quote ? (
                    <p className="hint">
                      Estimated at block {quote.at.toLocaleString("en-US")}.
                      Check each minimum before signing. It protects the token
                      amount only.
                    </p>
                  ) : (
                    <small className="hint" role="status">
                      Waiting for estimate…
                    </small>
                  )}
                </>
              )}
            </div>
            <div className="payerField">
              <label>
                Assigned payer (optional)
                <input
                  autoComplete="off"
                  spellCheck={false}
                  autoCapitalize="none"
                  value={payer}
                  aria-invalid={checkPayer && !!payerError}
                  aria-describedby={
                    checkPayer && payerError ? "payer-error" : "payer-hint"
                  }
                  onBlur={() => setCheckPayer(true)}
                  onChange={(e) => edit({ payer: e.target.value })}
                  placeholder="Elysium wallet address"
                />
              </label>
              {checkPayer && payerError ? (
                <p role="alert" id="payer-error">
                  {payerError}
                </p>
              ) : (
                <p id="payer-hint" className="hint">
                  {payer.trim() && !payerError
                    ? "Only this wallet can pay the invoice."
                    : "Leave blank so anyone except the recipient can pay."}
                </p>
              )}
            </div>
            {error && <p role="alert">{error}</p>}
            <button className="primary" disabled={busy || !!(mode && !quote)}>
              {!account ? (
                <>
                  <Wallet />
                  Sign in
                </>
              ) : busy ? (
                "Checking terms…"
              ) : (
                "Review invoice"
              )}
            </button>
          </fieldset>
        </form>
      )}
    </article>
  );
}
