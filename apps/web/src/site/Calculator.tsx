import { Layers, Boxes, Coins } from "lucide-react";
import { AssetValue, PriceSource, UsdEstimate } from "../MarketPrice";
import { display, minimum } from "../amounts";
import { openPayout, payoutChoices } from "../invoice/payoutDraft";
import { assets } from "../network/montra";
import { SANDBOX } from "../network/local";
import { usdcDecimals } from "../network/conversionQuote";
import { Coin, date } from "../ui";
import type { Payout } from "./usePayout";
import "./calculator.css";

export function AssetBreakdown({
  quote,
  floors = false,
}: {
  quote: Payout["quote"];
  floors?: boolean;
}) {
  return (
    <span className="breakdown">
      {assets.map(({ symbol, decimals }, i) => {
        const units = quote?.estimates[i];
        return (
          <span key={symbol}>
            <span>
              <Coin i={i} />
              {symbol}
            </span>
            {units !== undefined && (
              <span>
                <AssetValue index={i} units={units} />
                {display(units, decimals)}
                {floors && (
                  <small>
                    Minimum {display(minimum(units, 100n), decimals)}
                  </small>
                )}
              </span>
            )}
          </span>
        );
      })}
    </span>
  );
}

function Output({ payout }: { payout: Payout }) {
  const { quote, choice, swap, shares } = payout;
  if (!shares) return null;
  if (choice === "Convert to USDC")
    return (
      <>
        <p>
          {SANDBOX
            ? "The sandbox can settle the invoice in Compute and show a USDC swap quote."
            : "Receive Compute first. A separate swap via HYPE needs a new quote and signature after payment."}
        </p>
        {swap ? (
          <>
            <strong>{display(swap.out, usdcDecimals)} USDC estimated</strong>
            <span>
              Suggested swap minimum{" "}
              {display(minimum(swap.out, 100n), usdcDecimals)} USDC at 1%
              tolerance.
            </span>
            <small>
              Elysium mainnet block {swap.at.toLocaleString("en-US")} at{" "}
              {date(swap.time)}. Pool fees included. Liquidity and gas costs may
              differ.
            </small>
          </>
        ) : (
          <span>
            {swap === null
              ? "Couldn’t verify a USDC estimate."
              : "Checking the Elysium market…"}
          </span>
        )}
      </>
    );
  if (choice === "Keep portfolio")
    return (
      <p>
        The recipient keeps the full share amount. They can redeem it later from
        their portfolio.
      </p>
    );
  return (
    <>
      <p>
        Estimated delivery with 1% tolerance. Each minimum protects the token
        quantity. Dollar values can change.
      </p>
      {quote && <AssetBreakdown quote={quote} floors />}
    </>
  );
}

export function Calculator({ payout }: { payout: Payout }) {
  const {
    choice,
    select,
    input,
    setInput,
    shares,
    quote,
    error,
    price,
    inShares,
    setInShares,
    refresh,
  } = payout;
  const icons = [Layers, Boxes, Coins];
  return (
    <section
      className="calculator choiceArea"
      aria-labelledby="calculator-title"
    >
      <div className="wrap split">
        <div>
          <h2 id="calculator-title">
            What will you <em>receive?</em>
          </h2>
          <p>
            Start with a target. Your invoice fixes the number of Compute
            shares. Their market value can change.
          </p>
          <label htmlFor="target">Invoice target</label>
          <div className="field">
            <input
              id="target"
              inputMode="decimal"
              maxLength={48}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              aria-invalid={!!error}
            />
            <strong>{inShares ? "Compute" : "USD"}</strong>
          </div>
          {error && <span role="alert">{error}</span>}
          <PriceSource />
          <button className="textLink" onClick={() => setInShares(!inShares)}>
            {inShares ? "Enter a USD target" : "Enter Compute directly"}
          </button>
        </div>
        <div className="payoutSheet">
          <div
            className="payoutChoices"
            role="group"
            aria-label="Payout preference"
          >
            {payoutChoices.map((label, i) => {
              const Icon = icons[i];
              return (
                <button
                  key={label}
                  id={"payout-" + i}
                  aria-pressed={label === choice}
                  onClick={() => select(label)}
                >
                  <Icon />
                  {label}
                </button>
              );
            })}
          </div>
          <div className="stack" aria-live="polite">
            {shares ? (
              <>
                <div>
                  <UsdEstimate shares={shares} />
                  <strong>{display(shares)} Compute</strong>
                </div>
                <Output payout={payout} />
                {choice !== "Convert to USDC" &&
                  (quote ? (
                    <small>
                      Estimate at block {quote.at.toLocaleString("en-US")}
                    </small>
                  ) : (
                    <small>
                      {quote === null
                        ? import.meta.env.MODE === "mainnet"
                          ? "Estimate unavailable. Check the network."
                          : "Local estimate unavailable. Check the fork."
                        : "Checking the network…"}
                    </small>
                  ))}
              </>
            ) : (
              <span>
                {!inShares && !price
                  ? price === null
                    ? "No current USD quote. Enter Compute directly to continue."
                    : "Checking the Compute price…"
                  : "Enter a valid amount to compare payouts."}
              </span>
            )}
          </div>
          <div className="calcActions">
            <button
              className="action"
              disabled={
                !shares ||
                (!inShares && !price) ||
                (choice === "Receive assets" && !quote)
              }
              onClick={() => {
                if (
                  shares &&
                  (inShares || (price && price.expires > Date.now()))
                )
                  openPayout(shares, choice);
              }}
            >
              {choice === "Convert to USDC"
                ? "Create share invoice"
                : "Use these terms"}
            </button>
            {shares && (
              <button className="textLink" onClick={refresh}>
                Refresh quote
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
