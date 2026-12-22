import { useEffect, useState, type FormEvent } from "react";
import { getAddress, isAddress, zeroAddress, type Address } from "viem";
import { display } from "../../amounts";
import { AssetValue, PriceSource, UsdEstimate } from "../../MarketPrice";
import { assets } from "../../network/montra";
import { SANDBOX } from "../../network/local";
import { readPortfolio, type PortfolioSnapshot } from "./readPortfolio";
import { ConversionPreview } from "./ConversionPreview";
import { ConversionAction } from "./ConversionAction";
import { RedemptionAction } from "./RedemptionAction";
import { RedemptionPreview } from "./RedemptionPreview";
import { Coin } from "../../ui";
import "./portfolio.css";

function checkedAddress(input: string): Address | undefined {
  const address = input.trim();
  return isAddress(address) && address !== zeroAddress
    ? getAddress(address)
    : undefined;
}

function Holdings({ data }: { data: PortfolioSnapshot }) {
  const estimateAvailable = !!data.estimates;
  return (
    <section className="portfolioHoldings" aria-label="Wallet holdings">
      <div className="balanceHeading">
        <div>
          <h2>Compute held</h2>
          <UsdEstimate shares={data.shares} />
          <p>
            <strong>{display(data.shares)} Compute</strong>
          </p>
          <PriceSource />
        </div>
        <img alt="" src="/fold-art.svg" width="210" height="136" />
      </div>
      <p className="hint">
        Local balances at block {data.block.toLocaleString("en-US")}. USD uses
        Montra’s current market valuation.
      </p>
      <h2>Underlying assets</h2>
      <ul className="portfolioAssets">
        {assets.map(({ symbol, decimals }, index) => (
          <li key={symbol}>
            <h3>
              <Coin i={index} />
              <span>
                {symbol}
                <small>{assets[index].name}</small>
              </span>
            </h3>
            <dl>
              <dt>
                Held in wallet{" "}
                <AssetValue units={data.holdings[index]} index={index} />
              </dt>
              <dd>{display(data.holdings[index], decimals)}</dd>
              {data.estimates && (
                <>
                  <dt>
                    <span>Estimated from redemption</span>{" "}
                    <AssetValue units={data.estimates[index]} index={index} />
                  </dt>
                  <dd>{display(data.estimates[index], decimals)}</dd>
                </>
              )}
            </dl>
          </li>
        ))}
      </ul>
      {estimateAvailable && (
        <p className="hint">
          The estimate covers all Compute shares held at this block. Your token
          balances are shown separately.
        </p>
      )}
      {!estimateAvailable && (
        <p className="hint">
          {data.shares === 0n
            ? "This wallet has no Compute shares to redeem."
            : "A redemption estimate is unavailable for this balance."}
        </p>
      )}
    </section>
  );
}

export function Portfolio({
  initialAddress = "",
}: {
  initialAddress?: string;
}) {
  const [input, setInput] = useState(initialAddress);
  const [query, setQuery] = useState(() => {
    const holder = checkedAddress(initialAddress);
    return holder ? { holder } : undefined;
  });
  const [result, setResult] = useState<{
    query: { holder: Address };
    data?: PortfolioSnapshot;
  }>();
  const [invalid, setInvalid] = useState(
    !!initialAddress && !checkedAddress(initialAddress),
  );
  const [previousAddress, setPreviousAddress] = useState(initialAddress);
  if (initialAddress !== previousAddress) {
    setPreviousAddress(initialAddress);
    const holder = checkedAddress(initialAddress);
    // A picker opened from a pasted portfolio can connect its holder.
    // Keep that same snapshot mounted through the pending review.
    if (!holder || holder !== query?.holder) {
      setInput(initialAddress);
      setInvalid(!!initialAddress && !holder);
      setQuery(holder ? { holder } : undefined);
    }
  }
  const current = result?.query === query ? result : undefined;

  useEffect(() => {
    if (!query) return;
    let active = true;
    readPortfolio(query.holder).then(
      (data) => {
        if (active) setResult({ query, data });
      },
      () => {
        if (active) setResult({ query });
      },
    );
    return () => {
      active = false;
    };
  }, [query]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const holder = checkedAddress(input);
    setInvalid(!holder);
    setQuery(holder ? { holder } : undefined);
  }

  return (
    <article className="reading portfolio">
      <h1>
        Wallet <em>portfolio</em>
      </h1>
      <p>
        Paste a wallet address to check its Compute shares and tokens on the
        local Elysium fork. No connection needed.
      </p>
      <form className="lookup quickLookup" onSubmit={submit}>
        <label htmlFor="portfolio-address">Wallet address</label>
        <input
          id="portfolio-address"
          autoComplete="off"
          spellCheck={false}
          maxLength={42}
          autoCapitalize="none"
          placeholder="0x…"
          onBlur={() => setInvalid(!!input && !checkedAddress(input))}
          value={input}
          aria-invalid={invalid}
          aria-describedby={invalid ? "portfolio-error" : undefined}
          onChange={(event) => {
            setInput(event.target.value);
            setQuery(undefined);
            setInvalid(false);
          }}
        />
        <button className="action" disabled={!!query && !current}>
          {query && !current ? "Checking…" : "Check portfolio"}
        </button>
        {invalid && (
          <p id="portfolio-error" role="alert">
            Enter a valid nonzero wallet address.
          </p>
        )}
      </form>
      {query && !current && <p role="status">Checking portfolio…</p>}
      {current && !current.data && (
        <p role="alert">
          Could not verify the portfolio. Check the local fork and try again.
        </p>
      )}
      {current?.data && (
        <>
          <Holdings data={current.data} />
          {!SANDBOX && (
            <ConversionAction
              key={current.data.holder}
              holder={current.data.holder}
              block={current.data.block}
            />
          )}
          {!SANDBOX && <RedemptionAction snapshot={current.data} />}
          {current.data.shares > 0n && (
            <>
              <RedemptionPreview snapshot={current.data} />
              <ConversionPreview balance={current.data.shares} />
            </>
          )}
          {SANDBOX && (
            <p className="hint">
              This sandbox supports invoice settlement. Portfolio previews are
              read-only.
            </p>
          )}
        </>
      )}
    </article>
  );
}
