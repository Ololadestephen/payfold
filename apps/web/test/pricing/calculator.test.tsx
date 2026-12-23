// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MarketPrice } from "../../src/MarketPrice";
import { amount } from "../../src/amounts";
import { continuePayout, payoutDraft } from "../../src/invoice/payoutDraft";
import { readQuote, type Quote } from "../../src/invoice/quote";
import { openConversionMarket } from "../../src/network/conversionQuote";
import { loadConfig } from "../../src/network/local";
import { compute } from "../../src/network/montra";
import { Calculator } from "../../src/site/Calculator";
import { usePayout } from "../../src/site/usePayout";
import { maxPriceAge } from "../../src/network/valuation";
import { config } from "../localFixture";

vi.mock("../../src/network/local", async (actual) => ({
  ...(await actual<typeof import("../../src/network/local")>()),
  loadConfig: vi.fn(),
}));
vi.mock("../../src/invoice/quote", () => ({ readQuote: vi.fn() }));
vi.mock("../../src/network/conversionQuote", () => ({
  openConversionMarket: vi.fn(),
  usdcDecimals: 6,
}));

const amounts = [1n, 100n, 101n, 102n];
const quote: Quote = { at: 40n, shares: amount("1"), estimates: amounts };

function PayoutPanel() {
  return <Calculator payout={usePayout()} />;
}

function click(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

function enter(value: string) {
  fireEvent.change(screen.getByLabelText("Payment amount"), {
    target: { value },
  });
}

async function tick() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(500);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(loadConfig).mockResolvedValue(config);
  vi.mocked(readQuote).mockResolvedValue(quote);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  history.replaceState(null, "", "/");
});

it("allows exact share entry during a pricing outage and never requests an unselected swap", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(Error("Feed unavailable")));
  render(
    <MarketPrice>
      <PayoutPanel />
    </MarketPrice>,
  );
  await tick();
  expect(screen.getByText("USD estimate unavailable")).toBeTruthy();
  expect(readQuote).not.toHaveBeenCalled();
  click("Enter Compute directly");
  enter("0.0000000000000000001");
  await tick();
  expect(screen.getByRole("alert").textContent).toContain("positive Compute");
  expect(readQuote).not.toHaveBeenCalled();
  enter("1");
  click("Convert to USDC");
  click("Keep portfolio");
  await tick();
  expect(openConversionMarket).not.toHaveBeenCalled();
  expect(readQuote).toHaveBeenCalledWith(config, "1");
  click("Use in Invoices");
  continuePayout();
  expect(payoutDraft()).toEqual({ shares: "1", mode: 0, convert: false });
});

it("ignores delayed quotes even when the input returns to the original value", async () => {
  let resolveFirst!: (value: Quote) => void;
  const pending = new Promise<Quote>((resolve) => {
    resolveFirst = resolve;
  });
  vi.mocked(readQuote)
    .mockReturnValueOnce(pending)
    .mockResolvedValueOnce({ ...quote, at: 42n });
  const { result } = renderHook(usePayout);
  act(() => result.current.setInShares(true));
  act(() => result.current.setInput("1"));
  await tick();
  act(() => result.current.setInput("2"));
  act(() => result.current.setInput("1"));
  await tick();
  expect(result.current.quote?.at).toBe(42n);
  await act(async () => {
    resolveFirst(quote);
    await pending;
  });
  expect(result.current.quote?.at).toBe(42n);
  expect(readQuote).toHaveBeenCalledTimes(2);
});

it("removes stale asset minimums on refresh and blocks the draft until a successful retry", async () => {
  render(<PayoutPanel />);
  click("Enter Compute directly");
  enter("1");
  click("Receive assets");
  await tick();
  expect(screen.getAllByText(/^Minimum /)).toHaveLength(4);
  vi.mocked(readQuote).mockRejectedValueOnce(Error("Changed deployment"));
  click("Refresh quote");
  expect(screen.queryByText(/^Minimum /)).toBeNull();
  await tick();
  expect(screen.getByText(/Local estimate unavailable/)).toBeTruthy();
  click("Use in Invoices");
  continuePayout();
  expect(payoutDraft()).toBeUndefined();
  click("Refresh quote");
  await tick();
  expect(screen.getAllByText(/^Minimum /)).toHaveLength(4);
  click("Use in Invoices");
  continuePayout();
  expect(payoutDraft()?.mode).toBe(1);
  expect(openConversionMarket).not.toHaveBeenCalled();
});

it("expires dollar-based terms when the price inputs age out before the next feed poll", async () => {
  const remainingLifetimeMs = 2_000;
  const at = Date.now();
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      Response.json({
        address: compute,
        value: {
          trusted: true,
          usd: 100,
          at,
          inputsAt: at - maxPriceAge + remainingLifetimeMs,
          stale: [],
          unpriced: [],
        },
      }),
    ),
  );
  render(
    <MarketPrice>
      <PayoutPanel />
    </MarketPrice>,
  );
  await tick();
  expect(screen.getByText("1 Compute")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(remainingLifetimeMs);
  });
  expect(screen.queryByText("1 Compute")).toBeNull();
  expect(screen.getByText("USD estimate unavailable")).toBeTruthy();
  click("Use in Invoices");
  continuePayout();
  expect(payoutDraft()).toBeUndefined();
});

it("discards an unverified conversion estimate and retries only after a refresh", async () => {
  const confirmBlock = vi
    .fn()
    .mockRejectedValueOnce(Error("Changed market block"))
    .mockResolvedValueOnce(undefined);
  const market = {
    quote: vi.fn().mockResolvedValue({ usdcOut: 2000001n }),
    block: 4n,
    timestamp: 5n,
    confirmBlock,
  };
  vi.mocked(openConversionMarket).mockResolvedValue(
    market as unknown as Awaited<ReturnType<typeof openConversionMarket>>,
  );
  render(<PayoutPanel />);
  click("Enter Compute directly");
  enter("1");
  click("Convert to USDC");
  await tick();
  expect(screen.getByText(/Couldn’t verify a USDC estimate/)).toBeTruthy();
  expect(screen.queryByText(/USDC estimated/)).toBeNull();
  await tick();
  expect(openConversionMarket).toHaveBeenCalledOnce();
  click("Refresh quote");
  await tick();
  expect(screen.getByText("2.000001 USDC estimated")).toBeTruthy();
  expect(screen.getByText(/Suggested swap minimum 1.980001 USDC/)).toBeTruthy();
  expect(confirmBlock).toHaveBeenCalledTimes(2);
});
