import { isAddress } from "viem";
import { amount, display } from "../amounts";
import { sharesForUsd, type Price } from "../network/valuation";

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export type Destination =
  | { kind: "empty" }
  | { kind: "wallet"; value: string }
  | { kind: "email"; email: string }
  | { kind: "invalid"; message: string };

export function classifyDestination(input: string): Destination {
  const trimmed = input.trim();
  if (!trimmed) return { kind: "empty" };
  if (isAddress(trimmed) || /^0x/i.test(trimmed)) {
    return { kind: "wallet", value: trimmed };
  }
  if (trimmed.includes("@")) {
    if (trimmed.length <= 254 && emailPattern.test(trimmed)) {
      return { kind: "email", email: trimmed.toLowerCase() };
    }
    return {
      kind: "invalid",
      message: "Enter a valid email address or Elysium wallet address.",
    };
  }
  return {
    kind: "invalid",
    message: "Enter an email address or a valid Elysium wallet address.",
  };
}

export type AmountMode = "Compute" | "USD";

export function resolveComputeAmount(
  input: string,
  mode: AmountMode,
  price: Price | null | undefined,
  now = Date.now(),
): { shares: bigint; text: string; usdTarget?: string } {
  const trimmed = input.trim();
  if (mode === "Compute") {
    const shares = amount(trimmed);
    return { shares, text: display(shares) };
  }
  if (!price || price.expires <= now) {
    throw Error(
      "USD estimate unavailable. Enter the exact Compute amount instead.",
    );
  }
  try {
    const shares = sharesForUsd(trimmed, price);
    return { shares, text: display(shares), usdTarget: trimmed };
  } catch {
    throw Error(
      "Enter a positive USD estimate with up to two decimal places, or switch to Compute.",
    );
  }
}
