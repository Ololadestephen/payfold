// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { config } from "./localFixture";
import { localAccount } from "../src/account";
import { client } from "../src/network/local";
import * as montra from "../src/network/montra";
import { basketMarket, readBasket, type Basket } from "../src/lending/basket";
import { BasketPanel } from "../src/lending/BasketPanel";
import { Lending } from "../src/lending/Lending";
import { position, maximum, ceiling, validate } from "../src/lending/position";
import * as reads from "../src/lending/read";
import { submit } from "../src/lending/trade";

const session = { ...config, lendingOracle: config.address };
const account = localAccount(session, "recipient");
const one = 10n ** 18n;
const basket: Basket = {
  amounts: [one / 10n, 20000000n, 30000000n, 40000000n],
  microUsdc: [40000000n, 40000000n, 40000000n, 40000000n],
  observedAt: 100n,
  expiresAt: 3700n,
  quote: 40n * 10n ** 24n,
};
const makeSnapshot = (value: Basket) => ({
  ...position(
    [100000000n, 100000000000000n, 15000000n, 15000000000000n, 100n, 0n],
    [0n, 15000000000000n, one],
    0n,
    100n,
    value,
  ),
  cash: 25000000n,
  tokens: one,
  cashApproval: 0n,
  tokenApproval: 0n,
  block: 2n,
  timestamp: value.quote === null ? 3700n : 100n,
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});
it("only recognizes Payfold itself as the basket oracle and stops reading price at expiry", async () => {
  expect(basketMarket(session)).toBe(true);
  expect(basketMarket({ ...session, lendingOracle: config.payer })).toBe(false);
  const preview = vi.spyOn(montra, "preview").mockResolvedValue(basket.amounts);
  const read = vi
    .spyOn(client, "readContract")
    .mockResolvedValueOnce([100n, basket.microUsdc])
    .mockResolvedValueOnce(basket.quote)
    .mockResolvedValueOnce([100n, basket.microUsdc]);
  expect(await readBasket(config.address, 1n, 3699n)).toEqual(basket);
  expect(preview).toHaveBeenCalledWith(one, 1n);
  expect((await readBasket(config.address, 2n, 3700n)).quote).toBeNull();
  expect(read).toHaveBeenCalledTimes(3);
});
it("rounds both collateral release steps up at a fractional oracle price", () => {
  const value = { ...basket, quote: 40123456789012345678901234n };
  const s = makeSnapshot(value);
  const free = maximum(s, "Release");
  expect(free).toBeGreaterThan(0n);
  expect(ceiling(one - free, value)).toBeGreaterThan(s.debt);
  expect(ceiling(one - free - 1n, value)).toBeLessThanOrEqual(s.debt);
  expect(s.limit).toBe(15447530n);
});
it("shows the four underlying quantities, simulated price, health and expiry without a fixed quote", async () => {
  vi.spyOn(reads, "snapshot").mockResolvedValue(makeSnapshot(basket));
  render(<Lending account={account} config={session} view="Borrow" />);
  await screen.findByText("Inside 1 Compute");
  for (const leg of ["0.1 wNVDAx", "0.2 EQANT", "0.3 EQSPCX", "0.4 EQMU"])
    expect(screen.getByText(leg)).toBeTruthy();
  expect(screen.getByText("Near liquidation")).toBeTruthy();
  expect(screen.getByText("15.4 USDC")).toBeTruthy();
  expect(screen.getByText(/Expires 1970-01-01 01:01:40 UTC/)).toBeTruthy();
  expect(screen.queryByText(/Fixed price/)).toBeNull();
});
it("allows repayment and adding collateral during an outage, blocks borrowing and debt-backed release", async () => {
  const s = makeSnapshot({ ...basket, quote: null });
  expect(maximum(s, "Borrow")).toBe(0n);
  expect(maximum(s, "Release")).toBe(0n);
  expect(() => validate(s, "Borrow", 1n)).toThrow(/Refresh/);
  expect(() => validate(s, "Repay", s.debt)).not.toThrow();
  expect(() => validate(s, "Deposit", one)).not.toThrow();
  expect(() => validate({ ...s, debt: 0n }, "Release", one)).not.toThrow();
  vi.spyOn(reads, "snapshot").mockResolvedValue(s);
  render(<Lending config={session} view="Earn" />);
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Prices expired",
  );
});
it("blocks a changed basket quote before signing even if the amount still qualifies", async () => {
  const s = makeSnapshot(basket);
  vi.spyOn(reads, "snapshot").mockResolvedValue(
    makeSnapshot({ ...basket, quote: basket.quote! + 1n }),
  );
  const request = vi.spyOn(account.provider, "request");
  await expect(
    submit(session, account, "Borrow", 1n, "Confirm", s),
  ).rejects.toThrow(/Position changed/);
  expect(request).not.toHaveBeenCalled();
});

it("removes the last basket price at expiry and explains recovery", () => {
  const panel = render(<BasketPanel basket={basket} />);
  expect(screen.getByText(/Expires 1970-01-01 01:01:40 UTC/)).toBeTruthy();
  panel.rerender(<BasketPanel basket={{ ...basket, quote: null }} />);
  expect(screen.getByText("Price unavailable")).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toContain("basket:refresh");
  expect(screen.queryByText(/Expires/)).toBeNull();
});
