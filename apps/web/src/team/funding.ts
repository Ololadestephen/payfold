import { erc20Abi, type Address } from "viem";
import { checkChain, client, compute, type Config } from "../network/protocol";
import { payerInvoices, type KnownInvoice } from "./payerInvoices";
import type { ReviewSnapshot } from "./review";

function total(rows: readonly KnownInvoice[]) {
  return rows.reduce((shares, row) => shares + row.invoice.terms.shares, 0n);
}

export function fundingScope(snapshot: ReviewSnapshot, payer: Address) {
  const { assigned, unassigned, incomplete } = payerInvoices(
    snapshot.rows,
    payer,
  );
  return {
    assigned: total(assigned),
    unrestricted: total(unassigned),
    incomplete,
  };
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
