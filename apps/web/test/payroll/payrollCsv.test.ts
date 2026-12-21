// @vitest-environment jsdom
import { expect, it } from "vitest";
import { payrollCsv } from "../../src/team/payrollCsv";
import { assets, compute } from "../../src/network/montra";
import { config, openInvoice } from "../localFixture";

it("exports verified share and in-kind payments with exact delivery and canonical evidence", () => {
  const invoice = {
    ...openInvoice(compute),
    paidBy: config.payer,
    status: 1,
    settlementBlock: 20n,
  };
  const receipt = {
    hash: config.deploymentBlockHash,
    blockHash: config.deploymentBlockHash,
    timestamp: 1_800_000_000n,
    logIndex: 3,
    amounts: [invoice.terms.shares],
  };
  const csv = payrollCsv(
    config,
    {
      block: 21n,
      blockHash: config.deploymentBlockHash,
      rows: [
        { id: 1n, status: "Verified payment", invoice, receipt },
        { id: 2n, status: "Receipt unverified", invoice },
        { id: 3n, status: "Unavailable" },
        {
          id: 4n,
          status: "Verified payment",
          invoice: {
            ...invoice,
            terms: { ...invoice.terms, mode: 1 },
            assets: assets.map(({ address }) => address),
          },
          receipt: { ...receipt, amounts: [1n, 2n, 3n, 4n] },
        },
      ],
    },
    location.origin,
  );
  const [header, shares, inKind, end] = csv.split("\r\n");
  expect(header).toContain('"historical_usd","receipt_url"');
  expect(shares).toContain(
    '"0.0000000000000001","100","Compute shares","0.0000000000000001","","","",""',
  );
  expect(inKind).toContain(
    '"Underlying assets","","0.000000000000000001","0.00000002","0.00000003","0.00000004"',
  );
  expect(inKind).toContain('"2027-01-15T08:00:00.000Z"');
  expect(inKind).toContain('"' + receipt.hash + '","3","Unavailable",');
  expect(shares).toMatch(/\/1"$/);
  expect(inKind).toMatch(/\/4"$/);
  expect(end).toBe("");
});
