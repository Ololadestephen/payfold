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
export async function fixedEntry(
  receipt: TransactionReceipt,
  app: Address,
  wallet?: Address,
) {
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
