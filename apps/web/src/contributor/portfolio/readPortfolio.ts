import { erc20Abi, type Address } from "viem";
import {
  assets,
  checkChain,
  client,
  compute,
  loadConfig,
  preview,
} from "../../network/protocol";

export async function readPortfolio(holder: Address) {
  const config = await loadConfig();
  const block = await client.getBlock();
  const blockNumber = block.number;
  await checkChain(config, blockNumber);

  function balance(address: Address) {
    return client.readContract({
      address,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [holder],
      blockNumber,
    });
  }

  const [shares, holdings] = await Promise.all([
    balance(compute),
    Promise.all(assets.map(({ address }) => balance(address))),
  ]);
  // Some dust balances round to zero for at least one constituent.
  const estimates = shares
    ? await preview(shares, blockNumber).catch(() => undefined)
    : undefined;
  const verified = await client.getBlock({ blockNumber });
  if (verified.hash !== block.hash) throw Error("Portfolio block changed.");
  return { holder, shares, holdings, estimates, block: blockNumber };
}

export type PortfolioSnapshot = Awaited<ReturnType<typeof readPortfolio>>;
