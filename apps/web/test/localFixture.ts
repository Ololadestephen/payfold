import type { Config, Invoice } from "../src/network/protocol";

export const config: Required<Omit<Config, "lendingOracle" | "fixedTerm">> = {
  computePurchases: true,
  address: "0x0000000000000000000000000000000000000001",
  recipient: "0x0000000000000000000000000000000000000002",
  payer: "0x0000000000000000000000000000000000000003",
  deploymentBlockHash:
    "0x1111111111111111111111111111111111111111111111111111111111111111",
  codeHash:
    "0x47ff8d656ce3edca51152d2db6fe667e33243e810540b49376a5ab5aebd6becf",
  invoiceId: "1",
  deploymentBlock: "10",
};

export function openInvoice(composite: Invoice["terms"]["composite"]): Invoice {
  return {
    recipient: config.recipient,
    terms: {
      composite,
      shares: 100n,
      expectedPayer: config.payer,
      expiresAt: 1000n,
      clientRef: config.deploymentBlockHash,
      mode: 0,
      minimumOut: [],
    },
    status: 0,
    predecessor: 0n,
    successor: 0n,
    paidBy: "0x0000000000000000000000000000000000000000",
    settlementBlock: 0n,
    assets: [],
  };
}
