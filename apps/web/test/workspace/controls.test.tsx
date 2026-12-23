// @vitest-environment jsdom
import { afterEach, it, expect, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Receive } from "../../src/contributor/portfolio/Receive";
import { RepaymentCalculator } from "../../src/lending/RepaymentCalculator";
import { EmailListDraft } from "../../src/team/directory/EmailListDraft";
import { compute, usdc } from "../../src/lending/market";
afterEach(cleanup);
it("updates the receiving code when the active address changes", () => {
  HTMLDialogElement.prototype.showModal = vi.fn();
  HTMLDialogElement.prototype.close = vi.fn();
  const { rerender } = render(<Receive address={compute} />);
  fireEvent.click(screen.getByText("Receive"));
  const code = () => screen.getByLabelText("Wallet address QR code").innerHTML;
  const first = code();
  rerender(<Receive address={usdc} />);
  expect(code()).not.toEqual(first);
  expect(screen.getByText(usdc)).toBeTruthy();
});
it("drops the previous repayment estimate for excessive interest", () => {
  render(<RepaymentCalculator />);
  fireEvent.change(screen.getByLabelText(/Flat interest/), {
    target: { value: "10.01" },
  });
  expect(screen.getByText(/0 to 10%/)).toBeTruthy();
  expect(screen.queryByText(/Repay 10/)).toBeNull();
});
it("rejects oversized lists before selecting anyone", () => {
  const select = vi.fn();
  render(<EmailListDraft hidden={false} payments={[]} select={select} />);
  fireEvent.change(screen.getByLabelText("Recipient list"), {
    target: {
      value: Array.from({ length: 13 }, (_, i) => i + "@example.org").join(";"),
    },
  });
  expect(screen.getByText("Enter up to 12 addresses.")).toBeTruthy();
  expect(select).not.toHaveBeenCalled();
});
