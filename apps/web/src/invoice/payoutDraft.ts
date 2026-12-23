import { amount, display } from "../amounts";

export const payoutChoices = [
  "Keep portfolio",
  "Receive assets",
  "Convert to USDC",
] as const;
export type Choice = (typeof payoutChoices)[number];

export function openPayout(shares: bigint, choice: Choice) {
  history.pushState(
    { payout: { shares: display(shares), choice } },
    "",
    "/#/invoices",
  );
  window.dispatchEvent(new Event("hashchange"));
}

export function continuePayout() {
  if (location.hash !== "#/invoices" || !history.state?.payout) return;
  history.pushState({ payout: history.state.payout }, "", "/#/create");
  window.dispatchEvent(new Event("hashchange"));
}

export function payoutDraft() {
  const input = history.state?.payout;
  if (
    location.hash !== "#/create" ||
    typeof input?.shares !== "string" ||
    !payoutChoices.includes(input.choice)
  )
    return;
  try {
    return {
      shares: display(amount(input.shares)),
      mode: input.choice === "Receive assets" ? (1 as const) : (0 as const),
      convert: input.choice === "Convert to USDC",
    };
  } catch {
    return;
  }
}
