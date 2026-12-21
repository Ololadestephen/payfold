import { erc20Abi, isAddressEqual, zeroAddress, type Address } from "viem";
import { checkChain, client, compute, type Config } from "../network/protocol";
import type { ReviewSnapshot } from "./review";

export function fundingScope(snapshot: ReviewSnapshot, payer: Address) {
  let assigned = 0n;
  let unrestricted = 0n;
  let incomplete = false;
  for (const row of snapshot.rows) {
    if (!("invoice" in row)) {
      incomplete = true;
      continue;
    }
    const { invoice } = row;
    if (invoice.status !== 0 || isAddressEqual(invoice.recipient, payer))
      continue;
    const { expectedPayer, shares } = invoice.terms;
    if (isAddressEqual(expectedPayer, payer)) assigned += shares;
    else if (expectedPayer === zeroAddress) unrestricted += shares;
  }
  return { assigned, unrestricted, incomplete };
}

export async function checkFunding(
  config: Config,
  snapshot: ReviewSnapshot,
  payer: Address,
) {
  const blockNumber = snapshot.block;
  await checkChain(config, blockNumber);
  const [shares, gas] = await Promise.all([
    client.readContract({
      address: compute,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [payer],
      blockNumber,
    }),
    client.getBalance({ address: payer, blockNumber }),
  ]);
  const block = await client.getBlock({ blockNumber });
  if (block.hash !== snapshot.blockHash)
    throw Error("Funding check block changed.");

  const scope = fundingScope(snapshot, payer);
  const shortfall = scope.assigned > shares ? scope.assigned - shares : 0n;
  return { ...scope, shares, gas, shortfall };
}
