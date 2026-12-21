import { useEffect, useState, useMemo } from "react";
import { useMarketPrice } from "../MarketPrice";
import { sharesForUsd } from "../network/valuation";
import { amount, display } from "../amounts";
import { loadConfig } from "../network/local";
import { readQuote, type Quote } from "../invoice/quote";
import { type Choice } from "../invoice/payoutDraft";
import { openConversionMarket } from "../network/conversionQuote";

async function swapQuote(shares: bigint) {
  const market = await openConversionMarket();
  const { usdcOut } = await market.quote(shares);
  await market.confirmBlock();
  if (!usdcOut || usdcOut <= 0n) throw Error("No swap output");
  return { out: usdcOut, at: market.block, time: market.timestamp };
}

async function basketQuote(shares: bigint) {
  return readQuote(await loadConfig(), display(shares));
}

function useEstimate<T>(
  shares: bigint | undefined,
  load: (value: bigint) => Promise<T>,
  revision: number,
) {
  const request = useMemo(() => ({ shares, revision }), [shares, revision]);
  const [result, setResult] = useState<{
    request: typeof request;
    value: T | null;
  }>();
  useEffect(() => {
    if (!shares) return;
    let active = true;
    const timer = setTimeout(async () => {
      const value = await load(shares).catch(() => null);
      if (active) setResult({ request, value });
    }, 350);
    return () => {
      clearTimeout(timer);
      active = false;
    };
  }, [shares, load, request]);
  return result?.request === request ? result.value : undefined;
}

export function usePayout() {
  const price = useMarketPrice();
  const [usd, setUsd] = useState("100");
  const [manual, setManual] = useState("");
  const [inShares, setInShares] = useState(false);
  const [choice, select] = useState<Choice>("Keep portfolio");
  const [revision, setRevision] = useState(0);
  const input = inShares ? manual : usd;
  let shares: bigint | undefined;
  let error = "";
  try {
    if (inShares) shares = amount(input);
    else if (price) shares = sharesForUsd(input, price);
  } catch {
    error = inShares
      ? "Enter a positive Compute amount."
      : "Enter a positive USD amount with up to two decimal places.";
  }
  const quote = useEstimate<Quote>(shares, basketQuote, revision);
  const swap = useEstimate(
    choice === "Convert to USDC" ? shares : undefined,
    swapQuote,
    revision,
  );
  return {
    input,
    setInput: inShares ? setManual : setUsd,
    inShares,
    setInShares,
    shares,
    error,
    quote,
    choice,
    select,
    swap,
    refresh: () => setRevision((v) => v + 1),
    price,
  };
}

export type Payout = ReturnType<typeof usePayout>;
