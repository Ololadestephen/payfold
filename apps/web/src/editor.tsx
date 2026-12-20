import { useState, useEffect } from "react";
import {
  isAddress,
  isAddressEqual,
  getAddress,
  toHex,
  zeroAddress,
} from "viem";
import { ArrowRight, Layers, Boxes, Wallet } from "lucide-react";
import {
  compute,
  assets,
  client,
  preview,
  checkChain,
  type Config,
  type Invoice,
} from "./protocol";
import { amount, basisPoints, minimum, display } from "./amounts";
import { simulate, type Terms } from "./transactions";
import { CopyValue, Delivery, date } from "./ui";
import { explain } from "./useInvoice";
import type { Account } from "./account";
import type { Session } from "./session";
import { invoiceLink } from "./links";

type Props = {
  config: Config;
  old?: Invoice;
  id?: bigint;
  account?: Account;
  session: Session;
  connect: () => void;
};
type Quote = { shares: bigint; at: bigint; estimates: readonly bigint[] };
function useQuote(config: Config, text: string, mode: number) {
  const [quote, setQuote] = useState<Quote>();
  const [error, setError] = useState("");
  useEffect(() => {
    let stopped = false;
    setQuote(undefined);
    setError("");
    if (!text || !mode) return;
    const timer = setTimeout(async () => {
      try {
        const shares = amount(text);
        const at = await client.getBlockNumber();
        await checkChain(config, at);
        const estimates = await preview(shares, at);
        if (!stopped) setQuote({ shares, at, estimates });
      } catch (e) {
        if (!stopped) setError(explain(e));
      }
    }, 300);
    return () => {
      clearTimeout(timer);
      stopped = true;
    };
  }, [text, config, mode]);
  return { quote, error };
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
          Replacing {display(old.terms.shares)} Compute ·{" "}
          {old.terms.mode ? "Underlying assets" : "Keep shares"} ·{" "}
          {date(old.terms.expiresAt)} ·{" "}
          {old.terms.expectedPayer === zeroAddress
            ? "Any payer"
            : old.terms.expectedPayer}
          . The previous link will stop accepting payment.
          {old.terms.mode === 1 &&
            terms.mode === 0 &&
            assets.map((a, i) => (
              <div key={a.symbol}>
                {a.symbol} · {display(old.terms.minimumOut[i], a.decimals)}
              </div>
            ))}
        </div>
      )}
      <div className="price">
        {display(terms.shares)} <span>Compute</span>
      </div>
      <p>
        {terms.mode ? "Receive underlying assets" : "Keep shares"} · Expires{" "}
        {date(terms.expiresAt)}
      </p>
      <p>
        Assigned payer ·{" "}
        {terms.expectedPayer === zeroAddress
          ? "Any other wallet"
          : terms.expectedPayer}
      </p>
      {terms.mode === 1 && quote && (
        <>
          {old?.terms.mode === 1 && (
            <Delivery
              floors={terms.minimumOut}
              values={terms.minimumOut}
              previous={old.terms.minimumOut}
              block={quote.at}
            />
          )}
          <Delivery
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
        Registration uses gas · Estimated {gas.toLocaleString("en-US")} gas on
        the local fork.
      </p>
    </>
  );
}

