// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { RedemptionPreview } from "../../src/contributor/portfolio/RedemptionPreview";
import { Portfolio } from "../../src/contributor/portfolio/Portfolio";
import {
  previewPortfolioRedemption,
  readPortfolio,
} from "../../src/contributor/portfolio/readPortfolio";
import {
  isPortfolioRoute,
  portfolioAddress,
  portfolioLink,
} from "../../src/contributor/portfolio/routes";
import { config } from "../localFixture";

vi.mock("../../src/contributor/portfolio/readPortfolio", () => ({
  readPortfolio: vi.fn(),
  previewPortfolioRedemption: vi.fn(),
}));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it("opens a receipt's holder without connecting a wallet and hides arbitrary wallet lookup", async () => {
  vi.mocked(readPortfolio).mockResolvedValue({
    holder: config.recipient,
    shares: 10n ** 18n,
    holdings: [0n, 2n, 3n, 4n],
    estimates: [1n, 1n, 1n, 1n],
    block: 30n,
    blockHash: config.deploymentBlockHash,
  });
  const { rerender } = render(<Portfolio initialAddress={config.recipient} />);
  expect(screen.queryByLabelText("Wallet address")).toBeNull();
  expect(screen.queryByRole("button", { name: "Check portfolio" })).toBeNull();
  const holdings = await screen.findByRole("region", {
    name: "Wallet holdings",
  });
  expect(within(holdings).getByText("1 Compute")).toBeTruthy();
  expect(
    within(holdings).getAllByText("Estimated from redemption"),
  ).toHaveLength(4);
  expect(readPortfolio).toHaveBeenCalledWith(config.recipient);

  rerender(<Portfolio initialAddress="wrong" />);
  expect(screen.queryByRole("region", { name: "Wallet holdings" })).toBeNull();
  expect(screen.getByRole("alert").textContent).toContain(
    "valid nonzero wallet address",
  );
  expect(readPortfolio).toHaveBeenCalledTimes(1);
});

it("round-trips portfolio links and rejects malformed routes", () => {
  const linked = portfolioLink(config.recipient);
  expect(isPortfolioRoute(linked)).toBe(true);
  expect(portfolioAddress(linked)).toBe(config.recipient);
  expect(isPortfolioRoute(portfolioLink())).toBe(true);
  expect(portfolioAddress(portfolioLink())).toBe("");
  expect(isPortfolioRoute(linked + "/extra")).toBe(false);
  expect(isPortfolioRoute(portfolioLink("0x123"))).toBe(false);
});

it("rounds suggested floors up and clears the estimate when shares change", async () => {
  const snapshot = {
    holder: config.recipient,
    shares: 10n ** 18n,
    holdings: [0n, 0n, 0n, 0n],
    block: 30n,
    blockHash: config.deploymentBlockHash,
    estimates: undefined,
  };
  vi.mocked(previewPortfolioRedemption).mockResolvedValue([
    101n,
    101n,
    101n,
    101n,
  ]);
  render(<RedemptionPreview snapshot={snapshot} />);
  const input = await screen.findByLabelText("Shares to redeem");
  fireEvent.change(input, { target: { value: "0.1" } });
  fireEvent.click(
    screen.getByRole("button", { name: "Check redemption estimate" }),
  );
  const table = await screen.findByRole("table");
  const eqmu = within(table).getByRole("row", { name: /EQMU/ });
  expect(within(eqmu).getByRole("cell", { name: "0.000001" })).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Quantity tolerance"), {
    target: { value: "2" },
  });
  expect(within(eqmu).getByRole("cell", { name: "0.00000099" })).toBeTruthy();
  fireEvent.change(input, { target: { value: "0.2" } });
  expect(screen.queryByRole("table")).toBeNull();
});
