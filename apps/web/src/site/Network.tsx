import { MAINNET } from "../network/release";
import { AssetValue, PriceSource } from "../MarketPrice";
import { useEffect, useRef, useState } from "react";
import { Coin } from "../ui";
import { display, minimum } from "../amounts";
import { readQuote, type Quote } from "../invoice/quote";
import { assets, loadConfig, type Config } from "../network/protocol";
import { LOCAL_CHAIN_ID, LOCAL_RPC_URL } from "../network/local";

type BasketState = { config: Config; quote: Quote } | "failed";

async function loadBasket(): Promise<BasketState> {
  try {
    const config = await loadConfig();
    const quote = await readQuote(config, "1");
    return { config, quote };
  } catch {
    return "failed";
  }
}

function watchBasket(update: (state: BasketState) => void) {
  let current = true;
  void loadBasket().then((result) => {
    if (current) update(result);
  });
  return () => {
    current = false;
  };
}

function useBasket(enabled = true) {
  const [state, setState] = useState<BasketState>();
  const [revision, refresh] = useState(0);
  useEffect(
    () => (enabled ? watchBasket(setState) : undefined),
    [enabled, revision],
  );
  function recheck() {
    setState(undefined);
    refresh(revision + 1);
  }
  return { state, recheck };
}

function Snapshot({
  state,
  recheck,
  network = false,
  tolerance,
}: ReturnType<typeof useBasket> & {
  network?: boolean;
  tolerance?: bigint;
}) {
  return (
    <div className="payout" aria-live="polite">
      {!state ? (
        <p role="status">Checking the network…</p>
      ) : state === "failed" ? (
        <p role="alert">Couldn’t verify the network. Refresh to try again.</p>
      ) : network ? (
        <dl className="connection">
          <dt>Verified block</dt>
          <dd>{state.quote.at.toLocaleString("en-US")}</dd>
          <dt>Chain ID</dt>
          <dd>{LOCAL_CHAIN_ID}</dd>
          <dt>Wallet RPC</dt>
          <dd>{LOCAL_RPC_URL}</dd>
          <dt>Payfold contract</dt>
          <dd>
            {MAINNET ? (
              <a
                href={
                  "https://elysium.kinetiq.xyz/address/" + state.config.address
                }
                className="textLink"
                target="_blank"
                rel="noreferrer"
              >
                {state.config.address}
              </a>
            ) : (
              state.config.address
            )}
          </dd>
        </dl>
      ) : (
        <>
          <div className="caption">
            <span>Asset</span>
            <span>
              {tolerance === undefined
                ? "Estimated for 1 Compute"
                : "Minimum for 1 Compute"}
            </span>
          </div>
          {assets.map(({ symbol, decimals, name }, i) => (
            <div className="line" key={symbol}>
              <span>
                <Coin i={i} />
                <span>
                  {symbol}
                  <small>{name}</small>
                </span>
              </span>
              <span className="assetNumbers">
                {tolerance === undefined && (
                  <AssetValue units={state.quote.estimates[i]} index={i} />
                )}
                <span className="quantity">
                  {display(
                    tolerance === undefined
                      ? state.quote.estimates[i]
                      : minimum(state.quote.estimates[i], tolerance),
                    decimals,
                  )}
                </span>
              </span>
            </div>
          ))}
        </>
      )}
      <div className="snapshotFoot">
        {state && state !== "failed" && !network && (
          <p>
            {MAINNET ? "Elysium" : "Local"} block{" "}
            {state.quote.at.toLocaleString("en-US")}
          </p>
        )}
        {state && (
          <button type="button" className="textLink" onClick={recheck}>
            {network || state === "failed" ? "Check again" : "Refresh estimate"}
          </button>
        )}
      </div>
    </div>
  );
}

export function Basket() {
  const section = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(
    () => typeof IntersectionObserver === "undefined",
  );
  useEffect(() => {
    if (visible || !section.current) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) setVisible(true);
      },
      { rootMargin: "300px" },
    );
    observer.observe(section.current);
    return () => observer.disconnect();
  }, [visible]);
  const basket = useBasket(visible);
  const lending =
    basket.state &&
    basket.state !== "failed" &&
    (basket.state.config.fixedTerm || basket.state.config.lendingOracle);
  const [tolerance, setTolerance] = useState<bigint>();
  return (
    <section
      className="choiceArea"
      ref={section}
      onFocus={() => setVisible(true)}
    >
      <div className="wrap split">
        <div>
          <h2>
            Inside a <em>Compute share</em>
          </h2>
          <p>
            Each share holds four tokens. Choose a tolerance to see the minimum
            you’d accept for each one. Market values can still change.
          </p>
          <PriceSource />
          <div
            className="tolerance"
            role="group"
            aria-label="Quantity tolerance"
          >
            {([undefined, 50n, 100n, 200n] as const).map((value) => (
              <button
                key={String(value)}
                aria-pressed={value === tolerance}
                onClick={() => setTolerance(value)}
              >
                {value === undefined ? "Estimate" : display(value, 2) + "%"}
              </button>
            ))}
          </div>
        </div>
        <Snapshot {...basket} tolerance={tolerance} />
      </div>
      {lending && (
        <div className="wrap split lendingIntro">
          <div>
            <h2>
              After <em>payday</em>
            </h2>
            <p>
              Review fixed-term loans. Lenders set the amount, repayment and
              collateral.
            </p>
            <a className="textLink" href="#/activity">
              View transaction history
            </a>
          </div>
          <div>
            <h3>
              <a className="textLink" href="#/borrow">
                Borrow USDC
              </a>
            </h3>
            <p>
              Pledge Compute to borrow USDC. Repay before the grace period ends
              or lose up to 80% of your collateral.
            </p>
            <h3>
              <a className="textLink" href="#/earn">
                Earn on USDC
              </a>
            </h3>
            <p>
              Offer USDC for a fixed return if repaid. On default, the pledged
              Compute may be worth less than you lent.
            </p>
          </div>
        </div>
      )}
    </section>
  );
}

export function Network() {
  const basket = useBasket();
  if (MAINNET)
    return (
      <article className="reading">
        <h1>Elysium mainnet</h1>
        <p>
          Use HYPE for gas and Compute for payments. Check the network before
          signing.
        </p>
        <Snapshot {...basket} network />
        <a className="action" href="#/send">
          Send payment
        </a>
      </article>
    );
  return (
    <article className="reading">
      <h1>
        Local <em>Elysium fork</em>
      </h1>
      <p>
        Payfold uses an isolated copy of Elysium on this computer. Wallet
        signatures create transactions here using test funds. Both parties need
        access to the same session.
      </p>
      <Snapshot {...basket} network />
      <h2>Signing with a browser wallet</h2>
      <p>
        Use a test account with HYPE for gas. Add the local network to your
        wallet with the RPC and chain ID above. The payer also needs Compute.
        Select <strong>Sign in</strong> and choose your browser extension.
      </p>
      <p>
        The app checks the network and the deployment block before connecting.
        Restarting the fork can invalidate old links.
      </p>
      <a className="action" href="#/send">
        Send payment
      </a>
    </article>
  );
}
