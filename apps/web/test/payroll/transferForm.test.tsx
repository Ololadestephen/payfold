// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { config } from "../localFixture";
import { installDialogShim } from "../dom";
import { WalletContext } from "../../src/contributor/portfolio/WalletContext";
import { TransactionNotices } from "../../src/TransactionNotice";
import { TransferForm } from "../../src/payroll/TransferForm";
import {
  reviewTransfer,
  submitTransfer,
  verifyTransfer,
} from "../../src/payroll/transfer";

const txHash = ("0x" + "ef".repeat(32)) as `0x${string}`;
const approveHash = ("0x" + "11".repeat(32)) as `0x${string}`;

vi.mock("../../src/payroll/transfer", () => ({
  decimals: { Compute: 18, USDC: 6 },
  walletFunds: async () => ({ balance: 1234567n }),
  pendingTransfer: vi.fn(),
  reviewTransfer: vi.fn(async () => ({
    order: {
      currency: "USDC" as const,
      from: config.payer,
      value: 1234567n,
      to: config.recipient,
    },
    step: "send" as const,
  })),
  submitTransfer: vi.fn(async () => txHash),
  verifyTransfer: vi.fn(async () => ({
    order: {
      currency: "USDC" as const,
      from: config.payer,
      value: 1234567n,
      to: config.recipient,
    },
    step: "send" as const,
    hash: txHash,
    status: "success" as const,
    finalized: true,
  })),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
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

it("shows Transfer successful and Send again after a standalone USDC transfer", async () => {
  installDialogShim();
  const account = {
    address: config.payer,
    provider: { request: vi.fn() },
    local: true as const,
    name: "Test",
  };
  render(
    <TransactionNotices>
      <WalletContext.Provider value={{ account, setAccount: vi.fn() }}>
        <TransferForm config={config} currency="USDC" />
      </WalletContext.Provider>
    </TransactionNotices>,
  );
  fireEvent.click(await screen.findByText("Use all USDC"));
  fireEvent.change(screen.getByLabelText("Receiving wallet"), {
    target: { value: config.recipient },
  });
  fireEvent.click(screen.getByText("Review USDC transfer"));
  fireEvent.click(
    await screen.findByRole("button", { name: "Confirm transfer" }),
  );
  await waitFor(() => expect(verifyTransfer).toHaveBeenCalledWith(config, config.payer, txHash));
  expect(
    await screen.findByRole("heading", { name: "Transfer successful" }),
  ).toBeTruthy();
  expect(screen.getByText("1.234567 USDC")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Send again" }));
  expect(await screen.findByLabelText("Receiving wallet")).toBeTruthy();
});

it("announces Step 1 approval in the top-right notice without duplicating it inside the form", async () => {
  installDialogShim();
  const account = {
    address: config.payer,
    provider: { request: vi.fn() },
    local: true as const,
    name: "Test",
  };
  const order = {
    currency: "Compute" as const,
    from: config.payer,
    to: config.recipient,
    value: 50_000_000_000_000_000n,
    nativeGift: 100_000_000_000_000n,
  };
  vi.mocked(reviewTransfer)
    .mockResolvedValueOnce({ order, step: "approve" } as Awaited<
      ReturnType<typeof reviewTransfer>
    >)
    .mockResolvedValueOnce({ order, step: "send" } as Awaited<
      ReturnType<typeof reviewTransfer>
    >);
  vi.mocked(submitTransfer)
    .mockResolvedValueOnce(approveHash)
    .mockResolvedValueOnce(txHash);
  vi.mocked(verifyTransfer)
    .mockResolvedValueOnce({
      order,
      step: "approve",
      hash: approveHash,
      status: "success",
      finalized: false,
    })
    .mockResolvedValueOnce({
      order,
      step: "send",
      hash: txHash,
      status: "success",
      finalized: true,
    });

  render(
    <TransactionNotices>
      <WalletContext.Provider value={{ account, setAccount: vi.fn() }}>
        <TransferForm
          config={config}
          currency="Compute"
          destination={config.recipient}
          initial="0.05"
          initialGift="0.0001"
        />
      </WalletContext.Provider>
    </TransactionNotices>,
  );

  fireEvent.click(await screen.findByText("Review Compute transfer"));
  fireEvent.click(
    await screen.findByRole("button", { name: "Approve 0.05 Compute" }),
  );
  const toast = await screen.findByText(/Compute approval included on Elysium/);
  expect(toast.closest(".txNotice")).toBeTruthy();
  expect(document.querySelector(".transferStepDone")).toBeNull();

  fireEvent.click(screen.getByText("Review Compute transfer"));
  fireEvent.click(
    await screen.findByRole("button", {
      name: "Confirm transfer & HYPE gift",
    }),
  );
  expect(
    await screen.findByRole("heading", { name: "Transfer successful" }),
  ).toBeTruthy();
  expect(screen.getByText("0.05 Compute + 0.0001 HYPE")).toBeTruthy();
});
