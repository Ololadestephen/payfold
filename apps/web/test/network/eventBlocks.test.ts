import {
  INDEXED_LOG_SPAN,
  readLogRanges,
} from "../../src/network/logRanges";
import { beforeEach, expect, it, vi } from "vitest";
import { toEventSelector, toHex } from "viem";
import { eventBlocks } from "../../src/lending/eventBlocks";
import { compute, usdc } from "../../src/lending/market";

const rpc = vi.hoisted(() => ({
  getLogs: vi.fn(),
  request: vi.fn(),
}));
vi.mock("../../src/network/local", () => ({ client: rpc }));
const config = { address: compute, deploymentBlock: "10" } as const;

beforeEach(() => {
  vi.resetAllMocks();
  rpc.getLogs.mockResolvedValue([]);
  rpc.request.mockResolvedValue([]);
});

it("uses 100,000-block indexed ranges for a wallet, deduplicates mined blocks, and checks lender grace extensions", async () => {
  const loanAcceptedSig = toEventSelector("LoanAccepted(uint256,address,address)");
  const loanIdTopic = toHex(7n, { size: 32 });
  rpc.request.mockImplementation(async ({ params }) => {
    const filter = params[0];
    if (filter.topics[0] === toEventSelector("LoanGraceExtended(uint256,address,uint64)")) {
      return [{ address: compute, blockNumber: "0x186aa" }]; // 100010
    }
    if (filter.topics.length === 3 && filter.topics[2]) {
      return [
        {
          address: compute,
          blockNumber: "0xa", // 10
          topics: [loanAcceptedSig, loanIdTopic, filter.topics[2]],
        },
      ];
    }
    return [];
  });
  rpc.getLogs.mockResolvedValue(
    [10n, 10n, 100009n, 100010n, 100011n].map((blockNumber) => ({
      address: compute,
      blockNumber,
    })),
  );

  expect(await eventBlocks(config, 100010n, usdc)).toEqual([
    100010n,
    100009n,
    10n,
  ]);
  expect(rpc.getLogs).toHaveBeenCalledWith(
    expect.objectContaining({ fromBlock: 10n, toBlock: 100009n }),
  );
  expect(rpc.getLogs).toHaveBeenCalledWith(
    expect.objectContaining({ fromBlock: 100010n, toBlock: 100010n }),
  );
  expect(rpc.request).toHaveBeenCalledWith(
    expect.objectContaining({
      method: "eth_getLogs",
      params: [
        expect.objectContaining({
          address: compute,
          topics: [
            toEventSelector("LoanGraceExtended(uint256,address,uint64)"),
            [loanIdTopic],
          ],
        }),
      ],
    }),
  );
});

it("splits unindexed ranges at 10,000 inclusive blocks when scanning without a wallet", async () => {
  rpc.getLogs.mockResolvedValue(
    [10n, 10009n, 10010n].map((blockNumber) => ({
      address: compute,
      blockNumber,
    })),
  );
  expect(await eventBlocks(config, 10010n)).toEqual([10010n, 10009n, 10n]);
  expect(rpc.getLogs).toHaveBeenCalledWith(
    expect.objectContaining({ fromBlock: 10n, toBlock: 10009n }),
  );
  expect(rpc.getLogs).toHaveBeenCalledWith(
    expect.objectContaining({ fromBlock: 10010n, toBlock: 10010n }),
  );
});

it("reports incomplete ranges instead of showing empty history", async () => {
  rpc.getLogs.mockRejectedValueOnce(Error("offline"));
  await expect(eventBlocks(config, 11n)).rejects.toThrow("offline");
});

it("rejects a head behind deployment before reading logs and preserves ordered indexed chunks", async () => {
  const read = vi.fn();
  await expect(readLogRanges(2n, 1n, read)).rejects.toThrow(/behind/);
  expect(read).not.toHaveBeenCalled();

  const seen: [bigint, bigint][] = [];
  const rows = await readLogRanges(
    10n,
    250000n,
    async ({ fromBlock, toBlock }) => {
      seen.push([fromBlock, toBlock]);
      return [fromBlock];
    },
    INDEXED_LOG_SPAN,
  );
  expect(seen).toEqual([
    [10n, 100009n],
    [100010n, 200009n],
    [200010n, 250000n],
  ]);
  expect(rows).toEqual([10n, 100010n, 200010n]);
});
