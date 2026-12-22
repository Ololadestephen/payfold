import { isAddress, isHash, zeroAddress, type Address, type Hex } from "viem";
import { amount } from "../amounts";

type InvoiceDefaults = {
  shares: string;
  reference?: Hex;
  recipient?: Address;
  payer: Address;
  deploymentBlockHash: Hex;
};

export type Proposal = InvoiceDefaults & { email: string };

function validDefaults(value: unknown): value is InvoiceDefaults {
  if (!value || typeof value !== "object") return false;
  const input = value as Partial<InvoiceDefaults>;
  if (
    typeof input.shares !== "string" ||
    typeof input.payer !== "string" ||
    !isAddress(input.payer) ||
    input.payer === zeroAddress ||
    typeof input.deploymentBlockHash !== "string" ||
    !isHash(input.deploymentBlockHash) ||
    (input.reference !== undefined &&
      (typeof input.reference !== "string" ||
        !isHash(input.reference) ||
        !input.recipient ||
        !isAddress(input.recipient)))
  )
    return false;
  try {
    amount(input.shares);
    return true;
  } catch {
    return false;
  }
}

export function validProposal(value: unknown): value is Proposal {
  return (
    validDefaults(value) && "email" in value && typeof value.email === "string"
  );
}

export function invoiceDefaults(deploymentBlockHash: Hex) {
  const value: unknown = history.state?.invoiceProposal;
  if (
    location.hash === "#/create" &&
    validDefaults(value) &&
    value.deploymentBlockHash === deploymentBlockHash
  )
    return {
      shares: value.shares,
      payer: value.payer,
      reference: value.reference,
      recipient: value.recipient,
    };
}
