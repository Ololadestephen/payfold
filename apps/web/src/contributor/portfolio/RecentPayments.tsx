import { useState, useEffect } from "react";
import { isAddressEqual, isHash, zeroHash, type Address } from "viem";
import { abi } from "../../abi";
import { display } from "../../amounts";
import { client, type Config } from "../../network/local";
import { short } from "../../ui";
import type { PortfolioSnapshot } from "./readPortfolio";

const recentPaymentWindow = 2000n;

// Read only the signed-in wallet's direct payment logs near this snapshot.
// The transaction detail page separately verifies the receipt and finality.
export async function recentPayments(config: Config, data: PortfolioSnapshot) {
  const { holder, block, blockHash } = data;
  const start = BigInt(config.deploymentBlock);
  const fromBlock =
    block >= start + recentPaymentWindow
      ? block - (recentPaymentWindow - 1n)
      : start;
  const read = (args: { sender: Address } | { recipient: Address }) =>
    client.getContractEvents({
      address: config.address,
      abi,
      eventName: "DirectPayment",
      strict: true,
      args,
      fromBlock,
      toBlock: block,
    });
  const [sent, received] = await Promise.all([
    read({ sender: holder }),
    read({ recipient: holder }),
  ]);
  if ((await client.getBlock({ blockNumber: block })).hash !== blockHash)
    throw Error("Wallet snapshot changed.");
  const payments = new Map<string, (typeof sent)[number]>();
  for (const log of [...sent, ...received]) {
    if (
      log.removed ||
      !isAddressEqual(log.address, config.address) ||
      !isHash(log.transactionHash) ||
      log.transactionHash === zeroHash ||
      !log.blockHash ||
      log.blockNumber < fromBlock ||
      log.blockNumber > block
    )
      continue;
    if (
      !isAddressEqual(log.args.sender, holder) &&
      !isAddressEqual(log.args.recipient, holder)
    )
      continue;
    payments.set(log.transactionHash + ":" + log.logIndex, log);
  }
  return [...payments.values()]
    .sort((a, b) =>
      a.blockNumber === b.blockNumber
        ? b.logIndex - a.logIndex
        : a.blockNumber > b.blockNumber
          ? -1
          : 1,
    )
    .slice(0, 3);
}

export function RecentPayments({
  config,
  data,
}: {
  config: Config;
  data: PortfolioSnapshot;
}) {
  const [rows, setRows] = useState<Awaited<
    ReturnType<typeof recentPayments>
  > | null>();
  useEffect(() => {
    let active = true;
    recentPayments(config, data).then(
      (entries) => {
        if (active) setRows(entries);
      },
      () => {
        if (active) setRows(null);
      },
    );
    return () => {
      active = false;
    };
  }, [config, data]);
  return (
    <section className="recentPayments" aria-label="Recent payments">
      <div>
        <h2>Recent payments</h2>
        <a href="#/activity" className="textLink">
          Activity
        </a>
      </div>
      {rows === undefined ? (
        <p role="status">Checking recent payments…</p>
      ) : rows === null ? (
        <p>Recent payments are unavailable. Refresh to try again.</p>
      ) : rows.length === 0 ? (
        <p>No recent direct payments.</p>
      ) : (
        <ul>
          {rows.map(({ args, transactionHash, logIndex }) => {
            const incoming = isAddressEqual(args.recipient, data.holder);
            return (
              <li key={transactionHash + ":" + logIndex}>
                <a href={"#/transaction/" + transactionHash}>
                  <span>
                    {incoming ? "From " : "To "}
                    {short(incoming ? args.sender : args.recipient)}
                  </span>
                  <strong className={incoming ? "incomingCompute" : undefined}>
                    {incoming ? "+" : "−"}
                    {display(args.shares)} Compute
                  </strong>
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
