import { useState } from "react";
import { maxUint256 } from "viem";
import { amount, basisPoints, display } from "../amounts";

function estimate(principal: string, rate: string) {
  try {
    const loan = amount(principal, 6);
    const bps = basisPoints(rate);
    const interest = (loan * bps) / 10_000n;
    if (bps <= 1000n && loan + interest < maxUint256)
      return `Repay ${display(loan + interest, 6)} USDC including ${display(interest, 6)} USDC interest.`;
  } catch {
    // Incomplete decimal inputs are common while typing.
  }
  return "Use a positive USDC amount (up to 6 decimals) and 0 to 10% interest (up to 2 decimals).";
}

export function RepaymentCalculator() {
  const [principal, setPrincipal] = useState("10");
  const [rate, setRate] = useState("2");
  return (
    <details className="repaymentCalculator">
      <summary>Estimate repayment</summary>
      <div>
        <label>
          Loan amount (USDC)
          <input
            inputMode="decimal"
            value={principal}
            onChange={(event) => setPrincipal(event.target.value)}
          />
        </label>
        <label>
          Flat interest (%)
          <input
            inputMode="decimal"
            value={rate}
            onChange={(event) => setRate(event.target.value)}
          />
        </label>
      </div>
      <output>{estimate(principal, rate)}</output>
      <p>
        Interest applies once for the whole term, even if you repay early.
        Estimates round down to six decimals and exclude network fees. Check the
        exact total on each offer.
      </p>
    </details>
  );
}
