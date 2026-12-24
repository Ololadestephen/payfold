import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { amount, display } from "./amounts";
import endpoints from "./network/montra-endpoints.json";
import { compute, assets } from "./network/montra";
import {
  dollars,
  readPrice,
  sharesForUsd,
  type Price,
} from "./network/valuation";
import { date } from "./ui";

const millisecondsPerSecond = 1000;
const REFRESH_OK_MS = 60_000;
const REFRESH_RETRY_MS = 5_000;
const FETCH_TIMEOUT_MS = 15_000;
const MAX_CLOCK_SKEW_MS = 120_000;
const PriceContext = createContext<Price | undefined | null>(undefined);

function readLivePrice(data: unknown, now: number) {
  const value = (data as { value?: { at?: unknown } } | null)?.value;
  const serverAt =
    typeof value?.at === "number" && Number.isSafeInteger(value.at)
      ? value.at
      : undefined;
  const skew = serverAt !== undefined ? serverAt - now : 0;
  const referenceNow =
    skew > 0 && skew <= MAX_CLOCK_SKEW_MS && serverAt !== undefined
      ? serverAt
      : now;
  return readPrice(data, referenceNow);
}

export function MarketPrice({ children }: { children: ReactNode }) {
  const [price, setPrice] = useState<Price | null>();
  useEffect(() => {
    let active = true;
    let timer: number | undefined;
    let inFlight = false;
    async function refresh() {
      if (inFlight || !active) return;
      inFlight = true;
      clearTimeout(timer);
      let ok = false;
      try {
        const response = await fetch(
          new URL("/api/composites/" + compute.toLowerCase(), endpoints.api),
          {
            credentials: "omit",
            referrerPolicy: "no-referrer",
            redirect: "error",
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
          },
        );
        if (!response.ok) throw Error("Price feed unavailable.");
        const data: unknown = await response.json();
        const next = readLivePrice(data, Date.now());
        if (active) {
          setPrice(next);
          ok = true;
        }
      } catch {
        if (active) {
          setPrice((prev) =>
            prev && Date.now() < prev.expires ? prev : null,
          );
        }
      } finally {
        inFlight = false;
        if (active) {
          timer = window.setTimeout(
            refresh,
            ok ? REFRESH_OK_MS : REFRESH_RETRY_MS,
          );
        }
      }
    }
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    void refresh();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  useEffect(() => {
    if (!price) return;
    const expire = () => {
      if (Date.now() >= price.expires) setPrice(null);
    };
    const timer = window.setTimeout(
      expire,
      Math.max(0, price.expires - Date.now()),
    );
    return () => {
      clearTimeout(timer);
    };
  }, [price]);
  return (
    <PriceContext.Provider value={price}>{children}</PriceContext.Provider>
  );
}

export function useMarketPrice() {
  return useContext(PriceContext);
}

export function AssetValue({ index, units }: { index: number; units: bigint }) {
  const price = useMarketPrice();
  const unit = price?.unitPrices?.[index];
  if (!price || !unit) return null;
  return (
    <span className="assetUsd">
      ≈{" "}
      {dollars(units * 10n ** BigInt(18 - assets[index].decimals), {
        ...price,
        usd: unit,
      })}
    </span>
  );
}

export function PriceSource() {
  const price = useContext(PriceContext);
  return (
    <small className="priceSource">
      {price
        ? "Montra estimates " +
          dollars(10n ** 18n, price) +
          " per Compute as of " +
          date(BigInt(Math.floor(price.at / millisecondsPerSecond))) +
          (price.block
            ? " at market block " + price.block.toLocaleString("en-US")
            : "")
        : price === null
          ? "USD estimate unavailable"
          : "Checking USD estimate…"}
    </small>
  );
}

export function UsdEstimate({ shares }: { shares: bigint }) {
  const price = useContext(PriceContext);
  return price ? (
    <strong className="usdEstimate">≈ {dollars(shares, price)}</strong>
  ) : null;
}

export function InvoiceValue({
  shares,
  label,
}: {
  shares: bigint;
  label: string;
}) {
  const price = useContext(PriceContext);
  return (
    <div>
      {price && (
        <>
          <span>Estimated value now</span>
          <div className="price">
            {dollars(shares, price)} <span>USD</span>
          </div>
        </>
      )}
      <div className="shareLabel">{label}</div>
      <div className={price ? "exactShares" : "price exactShares"}>
        {display(shares)} <span>Compute</span>
      </div>
      <PriceSource />
    </div>
  );
}

export function ShareEstimate({
  text,
  onApply,
}: {
  text: string;
  onApply: (value: string) => void;
}) {
  const price = useContext(PriceContext);
  const [target, setTarget] = useState("");
  const [error, setError] = useState("");
  let shares: bigint | undefined;
  try {
    shares = amount(text);
  } catch {
    // The editor validates incomplete share inputs on review.
  }
  function apply() {
    if (!price) return;
    try {
      onApply(display(sharesForUsd(target, price)));
      setTarget("");
      setError("");
    } catch {
      setError(
        "Use a positive USD amount with up to two decimal places and a current price.",
      );
    }
  }
  return (
    <div>
      {shares && <UsdEstimate shares={shares} />}
      <PriceSource />
      {price && (
        <details className="usdTarget">
          <summary>Calculate shares from USD</summary>
          <label>
            Target value in USD
            <input
              inputMode="decimal"
              value={target}
              onChange={(event) => {
                setTarget(event.target.value);
                setError("");
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  apply();
                }
              }}
            />
          </label>
          <button type="button" className="outline" onClick={apply}>
            Use share amount
          </button>
          {error && <p role="alert">{error}</p>}
          <p className="hint">
            The invoice fixes the share amount. Its dollar value can change.
          </p>
        </details>
      )}
    </div>
  );
}
