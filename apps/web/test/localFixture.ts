import type { Config, Invoice } from "../src/network/protocol";

export const config: Required<Omit<Config, "lendingOracle" | "fixedTerm">> = {
  computePurchases: true,
  address: "0x0000000000000000000000000000000000000001",
  recipient: "0x0000000000000000000000000000000000000002",
  payer: "0x0000000000000000000000000000000000000003",
  deploymentBlockHash:
    "0x1111111111111111111111111111111111111111111111111111111111111111",
  codeHash:
    "0x5f74c5de89ffb3019c0a25f487872393164de9d68d6f4753f9b63b6b5e80b638",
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
