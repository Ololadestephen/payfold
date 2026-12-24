// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { compute } from "../../src/network/montra";
import {
  dollars,
  maxPriceAge,
  readPrice,
  sharesForUsd,
} from "../../src/network/valuation";
import {
  InvoiceValue,
  MarketPrice,
  ShareEstimate,
} from "../../src/MarketPrice";
import { amount } from "../../src/amounts";

const oneMinute = 60_000;
const now = Date.now();
const value = {
  usd: 52.117534703562725,
  trusted: true,
  at: now,
  inputsAt: now - oneMinute,
  unpriced: [],
  stale: [],
};
const payload = { address: compute.toLowerCase(), value };
const price = readPrice(payload, now);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("rounds only the displayed total and preserves positive sub-cent balances", () => {
  expect(dollars(amount("0.005"), price)).toBe("$0.26");
  expect(dollars(amount("0.03"), price)).toBe("$1.56");
  expect(dollars(1n, price)).toBe("<$0.01");
  expect(dollars(0n, price)).toBe("$0.00");
  expect(dollars(amount("1000000000000000000"), price)).toBe(
    "$52,117,534,703,562,725,000.00",
  );
  const converted = sharesForUsd("2.50", price);
  expect(dollars(converted, price)).toBe("$2.50");
  expect(converted * price.usd).toBeLessThanOrEqual(25n * 10n ** 35n);
  expect(() => sharesForUsd("0.001", price)).toThrow();
});

it.each([
  { trusted: false },
  { usd: 0 },
  { usd: NaN },
  { unpriced: ["EQMU"] },
  { stale: ["EQMU"] },
  { at: now + 1 },
  { inputsAt: now - maxPriceAge },
])("rejects invalid pricing %o", (partial) => {
  expect(() =>
    readPrice({ ...payload, value: { ...value, ...partial } }, now),
  ).toThrow();
});

it("keeps the precise share amount visible on feed failure", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(Response.json({ ...payload, address: "0x1234" })),
  );
  render(
    <MarketPrice>
      <InvoiceValue shares={amount("0.005")} label="Shares spent" />
    </MarketPrice>,
  );
  await screen.findByText("USD estimate unavailable");
  expect(screen.getByText("0.005")).toBeTruthy();
  expect(screen.queryByText("Estimated value now")).toBeNull();
});

it("uses a single market reading and converts only on explicit request", async () => {
  const api = vi.fn().mockResolvedValue(Response.json(payload));
  const apply = vi.fn();
  vi.stubGlobal("fetch", api);
  render(
    <MarketPrice>
      <InvoiceValue shares={amount("0.005")} label="Shares spent" />
      <ShareEstimate text="0.01" onApply={apply} />
    </MarketPrice>,
  );
  await screen.findByText("$0.26");
  expect(screen.getByText("0.005")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Target value in USD"), {
    target: { value: "2.50" },
  });
  expect(apply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Use share amount"));
  expect(amount(apply.mock.calls[0][0])).toBe(sharesForUsd("2.50", price));
  expect(api).toHaveBeenCalledTimes(1);
});

it("prices only matching, trusted and fresh constituents even when the feed is reordered", () => {
  const leg = {
    address: "0x529f5b123d6782f0a09f59587bc87d86adc65652",
    symbol: "EQANT",
    decimals: 8,
    usd: 41.5,
    usdAt: now,
    usdBasis: "elysium",
    trusted: true,
  };
  const quote = (recipe: unknown[]) =>
    readPrice({ ...payload, recipe }, now).unitPrices;
  expect(quote([leg])?.[1]).toBe(amount("41.5"));
  for (const invalid of [
    { trusted: false },
    { usdAt: now - maxPriceAge },
    { decimals: 18 },
    { symbol: "Wrong" },
    { blocked: true },
    { usd: Infinity },
    { usdBasis: "untrusted" },
  ])
    expect(quote([{ ...leg, ...invalid }])?.[1]).toBeUndefined();
  expect(quote([leg, leg])?.[1]).toBeUndefined();
});

it("tolerates minor browser clock lag and refreshes immediately when the tab becomes visible", async () => {
  const skewed = {
    address: compute.toLowerCase(),
    value: {
      ...value,
      at: Date.now() + 30_000,
      inputsAt: Date.now() - 10_000,
    },
  };
  const api = vi
    .fn()
    .mockRejectedValueOnce(Error("temporary network blip"))
    .mockResolvedValueOnce(Response.json(skewed));
  vi.stubGlobal("fetch", api);
  render(
    <MarketPrice>
      <InvoiceValue shares={amount("0.005")} label="Shares spent" />
    </MarketPrice>,
  );
  await screen.findByText("USD estimate unavailable");
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: "visible",
  });
  document.dispatchEvent(new Event("visibilitychange"));
  await screen.findByText("$0.26");
  expect(api).toHaveBeenCalledTimes(2);
});
