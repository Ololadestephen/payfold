import { defaultSplit } from "./defaultSplit";
import {
  isAddressEqual,
  parseEventLogs,
  type Address,
  type TransactionReceipt,
} from "viem";
import { abi } from "../abi";
import { client, requireCheck } from "../network/local";
import { display } from "../amounts";

const labels = {
  LoanOffered: "Offer USDC",
  LoanAccepted: "Accept loan",
  LoanRepaid: "Repay fixed loan",
  CollateralClaimed: "Claim collateral",
  OfferCancelled: "Cancel offer",
} as const;
export function fixedEvent(receipt: TransactionReceipt, app: Address) {
  if (
    receipt.status !== "success" ||
    !receipt.to ||
    !isAddressEqual(receipt.to, app)
  )
    return;
  const events = parseEventLogs({
    abi,
    logs: receipt.logs,
    eventName: [
      "LoanOffered",
      "LoanAccepted",
      "LoanRepaid",
      "CollateralClaimed",
      "OfferCancelled",
    ],
  }).filter((e) => isAddressEqual(e.address, app));
  if (!events.length) return;
  const [event] = events;
  requireCheck(
    events.length === 1 &&
      !event.removed &&
      event.transactionHash === receipt.transactionHash &&
      event.blockHash === receipt.blockHash,
    "Unexpected fixed-term receipt.",
  );
  const { eventName: name, args } = event;
  const borrower = "borrower" in args ? args.borrower : undefined;
  const borrowerAction =
    name === "LoanAccepted" ||
    name === "LoanRepaid" ||
    (name === "CollateralClaimed" &&
      !!borrower &&
      isAddressEqual(receipt.from, borrower));
  const sender = borrowerAction ? borrower : args.lender;
  requireCheck(
    sender && isAddressEqual(sender, receipt.from),
    "Unexpected loan signer.",
  );
  return {
    id: args.id,
    lender: args.lender,
    borrower,
    name,
    action: labels[name] + " #" + args.id,
    borrowerAction,
  };
}
export function directPaymentEvent(receipt: TransactionReceipt, app: Address) {
  if (
    receipt.status !== "success" ||
    !receipt.to ||
    !isAddressEqual(receipt.to, app)
  )
    return;
  const events = parseEventLogs({
    abi,
    logs: receipt.logs,
    eventName: "DirectPayment",
  }).filter((e) => isAddressEqual(e.address, app));
  if (!events.length) return;
  const [event] = events;
  requireCheck(
    events.length === 1 &&
      !event.removed &&
      event.transactionHash === receipt.transactionHash &&
      event.blockHash === receipt.blockHash &&
      isAddressEqual(event.args.sender, receipt.from),
    "Unexpected direct payment receipt.",
  );
  return {
    sender: event.args.sender,
    recipient: event.args.recipient,
    shares: event.args.shares,
    nativeGift: event.args.nativeGift,
    action: "Send Compute",
  };
}

export function gasGiftEvents(receipt: TransactionReceipt, app: Address) {
  if (
    receipt.status !== "success" ||
    !receipt.to ||
    !isAddressEqual(receipt.to, app)
  )
    return [];
  return parseEventLogs({
    abi,
    logs: receipt.logs,
    eventName: "GasGiftPaid",
  })
    .filter((e) => isAddressEqual(e.address, app) && !e.removed)
    .map((e) => ({
      logIndex: e.logIndex,
      id: e.args.id,
      payer: e.args.payer,
      recipient: e.args.recipient,
      amount: e.args.amount,
    }));
}

export async function fixedEntry(
  receipt: TransactionReceipt,
  app: Address,
  wallet?: Address,
) {
  const direct = directPaymentEvent(receipt, app);
  if (direct) {
    const incoming = wallet && isAddressEqual(wallet, direct.recipient);
    if (
      wallet &&
      !incoming &&
      !isAddressEqual(wallet, direct.sender)
    )
      return;
    const giftNote =
      direct.nativeGift > 0n
        ? " + " + display(direct.nativeGift) + " HYPE"
        : "";
    return {
      category: "Transfers" as const,
      action: incoming ? "Receive Compute" : "Send Compute",
      amount: display(direct.shares) + " Compute" + giftNote,
    };
  }
  if (
    receipt.status === "success" &&
    receipt.to &&
    isAddressEqual(receipt.to, app)
  ) {
    const withdrawn = parseEventLogs({
      abi,
      logs: receipt.logs,
      eventName: "RepaymentWithdrawn",
    }).filter((ev) => isAddressEqual(ev.address, app));
    if (withdrawn.length === 1 && !withdrawn[0].removed) {
      const ev = withdrawn[0].args;
      if (
        !wallet ||
        isAddressEqual(wallet, ev.lender) ||
        isAddressEqual(wallet, ev.to)
      ) {
        return {
          category: "Earn" as const,
          action: "Withdraw held USDC",
          amount: display(ev.amount, 6) + " USDC",
        };
      }
    }
    const extended = parseEventLogs({
      abi,
      logs: receipt.logs,
      eventName: "LoanGraceExtended",
    }).filter((ev) => isAddressEqual(ev.address, app));
    if (extended.length === 1 && !extended[0].removed) {
      const id = extended[0].args.id;
      const loan = await client.readContract({
        address: app,
        abi,
        functionName: "getLoan",
        args: [id],
        blockNumber: receipt.blockNumber,
      });
      if (
        !wallet ||
        isAddressEqual(wallet, loan.borrower) ||
        isAddressEqual(wallet, loan.lender)
      ) {
        return {
          category: "Borrow" as const,
          action: "Extend grace #" + id,
          amount: display(loan.repayment, 6) + " USDC",
        };
      }
    }
  }
  const e = fixedEvent(receipt, app);
  if (!e) return;
  const lender = wallet ? isAddressEqual(wallet, e.lender) : !e.borrowerAction;
  if (wallet && !lender && (!e.borrower || !isAddressEqual(wallet, e.borrower)))
    return;
  const loan = await client.readContract({
    address: app,
    abi,
    functionName: "getLoan",
    args: [e.id],
    blockNumber: receipt.blockNumber,
  });
  requireCheck(
    isAddressEqual(loan.lender, e.lender) &&
      (e.name === "LoanOffered" ||
        !e.borrower ||
        isAddressEqual(loan.borrower, e.borrower)),
    "Loan record changed.",
  );
  const amount =
    e.name === "CollateralClaimed"
      ? display(defaultSplit(loan.collateral)[lender ? "lender" : "borrower"]) +
        " Compute"
      : display(e.name === "LoanRepaid" ? loan.repayment : loan.principal, 6) +
        " USDC";
  return {
    category: lender ? ("Earn" as const) : ("Borrow" as const),
    action: e.action,
    amount,
  };
}
