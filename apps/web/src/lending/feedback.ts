import type { Hex } from "viem";
import { explain } from "../network/errors";

export class RevertedTransaction extends Error {
  readonly hash: Hex;
  constructor(hash: Hex) {
    super(
      "This transaction didn’t go through. Check your approval before trying again.",
    );
    this.hash = hash;
  }
}
export function lendingError(error: unknown) {
  const reason = explain(error);
  if (error instanceof RevertedTransaction) return error.message;
  if (reason === "Request declined.")
    return "You cancelled the request. Nothing was sent.";
  if (
    /wrong network|wallet or fork|deployment|reconnect|unexpected lending fork/i.test(
      reason,
    )
  )
    return "Your wallet or network changed. Reconnect to the current local fork.";
  if (
    /allowance|approval changed|position changed|available limit/i.test(reason)
  )
    return "Your balance or approval changed. Refresh and review the amount.";
  if (/insufficient funds/i.test(reason))
    return "You need more test HYPE to cover the network fee.";
  if (/uncertain|pending|mismatch|timeout|timed out|retri/i.test(reason))
    return "We couldn’t confirm this request yet. Check your wallet activity before sending again.";
  return "We couldn’t check this transaction. Refresh your position and check your wallet before trying again.";
}
