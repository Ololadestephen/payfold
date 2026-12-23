import { useEffect, useState, type FormEvent } from "react";
import {
  getAddress,
  isAddress,
  isAddressEqual,
  zeroAddress,
  type Address,
} from "viem";
import { display } from "../../amounts";
import { HypeGasPrompt } from "../../HypeGasPrompt";
import { AssetValue, PriceSource, UsdEstimate } from "../../MarketPrice";
import { evaluateGas } from "../../network/gas";
import { assets } from "../../network/montra";
import { MAINNET, SANDBOX } from "../../network/local";
import { readPortfolio, type PortfolioSnapshot } from "./readPortfolio";
import { ConversionPreview } from "./ConversionPreview";
import { ConversionAction } from "./ConversionAction";
import { RedemptionAction } from "./RedemptionAction";
import { RedemptionPreview } from "./RedemptionPreview";
import { usePortfolioWallet } from "./WalletContext";
import { Coin } from "../../ui";
import "./portfolio.css";
import "./overview.css";
import type { Config } from "../../network/local";
import { conversionPin } from "../../network/conversionRoute";
import { Receive } from "./Receive";
import { RecentPayments } from "./RecentPayments";

function checkedAddress(input: string): Address | undefined {
  const address = input.trim();
  return isAddress(address) && address !== zeroAddress
    ? getAddress(address)
    : undefined;
}

function Holdings({
  data,
  ownConfig,
}: {
  data: PortfolioSnapshot;
  ownConfig?: Config;
}) {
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
      <div className="overviewBalances">
        <strong>
          {data.usdcBalance === undefined
            ? "USDC unavailable"
            : display(data.usdcBalance, 6) + " USDC"}
        </strong>
        <strong>
          {data.nativeBalance === undefined
            ? "HYPE unavailable"
            : display(data.nativeBalance) + " HYPE"}
        </strong>
      </div>
      {ownConfig && (
        <div className="overviewActions">
          <a className="action" href="#/send">
            Send
          </a>
          <Receive address={data.holder} />
          {!SANDBOX &&
            data.block > conversionPin &&
            BigInt(ownConfig.deploymentBlock) > conversionPin && (
              <button
                className="outline"
                onClick={() =>
                  document.getElementById("local-conversion-heading")?.focus()
                }
              >
                Convert
              </button>
            )}
        </div>
      )}
      <p className="hint">
        {MAINNET ? "Balances on Elysium at block " : "Local balances at block "}
        {data.block.toLocaleString("en-US")}.
      </p>
      {ownConfig && <RecentPayments config={ownConfig} data={data} />}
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
              <div>
                <dt>Held in wallet</dt>
                <dd>
                  {display(data.holdings[index], decimals)}
                  <AssetValue units={data.holdings[index]} index={index} />
                </dd>
              </div>
              {data.estimates && (
                <div>
                  <dt>Estimated from redemption</dt>
                  <dd>
                    {display(data.estimates[index], decimals)}
                    <AssetValue units={data.estimates[index]} index={index} />
                  </dd>
                </div>
              )}
            </dl>
          </li>
        ))}
      </ul>
      {estimateAvailable && (
        <p className="hint">
          Estimates show what you’d receive for all the Compute in this wallet.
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
  config,
  connect,
}: {
  initialAddress?: string;
  config?: Config;
  connect?: () => void;
}) {
  const { account } = usePortfolioWallet();
  const [input, setInput] = useState(initialAddress);
  const [refreshCount, setRefreshCount] = useState(0);
  const [query, setQuery] = useState(() => {
    const holder = checkedAddress(initialAddress);
    return holder ? { holder } : undefined;
  });
  const [result, setResult] = useState<{
    query: { holder: Address };
    refresh: number;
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
  const current =
    result && result.query === query && result.refresh === refreshCount
      ? result
      : undefined;

  useEffect(() => {
    if (!query) return;
    let active = true;
    const request = config
      ? readPortfolio(query.holder, config)
      : readPortfolio(query.holder);
    request.then(
      (data) => {
        if (active) setResult({ query, refresh: refreshCount, data });
      },
      () => {
        if (active) setResult({ query, refresh: refreshCount });
      },
    );
    return () => {
      active = false;
    };
  }, [query, refreshCount, config]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const holder = checkedAddress(input);
    setInvalid(!holder);
    setQuery(holder ? { holder } : undefined);
  }

  return (
    <article className="reading portfolio">
      <h1>Overview</h1>
      {!account && !query && connect && (
        <section className="walletWelcome">
          <h2>Welcome to Payfold</h2>
          <p>
            See your balances, receive payments and convert Compute to USDC.
          </p>
          <button className="action" onClick={connect}>
            Sign in to view balances
          </button>
        </section>
      )}
      {account &&
        (!query || !isAddressEqual(query.holder, account.address)) && (
          <button
            className="textLink"
            onClick={() => {
              setInput(account.address);
              setQuery({ holder: account.address });
              setInvalid(false);
            }}
          >
            View my wallet
          </button>
        )}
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
      {query && !current && (
        <p className="overviewLoading" role="status">
          Checking portfolio…
        </p>
      )}
      {current && !current.data && (
        <p role="alert">
          Couldn’t load these balances.{" "}
          <button
            className="textLink"
            onClick={() => setRefreshCount((n) => n + 1)}
          >
            Try again
          </button>
        </p>
      )}
      {current?.data && (
        <>
          {account && isAddressEqual(account.address, current.data.holder) && (
            <HypeGasPrompt
              address={current.data.holder}
              verifiedFunds={current.data.shares > 0n}
              status={evaluateGas(current.data.nativeBalance)}
              refreshing={!!query && !current}
              onRefresh={() => setRefreshCount((n) => n + 1)}
            />
          )}
          <Holdings
            data={current.data}
            ownConfig={
              account && isAddressEqual(account.address, current.data.holder)
                ? config
                : undefined
            }
          />
          {!SANDBOX && (
            <ConversionAction
              key={current.data.holder}
              holder={current.data.holder}
              block={current.data.block}
              verifiedConfig={config}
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
