// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { zeroAddress } from "viem";
import { compute } from "../../src/network/montra";
import { PayrollPreparation } from "../../src/team/PayrollPreparation";
import type { KnownInvoice } from "../../src/team/payerInvoices";
import { preparePayroll } from "../../src/team/preparePayroll";
import { config, openInvoice } from "../localFixture";

afterEach(cleanup);

function assigned(
  id: bigint,
  shares: bigint,
  expiresAt: bigint,
  status: "Open" | "Below minimum" | "Estimate unavailable" = "Open",
): KnownInvoice {
  const invoice = openInvoice(compute);
  return {
    id,
    status,
    invoice: { ...invoice, terms: { ...invoice.terms, shares, expiresAt } },
  };
}

it("prioritizes assignments, breaks expiry ties by invoice ID and accounts for cumulative shares", () => {
  const result = preparePayroll(
    [
      assigned(5n, 6n, 500n),
      assigned(3n, 5n, 300n),
      assigned(2n, 4n, 300n),
      assigned(6n, 2n, 200n, "Estimate unavailable"),
      assigned(7n, 3n, 100n, "Below minimum"),
    ],
    [assigned(1n, 1n, 100n)],
    10n,
    1n,
  );
  expect(result.review.map(({ row }) => row.id)).toEqual([2n, 3n, 1n]);
  expect(result.reviewShares).toBe(10n);
  expect(result.attention.map(({ reason }) => reason)).toEqual([
    "Below minimum",
    "Estimate unavailable",
    "Insufficient Compute",
  ]);
  expect(
    preparePayroll([assigned(1n, 1n, 100n)], [], 10n, 0n).attention[0].reason,
  ).toBe("No HYPE for gas");
});

it("includes known unassigned invoices only when requested", () => {
  const invoice = assigned(2n, 1n, 100n);
  const rows: KnownInvoice[] = [
    assigned(1n, 4n, 300n),
    {
      id: 2n,
      status: "Open",
      invoice: {
        ...invoice.invoice,
        terms: { ...invoice.invoice.terms, expectedPayer: zeroAddress },
      },
    },
  ];
  render(
    <PayrollPreparation
      config={config}
      snapshot={{ block: 30n, blockHash: config.deploymentBlockHash, rows }}
      payer={config.payer}
      balance={10n}
      gas={1n}
    />,
  );
  const panel = within(
    screen.getByRole("region", { name: "Payroll preparation" }),
  );
  expect(panel.getByRole("link", { name: "Review invoice #1" })).toBeTruthy();
  expect(panel.queryByRole("link", { name: "Review invoice #2" })).toBeNull();
  fireEvent.click(
    panel.getByRole("checkbox", {
      name: "Include eligible unassigned invoices",
    }),
  );
  expect(panel.getByRole("link", { name: "Review invoice #2" })).toBeTruthy();
});
