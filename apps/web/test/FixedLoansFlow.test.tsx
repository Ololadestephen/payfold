// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { zeroAddress } from "viem";
import { localAccount } from "../src/account";
import { FixedLoans } from "../src/lending/FixedLoans";
import * as fixed from "../src/lending/fixed";
import { config } from "./localFixture";

const borrower = localAccount(config, "recipient");
const lender = localAccount(config, "payer");
const loan: fixed.Listing = {
  id: 1n,
  lender: lender.address,
  borrower: zeroAddress,
  principal: 1000000n,
  repayment: 1010000n,
  collateral: 50000000000000000n,
  duration: fixed.day,
  offerExpiry: 5000n,
  claimAt: 0n,
  dueAt: 0n,
  status: 0,
  funded: true,
};
const base: fixed.Book = {
  owner: borrower.address,
  timestamp: 100n,
  open: 0n,
  debts: 0n,
  count: 1n,
  rows: [loan],
  USDC: { balance: 2000000n, allowance: 0n },
  Compute: { balance: loan.collateral, allowance: 0n },
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

it("retrieves older offers and limits navigation at both ends", async () => {
  const load = vi
    .spyOn(fixed, "book")
    .mockImplementation(async (_config, _owner, page) => ({
      ...base,
      count: 13n,
      rows: [{ ...loan, id: page === 0n ? 13n : 1n }],
    }));
  render(<FixedLoans config={config} account={borrower} view="Borrow" />);
  await screen.findByText(/#13 ·/);
  const newer = screen.getByRole<HTMLButtonElement>("button", {
    name: "Newer",
  });
  const older = screen.getByRole<HTMLButtonElement>("button", {
    name: "Older",
  });
  expect(newer.disabled).toBe(true);
  fireEvent.click(older);
  await screen.findByText(/#1 ·/);
  expect(screen.queryByText(/#13 ·/)).toBeNull();
  expect(load).toHaveBeenLastCalledWith(config, borrower.address, 1n);
  expect(older.disabled).toBe(true);
  fireEvent.click(newer);
  await screen.findByText(/#13 ·/);
  expect(load).toHaveBeenLastCalledWith(config, borrower.address, 0n);
});

it("drops an expired offer and lets the borrower revoke the unused approval without accepting", async () => {
  const approved = {
    ...base,
    Compute: { ...base.Compute, allowance: loan.collateral },
  };
  const expired = {
    ...approved,
    timestamp: loan.offerExpiry,
    rows: [{ ...loan, status: 5, funded: false }],
  };
  vi.spyOn(fixed, "book")
    .mockResolvedValueOnce(approved)
    .mockResolvedValueOnce(expired)
    .mockResolvedValue({ ...expired, Compute: base.Compute });
  const send = vi
    .spyOn(fixed, "submitFixed")
    .mockResolvedValue(config.codeHash);
  render(<FixedLoans config={config} account={borrower} view="Borrow" />);
  await screen.findByRole("button", { name: "Accept loan" });
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await screen.findByText(/No offers available right now/);
  expect(screen.queryByRole("button", { name: "Accept loan" })).toBeNull();
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Revoke Compute" }));
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: "Revoke Compute" })).toBeNull(),
  );
  expect(send).toHaveBeenCalledExactlyOnceWith(config, borrower, expired, 0n, {
    kind: "revoke",
    asset: "Compute",
  });
});

it("ignores a late account response after switching to a different wallet", async () => {
  let release!: (value: fixed.Book) => void;
  const stale = new Promise<fixed.Book>((resolve) => {
    release = resolve;
  });
  const load = vi
    .spyOn(fixed, "book")
    .mockReturnValueOnce(stale)
    .mockResolvedValue({ ...base, owner: lender.address, open: loan.id });
  const view = render(
    <FixedLoans config={config} account={borrower} view="Earn" />,
  );
  await waitFor(() => expect(load).toHaveBeenCalledOnce());
  view.rerender(<FixedLoans config={config} account={lender} view="Earn" />);
  await screen.findByRole("button", { name: "Cancel offer" });
  await act(async () => {
    release(base);
    await stale;
  });
  expect(screen.getByRole("button", { name: "Cancel offer" })).toBeTruthy();
  expect(screen.queryByText("Offer a loan")).toBeNull();
});

it("removes actionable terms when a refresh cannot verify the fork", async () => {
  vi.spyOn(fixed, "book")
    .mockResolvedValueOnce(base)
    .mockRejectedValue(new Error("Unexpected lending fork."));
  render(<FixedLoans config={config} account={borrower} view="Borrow" />);
  await screen.findByRole("button", { name: "Approve Compute" });
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await screen.findByRole("alert");
  expect(screen.queryByRole("button", { name: "Approve Compute" })).toBeNull();
  expect(screen.queryByText(/#1 ·/)).toBeNull();
});
