import { it, expect, vi, afterEach } from "vitest";
import { boundedGas, feeLimits } from "../src/network/release";
afterEach(() => {
  vi.unstubAllEnvs();
});
it("includes the gas buffer and enforces both ceilings", () => {
  const limits = { price: 3n, fee: 360n };
  expect(boundedGas(100n, 3n, limits)).toEqual({
    gas: "0x78",
    gasPrice: "0x3",
  });
  expect(() => boundedGas(101n, 3n, limits)).toThrow();
  expect(() => boundedGas(1n, 4n, limits)).toThrow();
  expect(() => boundedGas(0n, 3n, limits)).toThrow();
});
it("rejects missing or malformed release fees", () => {
  vi.stubEnv("VITE_PAYFOLD_MAX_GAS_PRICE_WEI", "1");
  vi.stubEnv("VITE_PAYFOLD_MAX_FEE_WEI", "1.2");
  expect(feeLimits).toThrow();
  vi.stubEnv("VITE_PAYFOLD_MAX_FEE_WEI", "200");
  expect(feeLimits()).toEqual({ price: 1n, fee: 200n });
});
it("allows for slow Elysium finality without replacement scans", async () => {
  vi.stubEnv("MODE", "mainnet");
  vi.resetModules();
  const { receiptWait } = await import("../src/network/release");
  expect(receiptWait(400)).toEqual({
    timeout: 1200000,
    pollingInterval: 10000,
    checkReplacement: false,
  });
});
