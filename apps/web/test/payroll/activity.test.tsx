// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { toHex } from "viem";
import { config } from "../localFixture";
import { Activity } from "../../src/dashboard/Activity";
import { lendingHistory } from "../../src/lending/history";
import { invoiceHistory } from "../../src/dashboard/loadLedger";
vi.mock("../../src/network/local", () => ({
  LOCAL_CHAIN_ID: 31337,
  client: { getBlock: async () => ({ number: 50n, hash: "0x01" }) },
}));
vi.mock("../../src/lending/history", () => ({ lendingHistory: vi.fn() }));
vi.mock("../../src/dashboard/loadLedger", () => ({ invoiceHistory: vi.fn() }));
afterEach(cleanup);
const session = { ...config, lendingOracle: config.address };
const entries = Array.from({ length: 21 }, (_, i) => ({
  category: "Earn" as const,
  action: "Supply USDC",
  amount: "5 USDC",
  owner: config.payer,
  timestamp: 1n,
  block: BigInt(i + 1),
  index: 0,
  hash: toHex(i + 1, { size: 32 }),
  reverted: i === 20,
}));
it("sorts the wallet history, pages older receipts and resets pagination on filter", async () => {
  vi.mocked(lendingHistory).mockResolvedValueOnce(entries);
  vi.mocked(invoiceHistory).mockResolvedValueOnce({
    entries: [
      {
        id: 1n,
        hash: config.codeHash,
        block: 30n,
        index: 1,
        action: "Created",
      },
    ],
    incomplete: false,
  });
  render(<Activity config={session} wallet={config.payer} />);
  await screen.findByText(/22 transactions/);
  expect(screen.getAllByRole("listitem")[0].textContent).toContain("Created");
  expect(screen.getByText("Reverted").closest("a")?.hash).toBe(
    "#/transaction/" + entries[20].hash,
  );
  expect(lendingHistory).toHaveBeenCalledWith(
    session,
    expect.objectContaining({ number: 50n }),
    config.payer,
  );
  fireEvent.click(screen.getByText("Older"));
  expect(screen.getAllByRole("listitem")).toHaveLength(2);
  fireEvent.click(screen.getByText("Invoices"));
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
});
it("keeps verified lending receipts visible if invoice reads fail", async () => {
  vi.mocked(lendingHistory).mockResolvedValueOnce(entries.slice(0, 1));
  vi.mocked(invoiceHistory).mockRejectedValueOnce(Error());
  render(<Activity config={session} />);
  expect((await screen.findByRole("alert")).textContent).toContain("invoice");
  expect(screen.getByText("5 USDC").closest("a")?.hash).toBe(
    "#/transaction/" + entries[0].hash,
  );
});
it("offers filters for fixed loans without a local payer or oracle", async () => {
  vi.mocked(lendingHistory).mockResolvedValueOnce(entries.slice(0, 1));
  vi.mocked(invoiceHistory).mockResolvedValueOnce({
    entries: [],
    incomplete: false,
  });
  render(
    <Activity
      config={{
        ...config,
        payer: undefined,
        fixedTerm: true,
        lendingOracle: undefined,
      }}
    />,
  );
  await screen.findByText("5 USDC");
  fireEvent.click(screen.getByRole("button", { name: "Borrow" }));
  expect(screen.getByText("No matching transactions.")).toBeTruthy();
});

it("requires sign-in before loading activity on mainnet so other wallets are not listed", async () => {
  vi.stubEnv("MODE", "mainnet");
  vi.resetModules();
  const { Activity: MainnetActivity } = await import(
    "../../src/dashboard/Activity"
  );
  const { lendingHistory: mainnetLending } = await import(
    "../../src/lending/history"
  );
  const { invoiceHistory: mainnetInvoices } = await import(
    "../../src/dashboard/loadLedger"
  );
  vi.mocked(mainnetLending).mockResolvedValueOnce(entries.slice(0, 1));
  vi.mocked(mainnetInvoices).mockResolvedValueOnce({
    entries: [],
    incomplete: false,
  });
  const connect = vi.fn();
  const { rerender } = render(
    <MainnetActivity config={session} connect={connect} />,
  );
  expect(screen.getByText(/Sign in to view your wallet’s invoices/i)).toBeTruthy();
  expect(mainnetLending).not.toHaveBeenCalled();
  expect(mainnetInvoices).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  expect(connect).toHaveBeenCalledOnce();

  rerender(
    <MainnetActivity
      config={session}
      wallet={config.payer}
      connect={connect}
    />,
  );
  expect(await screen.findByText("5 USDC")).toBeTruthy();
  expect(mainnetLending).toHaveBeenCalledWith(
    session,
    expect.objectContaining({ number: 50n }),
    config.payer,
  );
  expect(mainnetInvoices).toHaveBeenCalledWith(
    session,
    expect.objectContaining({ number: 50n }),
    config.payer,
  );
  vi.unstubAllEnvs();
});
