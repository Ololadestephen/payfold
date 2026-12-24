import { MAINNET, confirmPublicInclusion } from "./network/release";
import {
  directPaymentEvent,
  fixedEvent,
  gasGiftEvents,
} from "./lending/fixedHistory";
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
import { lendingCall } from "./lending/history";
import { CopyValue, TxHash, date, explorerTxUrl } from "./ui";
import { display } from "./amounts";

async function readReceipt(hash: string) {
  requireCheck(isHash(hash), "Invalid transaction hash.");
  const config = await loadConfig();
  const receipt = await client.getTransactionReceipt({ hash });
  const [block, inclusion] = await Promise.all([
    client.getBlock({
      blockNumber: receipt.blockNumber,
      includeTransactions: true,
    }),
    MAINNET
      ? confirmPublicInclusion(receipt.blockNumber, receipt.blockHash)
      : Promise.resolve({ finalized: true }),
    checkLocalChain(config, receipt.blockNumber),
    checkLocalDeployment(config, receipt.blockNumber),
  ]);
  const tx = block.transactions[receipt.transactionIndex];
  requireCheck(
    receipt.transactionHash === hash &&
      block.hash === receipt.blockHash &&
      tx?.hash === hash &&
      isAddressEqual(tx.from, receipt.from),
    "Receipt does not match this network.",
  );
  const direct = directPaymentEvent(receipt, config.address);
  const gifts = gasGiftEvents(receipt, config.address);
  const fixed = fixedEvent(receipt, config.address);
  const operation =
    fixed ?? direct ?? lendingCall(tx, config.lendingOracle, config.address);
  return {
    receipt,
    finalized: inclusion.finalized,
    fixed,
    operation,
    direct,
    gifts,
    timestamp: block.timestamp,
  };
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
  const [details, setReceipt] =
    useState<Awaited<ReturnType<typeof readReceipt>>>();
  const receipt = details?.receipt;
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
      <title>Transaction details | Payfold</title>
      <p>
        {NETWORK_NAME}
        {!MAINNET && " · Test funds only"}
      </p>
      <h1>Transaction details</h1>
      {MAINNET && isHash(hash) && (
        <a
          className="textLink"
          href={explorerTxUrl(hash)}
          target="_blank"
          rel="noopener noreferrer"
        >
          View on Elysium explorer
        </a>
      )}
      {failed ? (
        <p role="alert">
          We couldn’t verify this transaction. Wait for confirmation and check
          again.
        </p>
      ) : receipt ? (
        <>
          <strong>
            {receipt.status === "reverted"
              ? "Reverted"
              : details.finalized
                ? "Confirmed"
                : "Included on Elysium (awaiting finality)"}{" "}
            · Block {receipt.blockNumber.toLocaleString("en-US")}
          </strong>
          <p>
            {details.operation && details.operation.action + " · "}
            {date(details.timestamp)}
          </p>
          <TokenEvents receipt={receipt} />
          {details.fixed &&
            "heldAmount" in details.fixed &&
            details.fixed.heldAmount !== undefined && (
              <section>
                <h2>
                  Held USDC repayment · {display(details.fixed.heldAmount, 6)}{" "}
                  USDC
                </h2>
                <p>
                  The borrower repaid loan #{String(details.fixed.id)}. The
                  direct transfer failed, so USDC is held in Payfold for lender{" "}
                  {details.fixed.lender} to withdraw.
                </p>
              </section>
            )}
          {details.fixed?.name === "RepaymentWithdrawn" && (
            <section>
              <h2>
                Held USDC withdrawn · {display(details.fixed.amount, 6)} USDC
              </h2>
              <p>Lender {details.fixed.lender}</p>
              <p>Destination {details.fixed.to}</p>
            </section>
          )}
          {details.fixed?.name === "LoanGraceExtended" && (
            <section>
              <h2>
                Grace deadline extended · Loan #{String(details.fixed.id)}
              </h2>
              <p>Borrower {details.fixed.borrower}</p>
              <p>New deadline {date(details.fixed.claimAt)}</p>
              <p>No funds transferred.</p>
            </section>
          )}
          {details.direct && details.direct.nativeGift > 0n && (
            <section>
              <h2>HYPE gas gift · {display(details.direct.nativeGift)} HYPE</h2>
              <p>From {details.direct.sender}</p>
              <p>To {details.direct.recipient}</p>
            </section>
          )}
          {details.gifts.map((gift) => (
            <section key={"gift-" + gift.logIndex}>
              <h2>
                Invoice #{String(gift.id)} HYPE gas gift ·{" "}
                {display(gift.amount)} HYPE
              </h2>
              <p>From {gift.payer}</p>
              <p>To {gift.recipient}</p>
            </section>
          ))}
          <div className="receiptHash">
            <p>Transaction hash</p>
            <TxHash
              full
              hash={receipt.transactionHash}
              label="transaction hash"
            />
            <p>Sender</p>
            <CopyValue full value={receipt.from} label="sender address" />
            {receipt.to && (
              <>
                <p>Transaction destination</p>
                <CopyValue
                  full
                  value={receipt.to}
                  label="transaction destination"
                />
              </>
            )}
          </div>
        </>
      ) : (
        <p role="status">Checking the receipt…</p>
      )}
      <div className="receiptActions">
        <a className="outline" href="#/activity">
          View activity
        </a>
        <a className="textLink" href="#/dashboard">
          Back to Payfold
        </a>
      </div>
    </main>
  );
}
