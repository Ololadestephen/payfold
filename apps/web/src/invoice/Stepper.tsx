import { isAddressEqual, type Address } from "viem";
import type { Snapshot } from "./read";
import "./stepper.css";

// Adapted from React Bits Stepper. See /react-bits-license.txt.
// This indicator follows the editor and verified chain state. It has no
// independent navigation that could bypass a review or simulation.
const drafting = ["Terms", "Review & sign", "Share link"] as const;
const payment = ["Review", "Allowance", "Payment", "Receipt"] as const;

function Stepper<Steps extends typeof drafting | typeof payment>({
  steps,
  current,
}: {
  steps: Steps;
  current: Steps[number];
}) {
  return (
    <ol
      role="list"
      aria-label={steps === drafting ? "Invoice creation" : "Invoice payment"}
      className="invoiceSteps"
    >
      {steps.map((label) => (
        <li key={label} aria-current={label === current ? "step" : undefined}>
          {label}
        </li>
      ))}
    </ol>
  );
}

export function DraftSteps({ reviewing }: { reviewing: boolean }) {
  return (
    <Stepper steps={drafting} current={reviewing ? "Review & sign" : "Terms"} />
  );
}

export function PaymentSteps({
  data,
  address,
}: {
  data: Snapshot;
  address?: Address;
}) {
  const { invoice, receipt, action, failure } = data;
  if (invoice.status === 1)
    return receipt ? <Stepper steps={payment} current="Receipt" /> : null;
  if (invoice.status !== 0) return null;
  if (address && isAddressEqual(address, invoice.recipient))
    return <Stepper steps={drafting} current="Share link" />;
  const next = address && !failure ? action : undefined;
  return (
    <Stepper
      steps={payment}
      current={
        next === "pay" ? "Payment" : next === "approve" ? "Allowance" : "Review"
      }
    />
  );
}
