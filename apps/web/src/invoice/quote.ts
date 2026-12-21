import { useEffect, useState } from "react";
import { checkChain, client, preview, type Config } from "../network/protocol";
import { amount } from "../amounts";
import { explain } from "../network/errors";

export type Quote = {
  shares: bigint;
  at: bigint;
  estimates: readonly bigint[];
};
type Estimate = { quote?: Quote; error?: string };

export async function readQuote(config: Config, text: string): Promise<Quote> {
  const shares = amount(text);
  const at = await client.getBlockNumber();
  await checkChain(config, at);
  const estimates = await preview(shares, at);
  return { shares, at, estimates };
}

function watchQuote(
  config: Config,
  text: string,
  onResult: (estimate: Estimate) => void,
) {
  let retired = false;
  const timer = setTimeout(load, 300);
  async function load() {
    try {
      const quote = await readQuote(config, text);
      if (!retired) onResult({ quote });
    } catch (error) {
      if (!retired) onResult({ error: explain(error) });
    }
  }
  return () => {
    clearTimeout(timer);
    retired = true;
  };
}

export function useQuote(config: Config, text: string, mode: number) {
  const [estimate, setEstimate] = useState<Estimate>({});
  useEffect(() => {
    setEstimate({});
    if (text && mode) return watchQuote(config, text, setEstimate);
  }, [text, config, mode]);
  return estimate;
}
