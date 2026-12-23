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

  const [shares, holdings, nativeBalance] = await Promise.all([
    balance(compute),
    Promise.all(assets.map(({ address }) => balance(address))),
    typeof client.getBalance === "function"
      ? client
          .getBalance({ address: holder, blockNumber })
          .catch(() => undefined)
      : Promise.resolve(undefined),
  ]);
  // Some dust balances round to zero for at least one constituent.
  const estimates = shares
    ? await preview(shares, blockNumber).catch(() => undefined)
    : undefined;
  const verified = await client.getBlock({ blockNumber });
  if (verified.hash !== block.hash) throw Error("Portfolio block changed.");
  return {
    holder,
    shares,
    holdings,
    ...(nativeBalance !== undefined ? { nativeBalance } : {}),
    estimates,
    block: blockNumber,
    blockHash: block.hash,
  };
}

export type PortfolioSnapshot = Awaited<ReturnType<typeof readPortfolio>>;

export async function previewPortfolioRedemption(
  snapshot: PortfolioSnapshot,
  shares: bigint,
) {
  if (shares > snapshot.shares)
    throw Error("Amount exceeds the checked Compute balance.");
  const estimates = await preview(shares, snapshot.block);
  if (
    (await client.getBlock({ blockNumber: snapshot.block })).hash !==
    snapshot.blockHash
  )
    throw Error("Portfolio block changed. Check the portfolio again.");
  return estimates;
}
