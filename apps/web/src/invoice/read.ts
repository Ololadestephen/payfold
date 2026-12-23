import { useEffect, useState } from "react";
import { erc20Abi, isAddressEqual, zeroAddress, type Address } from "viem";
import {
  checkChain,
  client,
  compute,
  preview,
  readInvoice,
  verifyReceipt,
  type Invoice,
  type Config,
} from "../network/protocol";
import { simulate } from "../settlement/transactions";
import { display } from "../amounts";

import { explain } from "../network/errors";

async function funds(account: Address, config: Config, blockNumber: bigint) {
  const token = { address: compute, abi: erc20Abi, blockNumber };
  const [balance, allowance] = await Promise.all([
    client.readContract({
      ...token,
      functionName: "balanceOf",
      args: [account],
    }),
    client.readContract({
      ...token,
      functionName: "allowance",
      args: [account, config.address],
    }),
  ]);
  return { balance, allowance };
}

export type Snapshot = {
  invoice: Invoice;
  block: bigint;
  estimates?: readonly bigint[];
  receipt?: Awaited<ReturnType<typeof verifyReceipt>>;
  failure?: string;
  wallet?: Awaited<ReturnType<typeof funds>>;
  gas?: bigint;
  action?: "approve" | "revoke" | "pay";
};
async function inspect(
  config: Config,
  id: bigint,
  account: Address | undefined,
  block: bigint,
) {
  await checkChain(config, block);
  const invoice = await readInvoice(config, id, block);
  const data: Snapshot = { invoice, block };
  const { terms, recipient, status } = invoice;
  if (status === 1) {
    try {
      data.receipt = await verifyReceipt(config, id, invoice);
    } catch (error) {
      data.failure = "Verification failed. " + explain(error);
    }
    return data;
  }
  const owner = account && isAddressEqual(account, recipient);
  if (account && !owner) data.wallet = await funds(account, config, block);
  if (status !== 0) return data;
  if (terms.mode === 1) {
    try {
      data.estimates = await preview(terms.shares, block);
    } catch (error) {
      data.failure = explain(error);
      return data;
    }
    if (terms.minimumOut.some((floor, i) => floor > data.estimates![i]))
      data.failure = "Below invoice minimum";
  }
  if (!account || owner || data.failure || !data.wallet) return data;
  if (
    terms.expectedPayer !== zeroAddress &&
    !isAddressEqual(account, terms.expectedPayer)
  ) {
    data.failure = "This invoice is assigned to another payer.";
  } else if (data.wallet.balance < terms.shares) {
    data.failure =
      "Insufficient shares. You need " +
      display(terms.shares - data.wallet.balance) +
      " more Compute.";
  } else {
    const kind =
      data.wallet.allowance === terms.shares
        ? "pay"
        : data.wallet.allowance === 0n
          ? "approve"
          : "revoke";
    try {
      data.gas = await simulate(config, account, { kind, id });
      data.action = kind;
    } catch (error) {
      data.failure = "Simulation failed. " + explain(error);
    }
  }
  return data;
}

type ReadState = { key: string; data?: Snapshot; error?: string };
export function useInvoice(
  config: Config,
  id: bigint | undefined,
  account: Address | undefined,
  revision: number,
) {
  const key = [config.deploymentBlockHash, id, account, revision].join(":");
  const [result, setResult] = useState<ReadState>();
  useEffect(() => {
    if (!id) return;
    let stopped = false,
      timer: number,
      prior: string | undefined;
    async function refresh(invoiceId: bigint) {
      try {
        const head = await client.getBlock();
        if (head.hash !== prior) {
          const data = await inspect(config, invoiceId, account, head.number);
          if (stopped) return;
          if ((await client.getBlock({ blockNumber: head.number })).hash !== head.hash) {
            prior = undefined;
            if (!stopped) setResult({ key });
            return;
          }
          prior = data.failure ? undefined : head.hash;
          if (!stopped) setResult({ key, data });
        }
      } catch (error) {
        prior = undefined;
        if (!stopped) setResult({ key, error: explain(error) });
      } finally {
        if (!stopped) timer = window.setTimeout(() => refresh(invoiceId), 3500);
      }
    }
    void refresh(id);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [key, account, config, id]);
  return result?.key === key ? result : undefined;
}