export function Editor({ config, old, id, account, session, connect }: Props) {
  const [text, setText] = useState(old ? display(old.terms.shares) : "0.25");
  const [mode, setMode] = useState(old?.terms.mode ?? 1);
  const [payer, setPayer] = useState(
    old && old.terms.expectedPayer !== zeroAddress
      ? old.terms.expectedPayer
      : "",
  );
  const [days, setDays] = useState("7");
  const [tolerance, setTolerance] = useState("1");
  const [custom, setCustom] = useState("");
  const [manual, setManual] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const { quote, error: quoteError } = useQuote(config, text, mode);
  const [prepared, setReview] = useState<{
    terms: Terms;
    gas: bigint;
    quote?: Quote;
    recipient: string;
  }>();
  const review =
    prepared?.recipient === account?.address ? prepared : undefined;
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
    if (!account) return connect();
    setBusy(true);
    setError("");
    try {
      const recipient = account.address;
      if (payer.trim() && !isAddress(payer.trim()))
        throw Error("Check the payer address and its checksum.");
      const expectedPayer = payer.trim()
        ? getAddress(payer.trim())
        : zeroAddress;
      if (payer.trim() && expectedPayer === zeroAddress)
        throw Error("Leave payer empty for an unrestricted invoice.");
      if (isAddressEqual(expectedPayer, recipient))
        throw Error("The payer must be different from the recipient.");
      const shares = amount(text);
      const minimumOut = minimums();
      const block = await client.getBlock();
      const terms: Terms = {
        composite: compute,
        mode,
        shares,
        expectedPayer,
        minimumOut,
        clientRef: toHex(crypto.getRandomValues(new Uint8Array(32))),
        expiresAt: block.timestamp + BigInt(days) * 86400n,
      };
      const gas = await simulate(config, recipient, action(terms));
      setReview({ terms, gas, quote, recipient });
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(false);
    }
  }
  if (id && (!old || old.status !== 0))
    return (
      <section className="sheet body">
        <h2>This invoice is no longer open</h2>
        <a href={invoiceLink(config, id)}>Review invoice</a>
      </section>
    );
  if (old && (!account || !isAddressEqual(old.recipient, account.address)))
    return (
      <section className="sheet body">
        <h2>Only the recipient can replace this invoice</h2>
        <button className="primary" onClick={connect}>
          Connect recipient
        </button>
      </section>
    );
  const title = id ? "Replace invoice" : "Create invoice";
  return (
    <article className="sheet body editor">
      <h1>{review ? "Review terms" : title}</h1>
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
            <ArrowRight />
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
            <label>
              Share amount
              <div className="field">
                <input
                  inputMode="decimal"
                  aria-label="Share amount"
                  required
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                />
                <strong>Compute</strong>
              </div>
            </label>
            <div>
              <strong>Delivery</strong>
              <div className="segments">
                <button
                  type="button"
                  aria-pressed={!mode}
                  onClick={() => setMode(0)}
                >
                  <Layers />
                  Keep shares
                </button>
                <button
                  type="button"
                  aria-pressed={!!mode}
                  onClick={() => setMode(1)}
                >
                  <Boxes />
                  Underlying assets
                </button>
              </div>
            </div>
            {mode === 1 && (
              <>
                <label>
                  Quantity tolerance
                  <select
                    value={tolerance}
                    onChange={(e) => {
                      setTolerance(e.target.value);
                      if (e.target.value === "manual" && quote)
                        setManual(
                          quote.estimates.map((q, i) =>
                            display(minimum(q, 100n), assets[i].decimals),
                          ),
                        );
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
                {tolerance === "custom" && (
                  <label>
                    Custom percentage
                    <input
                      required
                      inputMode="decimal"
                      value={custom}
                      onChange={(e) => setCustom(e.target.value)}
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
                          setManual(next);
                        }}
                      />
                    </label>
                  ))}
                {quoteError ? (
                  <p role="alert">{quoteError}</p>
                ) : quote ? (
                  <p className="hint">
                    Estimated at block {quote.at.toLocaleString("en-US")} ·
                    Review each minimum before signing. Protection applies to
                    quantities only.
                  </p>
                ) : (
                  <small>Waiting for estimate…</small>
                )}
              </>
            )}
            <label>
              Expires in
              <select value={days} onChange={(e) => setDays(e.target.value)}>
                {[1, 3, 7, 14, 30].map((n) => (
                  <option key={n} value={n}>
                    {n} day{n === 1 ? "" : "s"}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Assigned payer (optional)
              <input
                value={payer}
                onChange={(e) => setPayer(e.target.value)}
                placeholder="Any wallet except the recipient"
              />
            </label>
            {error && <p role="alert">{error}</p>}
            <button className="primary" disabled={busy || !!(mode && !quote)}>
              {!account ? (
                <>
                  <Wallet />
                  Connect wallet
                </>
              ) : busy ? (
                "Checking terms…"
              ) : (
                <>
                  Review invoice <ArrowRight />
                </>
              )}
            </button>
          </fieldset>
        </form>
      )}
    </article>
  );
}
