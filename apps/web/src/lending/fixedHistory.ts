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
  RepaymentWithdrawn: "Withdraw held USDC",
  LoanGraceExtended: "Extend grace",
} as const;

function validEventLog(
  event: {
    removed?: boolean;
    transactionHash?: string | null;
    blockHash?: string | null;
  },
  receipt: TransactionReceipt,
) {
  return (
    !event.removed &&
    event.transactionHash === receipt.transactionHash &&
    event.blockHash === receipt.blockHash
  );
}

export type FixedEventInfo =
  | {
      name:
        | "LoanOffered"
        | "LoanAccepted"
        | "LoanRepaid"
        | "CollateralClaimed"
        | "OfferCancelled";
      id: bigint;
      lender: Address;
      borrower?: Address;
      heldAmount?: bigint;
      action: string;
      borrowerAction: boolean;
    }
  | {
      name: "RepaymentWithdrawn";
      lender: Address;
      to: Address;
      amount: bigint;
      action: string;
      borrowerAction: false;
    }
  | {
      name: "LoanGraceExtended";
      id: bigint;
      borrower: Address;
      claimAt: bigint;
      action: string;
      borrowerAction: true;
    };

export function fixedEvent(
  receipt: TransactionReceipt,
  app: Address,
): FixedEventInfo | undefined {
  if (
    receipt.status !== "success" ||
    !receipt.to ||
    !isAddressEqual(receipt.to, app)
  )
    return;
  const appLogs = receipt.logs.filter((log) => isAddressEqual(log.address, app));
  const events = parseEventLogs({
    abi,
    logs: appLogs,
    eventName: [
      "LoanOffered",
      "LoanAccepted",
      "LoanRepaid",
      "CollateralClaimed",
      "OfferCancelled",
      "RepaymentWithdrawn",
      "LoanGraceExtended",
    ],
  });
  const heldEvents = parseEventLogs({
    abi,
    logs: appLogs,
    eventName: "RepaymentHeld",
  });
  if (!events.length) {
    requireCheck(!heldEvents.length, "Unexpected fixed-term receipt.");
    return;
  }
  const [event] = events;
  requireCheck(
    events.length === 1 &&
      validEventLog(event, receipt) &&
      heldEvents.every((held) => validEventLog(held, receipt)),
    "Unexpected fixed-term receipt.",
  );
  if (event.eventName === "RepaymentWithdrawn") {
    requireCheck(!heldEvents.length, "Unexpected fixed-term receipt.");
    const { lender, to, amount } = event.args;
    requireCheck(
      isAddressEqual(lender, receipt.from) && amount > 0n,
      "Unexpected loan signer.",
    );
    return {
      name: "RepaymentWithdrawn",
      lender,
      to,
      amount,
      action: labels.RepaymentWithdrawn,
      borrowerAction: false,
    };
  }
  if (event.eventName === "LoanGraceExtended") {
    requireCheck(!heldEvents.length, "Unexpected fixed-term receipt.");
    const { id, borrower, claimAt } = event.args;
    requireCheck(
      isAddressEqual(borrower, receipt.from) && claimAt > 0n,
      "Unexpected loan signer.",
    );
    return {
      name: "LoanGraceExtended",
      id,
      borrower,
      claimAt,
      action: labels.LoanGraceExtended + " #" + id,
      borrowerAction: true,
    };
  }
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
  let heldAmount: bigint | undefined;
  if (heldEvents.length > 0) {
    const [held] = heldEvents;
    requireCheck(
      name === "LoanRepaid" &&
        heldEvents.length === 1 &&
        held.args.id === args.id &&
        isAddressEqual(held.args.lender, args.lender) &&
        held.args.amount > 0n,
      "Unexpected fixed-term receipt.",
    );
    heldAmount = held.args.amount;
  }
  return {
    id: args.id,
    lender: args.lender,
    borrower,
    heldAmount,
    name,
    action: heldAmount
      ? labels.LoanRepaid + " #" + args.id + " (held in Payfold)"
      : labels[name] + " #" + args.id,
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
  const e = fixedEvent(receipt, app);
  if (!e) return;
  if (e.name === "RepaymentWithdrawn") {
    if (
      wallet &&
      !isAddressEqual(wallet, e.lender) &&
      !isAddressEqual(wallet, e.to)
    )
      return;
    return {
      category: "Earn" as const,
      action: e.action,
      amount: display(e.amount, 6) + " USDC",
    };
  }
  if (e.name === "LoanGraceExtended") {
    const loan = await client.readContract({
      address: app,
      abi,
      functionName: "getLoan",
      args: [e.id],
      blockNumber: receipt.blockNumber,
    });
    requireCheck(
      isAddressEqual(loan.borrower, e.borrower),
      "Loan record changed.",
    );
    const lender = wallet ? isAddressEqual(wallet, loan.lender) : false;
    if (wallet && !lender && !isAddressEqual(wallet, loan.borrower)) return;
    return {
      category: lender ? ("Earn" as const) : ("Borrow" as const),
      action: e.action,
    };
  }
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
        isAddressEqual(loan.borrower, e.borrower)) &&
      (e.heldAmount === undefined || e.heldAmount === loan.repayment),
    "Loan record changed.",
  );
  const amount =
    e.name === "CollateralClaimed"
      ? display(defaultSplit(loan.collateral)[lender ? "lender" : "borrower"]) +
        " Compute"
      : display(e.name === "LoanRepaid" ? loan.repayment : loan.principal, 6) +
        " USDC";
  const action =
    e.heldAmount !== undefined
      ? lender
        ? "Repayment held #" + e.id + " (ready to withdraw)"
        : "Repay fixed loan #" + e.id + " (held for lender)"
      : e.action;
  return {
    category: lender ? ("Earn" as const) : ("Borrow" as const),
    action,
    amount,
  };
}
