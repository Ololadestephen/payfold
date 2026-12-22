import type { Config, Invoice } from "../src/network/protocol";

export const config: Required<Omit<Config, "lendingOracle">> = {
  computePurchases: true,
  address: "0x0000000000000000000000000000000000000001",
  recipient: "0x0000000000000000000000000000000000000002",
  payer: "0x0000000000000000000000000000000000000003",
  deploymentBlockHash:
    "0x1111111111111111111111111111111111111111111111111111111111111111",
  codeHash:
    "0xa12d25add37566a9ca568fb90ef8c26d42d06ddff8e1a176537873efe694dee8",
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
