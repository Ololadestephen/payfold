import { useState, type FormEvent } from "react";
import { amount, basisPoints, display, minimum } from "../../amounts";
import { explain } from "../../errors";
import { UsdEstimate } from "../../MarketPrice";
import { RedemptionAction } from "./RedemptionAction";
import { Delivery } from "../../ui";
import {
  previewPortfolioRedemption,
  type PortfolioSnapshot,
} from "./readPortfolio";

export function RedemptionPreview({
  snapshot,
}: {
  snapshot: PortfolioSnapshot;
}) {
  const [text, setText] = useState(display(snapshot.shares));
  const [tolerance, setTolerance] = useState("1");
  const [result, setResult] = useState<{
    shares: bigint;
    estimates: readonly bigint[];
  }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setResult(undefined);
    setError("");
    setBusy(true);
    try {
      const shares = amount(text);
      const estimates = await previewPortfolioRedemption(snapshot, shares);
      setResult({ shares, estimates });
    } catch (error) {
      setError(explain(error));
    } finally {
      setBusy(false);
    }
  }

  const bps = basisPoints(tolerance);
  const floors = result?.estimates.map((value) => minimum(value, bps));
  return (
    <section className="portfolioHoldings" aria-labelledby="redemption-heading">
      <h2 id="redemption-heading">Preview a redemption</h2>
      <p>
        Choose how many Compute shares to preview using the checked portfolio
        balance.
      </p>
      <form className="redemptionForm" onSubmit={submit}>
        <label htmlFor="redemption-shares">Shares to redeem</label>
        <div className="field">
          <input
            id="redemption-shares"
            inputMode="decimal"
            autoComplete="off"
            required
            value={text}
            readOnly={busy}
            onChange={(event) => {
              setText(event.target.value);
              setResult(undefined);
              setError("");
            }}
          />
          <strong>Compute</strong>
        </div>
        <label htmlFor="redemption-tolerance">Quantity tolerance</label>
        <select
          id="redemption-tolerance"
          value={tolerance}
          onChange={(event) => setTolerance(event.target.value)}
        >
          <option value="0.5">0.5%</option>
          <option value="1">1%</option>
          <option value="2">2%</option>
        </select>
        <button className="action" disabled={busy}>
          {busy ? "Checking estimate…" : "Check redemption estimate"}
        </button>
        {error && <p role="alert">{error}</p>}
      </form>
      {result && floors && (
        <div className="redemptionResult" aria-live="polite">
          <p>
            <UsdEstimate shares={result.shares} />
            {display(result.shares)} Compute
          </p>
          <Delivery
            kind="redemption"
            values={result.estimates}
            floors={floors}
            block={snapshot.block}
          />
          <p className="hint">
            Suggested minimums apply to token quantities. This estimate uses the
            portfolio’s checked block. Check the portfolio again for newer
            balances.
          </p>
          <RedemptionAction
            key={tolerance}
            snapshot={snapshot}
            terms={{ holder: snapshot.holder, shares: result.shares, floors }}
          />
        </div>
      )}
    </section>
  );
}
