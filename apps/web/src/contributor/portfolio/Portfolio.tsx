import { useEffect, useState, type FormEvent } from "react";
import { getAddress, isAddress, zeroAddress, type Address } from "viem";
import { display } from "../../amounts";
import { PriceSource, UsdEstimate } from "../../MarketPrice";
import { assets } from "../../network/montra";
import { readPortfolio, type PortfolioSnapshot } from "./readPortfolio";
import { ConversionPreview } from "./ConversionPreview";
import { ConversionAction } from "./ConversionAction";
import { RedemptionAction } from "./RedemptionAction";
import { RedemptionPreview } from "./RedemptionPreview";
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
      <h2>Compute held</h2>
      <UsdEstimate shares={data.shares} />
      <p>
        <strong>{display(data.shares)} Compute</strong>
      </p>
      <PriceSource />
      <p className="hint">
        Local balances at block {data.block.toLocaleString("en-US")}. USD uses
        Montra’s current market valuation.
      </p>
      <h2>Underlying assets</h2>
      <ul className="portfolioAssets">
        {assets.map(({ symbol, decimals }, index) => (
          <li key={symbol}>
            <h3>{symbol}</h3>
            <dl>
              <dt>Held in wallet</dt>
              <dd>{display(data.holdings[index], decimals)}</dd>
              {data.estimates && (
                <>
                  <dt>Estimated from redemption</dt>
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
        Check Compute shares and underlying tokens on the local Elysium fork.
      </p>
      <form className="lookup" onSubmit={submit}>
        <label htmlFor="portfolio-address">Wallet address</label>
        <input
          id="portfolio-address"
          autoComplete="off"
          spellCheck={false}
          maxLength={42}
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
          Check portfolio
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
          <RedemptionAction snapshot={current.data} />
          {current.data.shares > 0n && (
            <>
              <RedemptionPreview snapshot={current.data} />
              <ConversionPreview balance={current.data.shares} />
            </>
          )}
          <ConversionAction
            holder={current.data.holder}
            block={current.data.block}
          />
        </>
      )}
    </article>
  );
}
