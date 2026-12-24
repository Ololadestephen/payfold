// @vitest-environment jsdom
import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, beforeEach, afterEach, it, expect, vi } from "vitest";
import { type Account, localAccount } from "../../src/account";
import { conversionPin } from "../../src/network/conversionRoute";
import { loadConfig } from "../../src/network/local";
import { WalletContext } from "../../src/contributor/portfolio/WalletContext";
import { Portfolio } from "../../src/contributor/portfolio/Portfolio";
import { ConversionAction } from "../../src/contributor/portfolio/ConversionAction";
import { RedemptionAction } from "../../src/contributor/portfolio/RedemptionAction";
import {
  readPortfolio,
  previewPortfolioRedemption,
} from "../../src/contributor/portfolio/readPortfolio";
import {
  conversionState,
  reviewConversion,
} from "../../src/contributor/portfolio/localConversion";
import { config } from "../localFixture";
import { installDialogShim } from "../dom";

vi.mock("../../src/network/local", async (original) => ({
  ...(await original<typeof import("../../src/network/local")>()),
  loadConfig: vi.fn(),
}));
vi.mock("../../src/contributor/portfolio/localConversion", () => ({
  conversionState: vi.fn(),
  reviewConversion: vi.fn(),
}));
vi.mock("../../src/contributor/portfolio/readPortfolio", () => ({
  readPortfolio: vi.fn(),
  previewPortfolioRedemption: vi.fn(),
}));
const snapshot = {
  holder: config.recipient,
  shares: 10n ** 18n,
  holdings: [0n, 0n, 0n, 0n],
  estimates: [101n, 201n, 301n, 401n],
  block: 21n,
  blockHash: config.deploymentBlockHash,
};
const terms = {
  holder: snapshot.holder,
  shares: snapshot.shares,
  floors: snapshot.estimates,
};
const block = conversionPin + 5n;
const request = vi.fn();
const browser: Account = {
  name: "Browser wallet",
  local: false,
  address: config.recipient,
  provider: { request, on: vi.fn(), removeListener: vi.fn() },
};

beforeAll(installDialogShim);
beforeEach(() => {
  vi.mocked(loadConfig).mockResolvedValue({
    ...config,
    deploymentBlock: String(block - 1n),
  });
  vi.mocked(readPortfolio).mockImplementation(async (holder) => ({
    ...snapshot,
    holder,
  }));
  vi.mocked(previewPortfolioRedemption).mockResolvedValue(snapshot.estimates);
});
afterEach(() => {
  vi.unstubAllEnvs();
  cleanup();
  vi.resetAllMocks();
  localStorage.clear();
});

function Workspace({ linked }: { linked?: string }) {
  const [account, setAccount] = useState<Account>();
  return (
    <WalletContext.Provider value={{ account, setAccount }}>
      <span>{account?.name}</span>
      <Portfolio initialAddress={linked || account?.address} />
    </WalletContext.Provider>
  );
}

it("keeps a linked holder's redemption review visible after connecting from the portfolio", async () => {
  vi.stubEnv("MODE", "e2e");
  render(<Workspace linked={config.recipient} />);
  fireEvent.click(
    await screen.findByText("Redeem Compute", { selector: "summary" }),
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Check redemption estimate" }),
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Review redemption" }),
  );
  fireEvent.click(
    await screen.findByRole("button", { name: /Test recipient/ }),
  );
  expect(
    await screen.findByRole("dialog", { name: "Confirm redemption" }),
  ).toBeTruthy();
  expect(screen.getByText("Test recipient")).toBeTruthy();
  expect(readPortfolio).toHaveBeenCalledOnce();
});

it("refreshes the viewed balances on wallet switch and clears them on disconnect", async () => {
  const { rerender } = render(<Portfolio initialAddress={config.recipient} />);
  await screen.findByRole("region", { name: "Wallet holdings" });
  rerender(<Portfolio initialAddress={config.payer} />);
  expect(screen.queryByRole("region", { name: "Wallet holdings" })).toBeNull();
  await screen.findByRole("region", { name: "Wallet holdings" });
  expect(readPortfolio).toHaveBeenLastCalledWith(config.payer);
  rerender(<Portfolio />);
  expect(screen.queryByRole("region", { name: "Wallet holdings" })).toBeNull();
  expect(screen.getByText("Welcome to Payfold")).toBeTruthy();
  expect(screen.queryByLabelText("Wallet address")).toBeNull();
});

it("reuses the active holder and invalidates the redemption review when the signer changes", async () => {
  const view = (account: Account) => (
    <WalletContext.Provider value={{ account, setAccount: vi.fn() }}>
      <RedemptionAction snapshot={snapshot} terms={terms} />
    </WalletContext.Provider>
  );
  const { rerender } = render(view(browser));
  const button = screen.getByRole("button", { name: "Review redemption" });
  fireEvent.click(button);
  expect(
    await screen.findByRole("dialog", { name: "Confirm redemption" }),
  ).toBeTruthy();
  rerender(view(localAccount(config, "payer")));
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(button);
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Disconnect",
  );
  expect(request).not.toHaveBeenCalled();
});

it("requires a matching browser signer and a fresh conversion review after changing wallets", async () => {
  const state = {
    block,
    hash: config.deploymentBlockHash,
    timestamp: 9n,
    balance: 1n,
    allowed: 0n,
    granted: 0n,
    expiry: 0,
  };
  vi.mocked(conversionState).mockResolvedValue(state);
  vi.mocked(reviewConversion).mockResolvedValue({
    step: { kind: "approve", shares: 1n },
    state,
    gas: 1n,
  });
  const view = (account?: Account) => (
    <WalletContext.Provider value={{ account, setAccount: vi.fn() }}>
      <ConversionAction holder={snapshot.holder} block={block} />
    </WalletContext.Provider>
  );
  const { rerender } = render(view(localAccount(config, "recipient")));
  await screen.findByText(/Disconnect your current wallet/);
  const review = { name: "Review next conversion step" };
  expect(screen.queryByRole("button", review)).toBeNull();
  rerender(view({ ...browser, address: config.payer }));
  expect(screen.queryByRole("button", review)).toBeNull();
  rerender(view(browser));
  fireEvent.click(screen.getByText(/Convert to USDC/, { selector: "summary" }));
  expect(
    (screen.getByLabelText("Compute to convert") as HTMLInputElement).value,
  ).toBe("");
  fireEvent.click(await screen.findByText("Use all Compute"));
  fireEvent.click(screen.getByRole("button", review));
  await screen.findByRole("dialog", { name: "Approve Compute for Permit2" });
  rerender(view());
  expect(screen.queryByRole("dialog")).toBeNull();
  rerender(view({ ...browser }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(request).not.toHaveBeenCalled();
});
