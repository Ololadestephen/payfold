// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { config } from "../localFixture";
import { installDialogShim } from "../dom";
import { WalletContext } from "../../src/contributor/portfolio/WalletContext";
import { TransferForm } from "../../src/payroll/TransferForm";
import { reviewTransfer, submitTransfer } from "../../src/payroll/transfer";
vi.mock("../../src/payroll/transfer", () => ({
  decimals: { Compute: 18, USDC: 6 },
  walletFunds: async () => ({ balance: 1234567n }),
  pendingTransfer: vi.fn(),
  reviewTransfer: vi.fn(async () => ({
    order: { value: 1234567n, to: config.recipient },
  })),
  submitTransfer: vi.fn(),
}));
afterEach(cleanup);
it("reviews the entire USDC balance without submitting on review or cancel", async () => {
  installDialogShim();
  const account = {
    address: config.payer,
    provider: { request: vi.fn() },
    local: true as const,
    name: "Test",
  };
  render(
    <WalletContext.Provider value={{ account, setAccount: vi.fn() }}>
      <TransferForm config={config} currency="USDC" />
    </WalletContext.Provider>,
  );
  fireEvent.click(await screen.findByText("Use all USDC"));
  fireEvent.change(screen.getByLabelText("Receiving wallet"), {
    target: { value: config.recipient },
  });
  fireEvent.click(screen.getByText("Review USDC transfer"));
  expect(await screen.findByText("To " + config.recipient)).toBeTruthy();
  expect(reviewTransfer).toHaveBeenCalledWith(
    config,
    config.payer,
    "USDC",
    config.recipient,
    "1.234567",
  );
  fireEvent.click(screen.getByRole("button", { name: /close/i }));
  expect(submitTransfer).not.toHaveBeenCalled();
});
