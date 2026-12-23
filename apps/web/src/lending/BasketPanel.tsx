import { display } from "../amounts";
import { assets } from "../network/montra";
import type { Basket } from "./basket";

const millisecondsPerSecond = 1000;
function utc(timestamp: bigint) {
  return (
    new Date(Number(timestamp) * millisecondsPerSecond)
      .toISOString()
      .slice(0, 19)
      .replace("T", " ") + " UTC"
  );
}

export function BasketPanel({ basket }: { basket: Basket }) {
  const expired = basket.quote === null;
  return (
    <section className="loanMarket loanBasket" aria-label="Compute valuation">
      <div className="loanPair">
        <h2>Inside 1 Compute</h2>
        <strong>
          {basket.quote === null
            ? "Price unavailable"
            : display(basket.quote, 24) + " USDC"}
        </strong>
      </div>
      <p>Redemption preview · Simulated prices per token</p>
      <dl>
        {assets.map(({ symbol, decimals }, i) => (
          <div key={symbol}>
            <dt>
              {display(basket.amounts[i], decimals)} {symbol}
            </dt>
            <dd>{display(basket.microUsdc[i], 6)} USDC</dd>
          </div>
        ))}
      </dl>
      {expired ? (
        <p role="alert">
          Prices expired. Borrowing and liquidations are paused. You can still
          repay or add collateral. Run <code>npm run basket:refresh</code> in
          apps/web, then select Refresh.
        </p>
      ) : (
        <p>
          Updated {utc(basket.observedAt)} · Expires {utc(basket.expiresAt)} on
          the fork.
        </p>
      )}
    </section>
  );
}
