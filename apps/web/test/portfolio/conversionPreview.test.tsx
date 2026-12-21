// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ConversionPreview } from "../../src/contributor/portfolio/ConversionPreview";
import { config } from "../localFixture";
import { openConversionMarket } from "../../src/network/conversionQuote";

vi.mock("../../src/network/conversionQuote", () => ({
  openConversionMarket: vi.fn(),
  usdcDecimals: 6,
}));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it("shows exact USDC and a rounded-up minimum and clears the quote when the asset changes", async () => {
  const quote = vi.fn().mockResolvedValue({ usdcOut: 2_071_887n });
  const confirmBlock = vi.fn().mockResolvedValue(undefined);
  vi.mocked(openConversionMarket).mockResolvedValue({
    quote,
    confirmBlock,
    chainId: 99901,
    blockHash: config.deploymentBlockHash,
    poolId: config.codeHash,
    quoter: config.address,
    poolManager: config.payer,
    block: 28_803_052n,
    timestamp: 1_797_840_000n,
  });
  render(<ConversionPreview balance={40_000_000_000_000_000n} />);
  fireEvent.click(
    screen.getByRole("button", { name: "Check conversion quote" }),
  );
  expect(await screen.findByText("2.071887 USDC")).toBeTruthy();
  expect(screen.getByText("2.051169 USDC")).toBeTruthy();
  expect(quote).toHaveBeenCalledWith(40_000_000_000_000_000n);
  expect(confirmBlock).toHaveBeenCalledOnce();
  fireEvent.change(screen.getByLabelText("Receive"), {
    target: { value: "HYPE" },
  });
  expect(screen.queryByText("2.071887 USDC")).toBeNull();
});

it("rejects amounts above the checked balance before reading the market", async () => {
  render(<ConversionPreview balance={1n} />);
  fireEvent.change(screen.getByLabelText("Shares to convert"), {
    target: { value: "1" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Check conversion quote" }),
  );
  expect((await screen.findByRole("alert")).textContent).toBe(
    "Amount exceeds the checked Compute balance.",
  );
  expect(openConversionMarket).not.toHaveBeenCalled();
});
