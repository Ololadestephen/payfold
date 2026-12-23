import { readLogRanges } from "../../src/network/logRanges";
import { expect, it, vi } from "vitest";

import { eventBlocks } from "../../src/lending/eventBlocks";
import { compute, usdc } from "../../src/lending/market";
const logs = vi.hoisted(() => vi.fn());
vi.mock("../../src/network/local", () => ({ client: { getLogs: logs } }));
const config = { address: compute, deploymentBlock: "10" } as const;

it("splits inclusive ranges and deduplicates relevant mined blocks", async () => {
  logs.mockResolvedValue(
    [10n, 10n, 10009n, 10010n, 10011n].map((blockNumber) => ({
      address: compute,
      blockNumber,
    })),
  );
  expect(await eventBlocks(config, 10010n, usdc)).toEqual([
    10010n,
    10009n,
    10n,
  ]);
  expect(logs).toHaveBeenCalledTimes(8);
  expect(logs.mock.calls[0][0]).toMatchObject({
    fromBlock: 10n,
    toBlock: 10009n,
  });
  expect(logs.mock.calls[4][0]).toMatchObject({
    fromBlock: 10010n,
    toBlock: 10010n,
  });
});
it("reports incomplete ranges instead of showing empty history", async () => {
  logs.mockRejectedValueOnce(Error("offline"));
  await expect(eventBlocks(config, 11n)).rejects.toThrow("offline");
});

it("rejects a head behind deployment before reading logs", async () => {
  const read = vi.fn();
  await expect(readLogRanges(2n, 1n, read)).rejects.toThrow(/behind/);
  expect(read).not.toHaveBeenCalled();
});
