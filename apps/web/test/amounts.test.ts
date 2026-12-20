import { it, expect } from "vitest";
import { maxUint256 } from "viem";
import { amount, basisPoints, minimum, display } from "../src/amounts";

it("rounds the floor up to preserve the quantity promise", () => {
  expect([1n, 99n, 100n, 101n, 1000n].map((q) => minimum(q, 100n))).toEqual([
    1n,
    99n,
    99n,
    100n,
    990n,
  ]);
  const q = [116185928011683799n, 7716390n, 8794266n, 1290234n];
  expect(q.map((x, i) => display(minimum(x, 100n), i ? 8 : 18))).toEqual([
    "0.115024068731566962",
    "0.07639227",
    "0.08706324",
    "0.01277332",
  ]);
});
it("computes the smallest sufficient positive quantity at every tolerance", () => {
  const scale = 10_000n;
  for (const q of [1n, 99n, 10000n, 2n ** 128n + 17n, maxUint256]) {
    for (let b = 0n; b < scale; b++) {
      const m = minimum(q, b),
        target = q * (scale - b);
      if ((m - 1n) * scale >= target || m * scale < target || m < 1n || m > q)
        throw Error(`${q} at ${b}`);
    }
  }
});
it("accepts only exact base units and percentages", () => {
  expect(amount("0.00000001", 8)).toBe(1n);
  expect(amount(display(maxUint256))).toBe(maxUint256);
  expect(basisPoints("0.50")).toBe(50n);
  expect(basisPoints("0")).toBe(0n);
  for (const s of [
    "0",
    "1.000000001",
    "-1",
    "1e3",
    "",
    "1.",
    (maxUint256 + 1n).toString(),
  ])
    expect(() => amount(s, 8)).toThrow();
  for (const s of ["-1", "100", "0.001"])
    expect(() => basisPoints(s)).toThrow();
  for (const q of [0n, -1n, maxUint256 + 1n])
    expect(() => minimum(q, 1n)).toThrow();
  for (const b of [-1n, 10000n]) expect(() => minimum(1n, b)).toThrow();
});
