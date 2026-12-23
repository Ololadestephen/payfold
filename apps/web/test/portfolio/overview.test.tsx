// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { localAccount } from "../../src/account";
import { Portfolio } from "../../src/contributor/portfolio/Portfolio";
import { WalletContext } from "../../src/contributor/portfolio/WalletContext";
import { readPortfolio } from "../../src/contributor/portfolio/readPortfolio";
import { recentPayments } from "../../src/contributor/portfolio/RecentPayments";
import { installDialogShim } from "../dom";
import { config } from "../localFixture";

const rpc = vi.hoisted(() => ({
  getBlock: vi.fn(),
  getContractEvents: vi.fn(),
}));
vi.mock("../../src/network/local", async (original) => ({
  ...(await original<typeof import("../../src/network/local")>()),
  client: rpc,
}));
vi.mock("../../src/contributor/portfolio/readPortfolio", () => ({
  readPortfolio: vi.fn(),
}));

const snapshot = {
  holder: config.recipient,
  shares: 10n ** 18n,
  holdings: [0n, 0n, 0n, 0n],
  nativeBalance: 10n ** 16n,
  usdcBalance: 1250000n,
  estimates: undefined,
  block: 3000n,
  blockHash: config.deploymentBlockHash,
};
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it("offers receiving and recent activity only for the connected holder", async () => {
  installDialogShim();
  vi.mocked(readPortfolio).mockResolvedValue(snapshot);
  rpc.getBlock.mockResolvedValue({ hash: snapshot.blockHash });
  rpc.getContractEvents.mockResolvedValue([]);
  const view = (role: "payer" | "recipient") => (
    <WalletContext.Provider
      value={{ account: localAccount(config, role), setAccount: vi.fn() }}
    >
      <Portfolio config={config} initialAddress={snapshot.holder} />
    </WalletContext.Provider>
  );
  const { rerender } = render(view("payer"));
  expect(await screen.findByText("1.25 USDC")).toBeTruthy();
  expect(screen.getByText("0.01 HYPE")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Receive" })).toBeNull();
  expect(rpc.getContractEvents).not.toHaveBeenCalled();
  rerender(view("recipient"));
  expect(await screen.findByText(/No direct payments/)).toBeTruthy();
  expect(rpc.getContractEvents).toHaveBeenCalledTimes(2);
  expect(rpc.getContractEvents).toHaveBeenCalledWith(
    expect.objectContaining({
      args: { recipient: config.recipient },
      fromBlock: 1001n,
      toBlock: 3000n,
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Receive" }));
  expect(
    screen
      .getByRole("img", { name: "Wallet address QR code" })
      .querySelector("path")
      ?.getAttribute("d"),
  ).toMatch(/^M/);
  expect(screen.getByRole("dialog").textContent).toContain(config.recipient);
  rerender(view("payer"));
  expect(screen.queryByRole("dialog")).toBeNull();
});
it("discards payments when the snapshot was replaced", async () => {
  rpc.getContractEvents.mockResolvedValue([]);
  rpc.getBlock.mockResolvedValue({ hash: config.codeHash });
  await expect(recentPayments(config, snapshot)).rejects.toThrow(
    "Wallet snapshot changed",
  );
});
