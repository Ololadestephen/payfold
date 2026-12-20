import { describe, expect, it, vi } from "vitest";
import { numberToHex, zeroHash } from "viem";
import { verifyAtConfirmationHead } from "../src/network/confirmation";

const anchor = (number: bigint) => ({
  number,
  hash: numberToHex(number, { size: 32 }),
});
const finalized = anchor(100n);
const receipt = { transaction: "verified evidence" };

describe("finalized settlement confirmation", () => {
  it("waits for the finalized head to cover the settlement block", async () => {
    const read = vi.fn().mockResolvedValue(finalized);
    const verify = vi.fn();
    await expect(
      verifyAtConfirmationHead("finalized", 101n, read, verify),
    ).rejects.toThrow("Waiting for finalized confirmation.");
    expect(read).toHaveBeenCalledExactlyOnceWith({ blockTag: "finalized" });
    expect(verify).not.toHaveBeenCalled();
  });

  it.each([
    null,
    { number: 100n, hash: null },
    { number: 100n, hash: zeroHash },
    { number: null, hash: finalized.hash },
  ])("rejects a missing or invalid finalized header (%s)", async (header) => {
    const read = vi.fn().mockResolvedValue(header);
    const verify = vi.fn();
    await expect(
      verifyAtConfirmationHead("finalized", 100n, read, verify),
    ).rejects.toThrow("Finalized block unavailable.");
    expect(verify).not.toHaveBeenCalled();
  });

  it("rejects RPC failure without substituting latest or safe", async () => {
    const read = vi.fn().mockRejectedValue(Error("finalized block not found"));
    const verify = vi.fn();
    await expect(
      verifyAtConfirmationHead("finalized", 100n, read, verify),
    ).rejects.toThrow("Finalized block unavailable.");
    expect(read).toHaveBeenCalledExactlyOnceWith({ blockTag: "finalized" });
    expect(verify).not.toHaveBeenCalled();
  });

  it("accepts evidence at a canonical finalized head that may advance", async () => {
    const read = vi
      .fn()
      .mockResolvedValueOnce(finalized)
      .mockResolvedValueOnce(anchor(101n))
      .mockResolvedValueOnce(finalized);
    const verify = vi.fn().mockResolvedValue(receipt);
    await expect(
      verifyAtConfirmationHead("finalized", 100n, read, verify),
    ).resolves.toBe(receipt);
    expect(verify).toHaveBeenCalledExactlyOnceWith(finalized);
    expect(read.mock.calls).toEqual([
      [{ blockTag: "finalized" }],
      [{ blockTag: "finalized" }],
      [{ blockNumber: 100n }],
    ]);
  });

  it.each([anchor(99n), { number: 100n, hash: anchor(999n).hash }])(
    "withholds verified evidence when the finalized head regresses or changes",
    async (later) => {
      const read = vi
        .fn()
        .mockResolvedValueOnce(finalized)
        .mockResolvedValueOnce(later);
      await expect(
        verifyAtConfirmationHead("finalized", 100n, read, async () => receipt),
      ).rejects.toThrow("Finalized head changed");
    },
  );

  it("re-reads finality after verification and withholds otherwise valid evidence on RPC failure", async () => {
    const read = vi
      .fn()
      .mockResolvedValueOnce(finalized)
      .mockRejectedValueOnce(Error("finalized block not found"));
    await expect(
      verifyAtConfirmationHead("finalized", 100n, read, async () => receipt),
    ).rejects.toThrow("Finalized block unavailable.");
  });

  it("rejects evidence whose finalized anchor differs from the canonical history", async () => {
    const read = vi
      .fn()
      .mockResolvedValueOnce(finalized)
      .mockResolvedValueOnce(anchor(101n))
      .mockResolvedValueOnce({ number: 100n, hash: anchor(999n).hash });
    await expect(
      verifyAtConfirmationHead("finalized", 100n, read, async () => receipt),
    ).rejects.toThrow("Finalized block is no longer canonical.");
  });
});
