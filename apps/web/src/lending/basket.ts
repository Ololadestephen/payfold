import { isAddressEqual, type Address } from "viem";
import { client, requireCheck, type Config } from "../network/local";
import { abi } from "../abi";
import { preview } from "../network/montra";

const lifetimeSeconds = 3600n;
export function basketMarket(config: Config) {
  return (
    !!config.lendingOracle &&
    isAddressEqual(config.address, config.lendingOracle)
  );
}

export async function readBasket(
  address: Address,
  blockNumber: bigint,
  timestamp: bigint,
) {
  const request = { abi, address, blockNumber };
  const [[observedAt, microUsdc], amounts] = await Promise.all([
    client.readContract({ ...request, functionName: "localPrices" }),
    preview(10n ** 18n, blockNumber),
  ]);
  requireCheck(
    observedAt <= timestamp,
    "The basket timestamp is ahead of this block.",
  );
  const expiresAt = observedAt + lifetimeSeconds;
  const expired = !observedAt || timestamp >= expiresAt;
  // Never substitute the old fixed fixture for an expired basket.
  const quote = expired
    ? null
    : await client.readContract({ ...request, functionName: "price" });
  requireCheck(quote === null || quote > 0n, "No basket price available.");
  return { observedAt, expiresAt, microUsdc, amounts, quote };
}
export type Basket = Awaited<ReturnType<typeof readBasket>>;
