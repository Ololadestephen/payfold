// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { zeroAddress } from "viem";
import { checkFunding, fundingScope } from "../../src/team/funding";
import { TreasuryFunding } from "../../src/team/TreasuryFunding";
import { compute } from "../../src/network/montra";
import type { ReviewSnapshot } from "../../src/team/review";
import { config, openInvoice } from "../localFixture";

const rpc = vi.hoisted(() => ({
  checkChain: vi.fn(),
  readContract: vi.fn(),
  getBalance: vi.fn(),
  getBlock: vi.fn(),
}));
vi.mock("../../src/network/protocol", () => ({
  checkChain: rpc.checkChain,
  client: rpc,
  compute: "0x78dcC3CD151357FAf207bdc126BeF46ef5D01df1",
}));

const invoice = openInvoice(compute);
const snapshot: ReviewSnapshot = {
  block: 30n,
  blockHash: config.deploymentBlockHash,
  rows: [
    { id: 1n, status: "Below minimum", invoice },
    {
      id: 2n,
      status: "Open",
      invoice: {
        ...invoice,
        terms: { ...invoice.terms, expectedPayer: zeroAddress, shares: 400n },
      },
    },
    {
      id: 3n,
      status: "Open",
      invoice: {
        ...invoice,
        recipient: config.payer,
        terms: { ...invoice.terms, expectedPayer: zeroAddress },
      },
    },
    {
      id: 4n,
      status: "Open",
      invoice: {
        ...invoice,
        terms: { ...invoice.terms, expectedPayer: config.address },
      },
    },
    { id: 5n, status: "Canceled", invoice: { ...invoice, status: 2 } },
  ],
};

beforeEach(() => {
  vi.resetAllMocks();
  rpc.readContract.mockResolvedValue(30n);
  rpc.getBalance.mockResolvedValue(10n);
  rpc.getBlock.mockResolvedValue({ hash: snapshot.blockHash });
});
afterEach(cleanup);

it("separates assigned and unrestricted demand, excluding self-payment and other payers", async () => {
  expect(await checkFunding(config, snapshot, config.payer)).toEqual({
    assigned: 100n,
    unrestricted: 400n,
    incomplete: false,
    shares: 30n,
    gas: 10n,
    shortfall: 70n,
  });
  expect(rpc.checkChain).toHaveBeenCalledWith(config, 30n);
  expect(rpc.readContract).toHaveBeenCalledWith(
    expect.objectContaining({
      address: compute,
      blockNumber: 30n,
      args: [config.payer],
    }),
  );
  expect(rpc.getBalance).toHaveBeenCalledWith({
    address: config.payer,
    blockNumber: 30n,
  });
  expect(rpc.getBlock).toHaveBeenCalledWith({ blockNumber: 30n });
});

it("rejects balances from a replaced block", async () => {
  rpc.getBlock.mockResolvedValue({ hash: config.codeHash });
  await expect(checkFunding(config, snapshot, config.payer)).rejects.toThrow(
    "block changed",
  );
});

it("withholds an exact shortfall for an incomplete invoice list and clears results on refresh", async () => {
  const partial: ReviewSnapshot = {
    ...snapshot,
    rows: [...snapshot.rows, { id: 6n, status: "Unavailable" }],
  };
  expect(fundingScope(partial, config.payer).incomplete).toBe(true);
  const { rerender } = render(
    <TreasuryFunding config={config} snapshot={partial} />,
  );
  fireEvent.click(screen.getByText("Treasury funding"));
  fireEvent.click(screen.getByRole("button", { name: "Check funding" }));
  await screen.findByText(
    "Some invoices are unavailable. The assigned total is partial.",
  );
  expect(screen.getByText("Unavailable")).toBeTruthy();
  rerender(<TreasuryFunding config={config} />);
  expect(screen.queryByText("Unavailable")).toBeNull();
});
