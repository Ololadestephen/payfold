import { useEffect, useState } from "react";
import {
  isHash,
  parseEventLogs,
  erc20Abi,
  isAddressEqual,
  type TransactionReceipt,
} from "viem";
import {
  client,
  checkLocalChain,
  checkLocalDeployment,
  loadConfig,
  NETWORK_NAME,
  requireCheck,
} from "./network/local";
import { compute, usdc } from "./lending/market";
import { CopyValue } from "./ui";
import { display } from "./amounts";

async function readReceipt(hash: string) {
  requireCheck(isHash(hash), "Invalid transaction hash.");
  const config = await loadConfig();
  const receipt = await client.getTransactionReceipt({ hash });
  const [block] = await Promise.all([
    client.getBlock({ blockNumber: receipt.blockNumber }),
    checkLocalChain(config, receipt.blockNumber),
    checkLocalDeployment(config, receipt.blockNumber),
  ]);
  requireCheck(
    receipt.transactionHash === hash &&
      block.hash === receipt.blockHash &&
      block.transactions.includes(hash),
    "Receipt does not match this fork.",
  );
  return receipt;
}

function TokenEvents({ receipt }: { receipt: TransactionReceipt }) {
  const events = parseEventLogs({ abi: erc20Abi, logs: receipt.logs });
  return (
    <>
      {events.map((event) => {
        const shares = isAddressEqual(event.address, compute);
        if (!shares && !isAddressEqual(event.address, usdc)) return null;
        const amount =
          display(event.args.value, shares ? 18 : 6) +
          (shares ? " Compute" : " USDC");
        return (
          <section key={event.logIndex}>
            <h2>
              {event.eventName} · {amount}
            </h2>
            {event.eventName === "Transfer" ? (
              <>
                <p>From {event.args.from}</p>
                <p>To {event.args.to}</p>
              </>
            ) : (
              <p>Spender {event.args.spender}</p>
            )}
          </section>
        );
      })}
    </>
  );
}
export default function ReceiptPage({ hash }: { hash: string }) {
  const [receipt, setReceipt] = useState<TransactionReceipt>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    void readReceipt(hash).then(
      (value) => {
        if (active) setReceipt(value);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [hash]);
  return (
    <main className="txDetails sheet body stack">
      <p>{NETWORK_NAME} · Test funds only</p>
      <h1>Transaction details</h1>
      {failed ? (
        <p role="alert">
          We couldn’t verify this transaction. Check that the original local
          session is still running.
        </p>
      ) : receipt ? (
        <>
          <strong>
            {receipt.status === "success" ? "Confirmed" : "Reverted"} · Block{" "}
            {receipt.blockNumber.toLocaleString("en-US")}
          </strong>
          <CopyValue
            full
            value={receipt.transactionHash}
            label="transaction hash"
          />
          <p>Sender · {receipt.from}</p>
          <p>Contract · {receipt.to}</p>
          <TokenEvents receipt={receipt} />
        </>
      ) : (
        <p role="status">Checking the receipt…</p>
      )}
      <a href="#/dashboard">Back to Payfold</a>
    </main>
  );
}
