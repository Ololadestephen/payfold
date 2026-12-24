// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { localAccount, type Account } from "../../src/account";
import { conversionPin } from "../../src/network/conversionRoute";
import { Portfolio } from "../../src/contributor/portfolio/Portfolio";
import { WalletContext } from "../../src/contributor/portfolio/WalletContext";
import { conversionState } from "../../src/contributor/portfolio/localConversion";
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
vi.mock("../../src/contributor/portfolio/localConversion", async (original) => ({
  ...(await original<
    typeof import("../../src/contributor/portfolio/localConversion")
  >()),
  conversionState: vi.fn(),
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
  expect(await screen.findByText(/No recent direct payments/)).toBeTruthy();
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

it("keeps underlying assets and secondary forms behind summaries without extra balance metadata", async () => {
  vi.mocked(readPortfolio).mockResolvedValue({
    ...snapshot,
    shares: 19346505684138227n,
    nativeBalance: 1n,
  });
  render(<Portfolio initialAddress={snapshot.holder} />);
  expect(await screen.findByText("≈ 0.019346 Compute")).toBeTruthy();
  expect(screen.getByText("<0.000001 HYPE")).toBeTruthy();
  for (const label of [
    "Underlying assets",
    "Redeem Compute",
    "Check swap rates",
  ]) {
    const summary = screen.getByText(label, { selector: "summary" });
    expect(summary.closest("details")?.open).toBe(false);
    fireEvent.click(summary);
    expect(summary.closest("details")?.open).toBe(true);
  }
  expect(screen.queryByText(/Exact balance/)).toBeNull();
  expect(screen.queryByText(/Gas balance/)).toBeNull();
  expect(screen.queryByText(/Montra estimates|USD estimate/)).toBeNull();
  expect(screen.queryByText(/Balances on Elysium|Local balances at block/)).toBeNull();
  expect(screen.getByText("wNVDAx")).toBeTruthy();
  expect(
    (screen.getByLabelText("Shares to redeem") as HTMLInputElement).value,
  ).toBe("0.019346505684138227");
});

it("opens Convert to USDC, focuses the Compute field, and keeps it empty until Use all Compute", async () => {
  const shares = 19346505684138227n;
  const postPinBlock = conversionPin + 100n;
  const liveConfig = { ...config, deploymentBlock: String(conversionPin + 1n) };
  const liveSnapshot = { ...snapshot, shares, block: postPinBlock };
  const scrollIntoView = vi.fn();
  HTMLElement.prototype.scrollIntoView = scrollIntoView;
  vi.mocked(readPortfolio).mockResolvedValue(liveSnapshot);
  vi.mocked(conversionState).mockResolvedValue({
    balance: shares,
    allowed: 0n,
    granted: 0n,
    expiry: 0,
    block: postPinBlock,
    hash: liveSnapshot.blockHash,
    timestamp: 1_700_000_000n,
  });
  rpc.getBlock.mockResolvedValue({ hash: liveSnapshot.blockHash });
  rpc.getContractEvents.mockResolvedValue([]);
  const signer: Account = {
    address: liveSnapshot.holder,
    name: "Browser wallet",
    local: false,
    provider: { request: vi.fn(), on: vi.fn(), removeListener: vi.fn() },
  };

  render(
    <WalletContext.Provider value={{ account: signer, setAccount: vi.fn() }}>
      <Portfolio config={liveConfig} initialAddress={liveSnapshot.holder} />
    </WalletContext.Provider>,
  );

  const convertButton = await screen.findByRole("button", { name: "Convert" });
  const input = (await screen.findByLabelText(
    "Compute to convert",
  )) as HTMLInputElement;
  const panel = document.getElementById("convert-panel") as HTMLDetailsElement;
  expect(panel.open).toBe(false);
  expect(input.value).toBe("");
  expect(conversionState).not.toHaveBeenCalled();

  fireEvent.click(convertButton);
  expect(panel.open).toBe(true);
  expect(document.activeElement).toBe(input);
  expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
  expect(conversionState).toHaveBeenCalledTimes(1);

  fireEvent.click(await screen.findByRole("button", { name: "Use all Compute" }));
  expect(input.value).toBe("0.019346505684138227");
});

it("falls back to focusing the Convert summary when the conversion form is not shown", async () => {
  const postPinBlock = conversionPin + 100n;
  const liveConfig = { ...config, deploymentBlock: String(conversionPin + 1n) };
  const liveSnapshot = { ...snapshot, block: postPinBlock };
  HTMLElement.prototype.scrollIntoView = vi.fn();
  vi.mocked(readPortfolio).mockResolvedValue(liveSnapshot);
  vi.mocked(conversionState).mockResolvedValue({
    balance: liveSnapshot.shares,
    allowed: 0n,
    granted: 0n,
    expiry: 0,
    block: postPinBlock,
    hash: liveSnapshot.blockHash,
    timestamp: 1_700_000_000n,
  });
  rpc.getBlock.mockResolvedValue({ hash: liveSnapshot.blockHash });
  rpc.getContractEvents.mockResolvedValue([]);

  render(
    <WalletContext.Provider
      value={{
        account: localAccount(liveConfig, "recipient"),
        setAccount: vi.fn(),
      }}
    >
      <Portfolio config={liveConfig} initialAddress={liveSnapshot.holder} />
    </WalletContext.Provider>,
  );

  const convertButton = await screen.findByRole("button", { name: "Convert" });
  const summary = await screen.findByText(/Convert to USDC/, {
    selector: "summary",
  });
  fireEvent.click(convertButton);
  expect(summary.closest("details")?.open).toBe(true);
  expect(document.activeElement).toBe(summary);
});
