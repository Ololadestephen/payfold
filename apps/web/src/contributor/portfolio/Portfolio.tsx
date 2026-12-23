import { useEffect, useState } from "react";
import { ArrowLeftRight, ArrowUpRight } from "lucide-react";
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

function shortBalance(value: bigint) {
  const exact = display(value);
  const [whole, fraction = ""] = exact.split(".");
  if (fraction.length <= 6) return exact;
  const digits = fraction.slice(0, 6).replace(/0+$/, "");
  if (!digits && whole === "0") return "<0.000001";
  return "≈ " + whole + (digits ? "." + digits : "");
}

function showConversion() {
  const panel = document.getElementById("convert-panel");
  if (panel instanceof HTMLDetailsElement) {
    panel.open = true;
    const target =
      panel.querySelector<HTMLInputElement>("#local-conversion-shares") ??
      panel.querySelector("summary");
    target?.focus();
    panel.scrollIntoView({ block: "nearest" });
  }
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
          <h2>Compute balance</h2>
          <UsdEstimate shares={data.shares} />
          <p>
            <strong>{shortBalance(data.shares)} Compute</strong>
          </p>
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
            : shortBalance(data.nativeBalance) + " HYPE"}
        </strong>
      </div>
      {ownConfig && (
        <div className="overviewActions">
          <a className="action" href="#/send">
            <ArrowUpRight size={17} aria-hidden />
            Send
          </a>
          <Receive address={data.holder} />
          {!SANDBOX &&
            data.block > conversionPin &&
            BigInt(ownConfig.deploymentBlock) > conversionPin && (
              <button className="outline" onClick={showConversion}>
                <ArrowLeftRight size={17} aria-hidden />
                Convert
              </button>
            )}
        </div>
      )}
      <details className="overviewPanel balanceDetails">
        <summary>Balance details</summary>
        <p>Exact balance · {display(data.shares)} Compute</p>
        {data.nativeBalance !== undefined && (
          <p>Gas balance · {display(data.nativeBalance)} HYPE</p>
        )}
        <PriceSource />
        <p className="hint">
          {MAINNET
            ? "Balances on Elysium at block "
            : "Local balances at block "}
          {data.block.toLocaleString("en-US")}.
        </p>
        <h3>Underlying assets</h3>
        <ul className="portfolioAssets">
          {assets.map(({ symbol, decimals }, index) => (
            <li key={symbol}>
              <h4>
                <Coin i={index} />
                <span>
                  {symbol}
                  <small>{assets[index].name}</small>
                </span>
              </h4>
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
            Estimates show what you’d receive for all the Compute in this
            wallet.
          </p>
        )}
        {!estimateAvailable && (
          <p className="hint">
            {data.shares === 0n
              ? "This wallet has no Compute shares to redeem."
              : "A redemption estimate is unavailable for this balance."}
          </p>
        )}
      </details>
      {ownConfig && <RecentPayments config={ownConfig} data={data} />}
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
    // Keep the same snapshot mounted through a pending review when connecting its holder.
    if (!holder || holder !== query?.holder) {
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

  return (
    <article className="reading portfolio">
      <h1>Overview</h1>
      {!account && !query && (
        <section className="walletWelcome">
          <h2>Welcome to Payfold</h2>
          <p>
            See your balances, receive payments and convert Compute to USDC.
          </p>
          {connect && (
            <button className="action" onClick={connect}>
              Sign in to view balances
            </button>
          )}
        </section>
      )}
      {account &&
        (!query || !isAddressEqual(query.holder, account.address)) && (
          <button
            className="textLink"
            onClick={() => {
              setQuery({ holder: account.address });
              setInvalid(false);
            }}
          >
            View my wallet
          </button>
        )}
      {invalid && (
        <p id="portfolio-error" role="alert">
          Enter a valid nonzero wallet address.
        </p>
      )}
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
          {(!SANDBOX || current.data.shares > 0n) && (
            <details
              className="overviewPanel"
              key={"redeem-" + current.data.holder}
            >
              <summary>Redeem Compute</summary>
              {current.data.shares > 0n && (
                <RedemptionPreview snapshot={current.data} />
              )}
              {!SANDBOX && <RedemptionAction snapshot={current.data} />}
            </details>
          )}
          {current.data.shares > 0n && (
            <details
              className="overviewPanel"
              key={"quote-" + current.data.holder}
            >
              <summary>Check swap rates</summary>
              <ConversionPreview balance={current.data.shares} />
            </details>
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
