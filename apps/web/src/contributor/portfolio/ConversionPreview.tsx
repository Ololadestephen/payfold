import { useState, type FormEvent } from "react";
import { amount, basisPoints, display, minimum } from "../../amounts";
import {
  openConversionMarket,
  usdcDecimals,
} from "../../network/conversionQuote";
import { date } from "../../ui";

type Preview = {
  shares: bigint;
  out: bigint;
  block: bigint;
  timestamp: bigint;
  toUsdc: boolean;
};

const maxPoolInput = (1n << 128n) - 1n;

function ConversionResult({
  result,
  tolerance,
}: {
  result: Preview;
  tolerance: string;
}) {
  const { shares, out, block, timestamp, toUsdc } = result;
  const decimals = toUsdc ? usdcDecimals : 18;
  const symbol = toUsdc ? "USDC" : "HYPE";
  return (
    <div className="redemptionResult" aria-live="polite">
      <dl className="connection">
        <dt>Shares in</dt>
        <dd>{display(shares)} Compute</dd>
        <dt>Estimated output</dt>
        <dd>
          <strong>
            {display(out, decimals)} {symbol}
          </strong>
        </dd>
        <dt>Suggested minimum</dt>
        <dd>
          {display(minimum(out, basisPoints(tolerance)), decimals)} {symbol}
        </dd>
        <dt>Route</dt>
        <dd>{toUsdc ? "Compute → HYPE → USDC" : "Compute → HYPE"}</dd>
      </dl>
      <p className="hint">
        Elysium mainnet block {block.toLocaleString("en-US")} ·{" "}
        {date(timestamp)}. Output includes pool fees. Network fees are separate.
      </p>
    </div>
  );
}

export function ConversionPreview({ balance }: { balance: bigint }) {
  const [text, setText] = useState(display(balance));
  const [asset, setAsset] = useState("USDC");
  const [tolerance, setTolerance] = useState("1");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Preview>();

  function clear() {
    setResult(undefined);
    setError("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    clear();
    let shares: bigint;
    try {
      shares = amount(text);
      if (shares > balance)
        throw Error("Amount exceeds the checked Compute balance.");
      if (shares > maxPoolInput)
        throw Error("Amount exceeds the pool input limit.");
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Check the Compute amount.",
      );
      return;
    }
    const toUsdc = asset === "USDC";
    setBusy(true);
    try {
      const market = await openConversionMarket(toUsdc);
      const quote = await market.quote(shares);
      await market.confirmBlock();
      const out = toUsdc ? quote.usdcOut : quote.hypeOut;
      if (!out || out <= 0n) throw Error("No route output.");
      setResult({
        shares,
        out,
        block: market.block,
        timestamp: market.timestamp,
        toUsdc,
      });
    } catch {
      setError("The market quote couldn’t be verified. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="portfolioHoldings" aria-labelledby="conversion-heading">
      <h2 id="conversion-heading">Preview a conversion</h2>
      <p>
        Compare a Compute sale using an Elysium mainnet quote. This preview
        sends no transaction.
      </p>
      <form className="redemptionForm" onSubmit={submit}>
        <label htmlFor="conversion-shares">Shares to convert</label>
        <div className="field">
          <input
            id="conversion-shares"
            inputMode="decimal"
            autoComplete="off"
            required
            value={text}
            readOnly={busy}
            onChange={(event) => {
              setText(event.target.value);
              clear();
            }}
          />
          <strong>Compute</strong>
        </div>
        <label htmlFor="conversion-asset">Receive</label>
        <select
          id="conversion-asset"
          value={asset}
          disabled={busy}
          onChange={(event) => {
            setAsset(event.target.value);
            clear();
          }}
        >
          <option value="USDC">USDC</option>
          <option value="HYPE">HYPE</option>
        </select>
        <label htmlFor="conversion-tolerance">Conversion tolerance</label>
        <select
          id="conversion-tolerance"
          value={tolerance}
          onChange={(event) => setTolerance(event.target.value)}
        >
          <option value="0.5">0.5%</option>
          <option value="1">1%</option>
          <option value="2">2%</option>
        </select>
        <button className="action" disabled={busy}>
          {busy ? "Checking market quote…" : "Check conversion quote"}
        </button>
        {error && <p role="alert">{error}</p>}
      </form>
      {result && <ConversionResult result={result} tolerance={tolerance} />}
    </section>
  );
}
