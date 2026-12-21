import { beforeEach, expect, it, vi } from "vitest";
import { openConversionMarket } from "../../src/network/conversionQuote";

const rpc = vi.hoisted(() => ({
  getChainId: vi.fn(),
  getBlock: vi.fn(),
  readContract: vi.fn(),
  simulateContract: vi.fn(),
}));
vi.mock("viem", async (actual) => ({
  ...(await actual<typeof import("viem")>()),
  createPublicClient: () => rpc,
}));
const quoter = "0x379F556c5a748BD7Cc9baF0F7A344094Ac1814f5";
const poolManager = "0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1";
const block = { number: 12n, hash: "0x111", timestamp: 100n };

beforeEach(() => {
  vi.resetAllMocks();
  rpc.getChainId.mockResolvedValue(99901);
  rpc.getBlock.mockResolvedValue(block);
  rpc.readContract
    .mockResolvedValueOnce(quoter)
    .mockResolvedValueOnce(poolManager)
    .mockResolvedValueOnce(poolManager)
    .mockResolvedValueOnce(6);
});

it("requires matching same-block two-hop and per-pool quotes", async () => {
  rpc.simulateContract
    .mockResolvedValueOnce({ result: [20n, 4n] })
    .mockResolvedValueOnce({ result: [5n, 8n] })
    .mockResolvedValueOnce({ result: [5n, 4n] });
  const market = await openConversionMarket();
  expect(await market.quote(100n)).toMatchObject({ hypeOut: 20n, usdcOut: 5n });
  expect(
    rpc.simulateContract.mock.calls.every(
      ([call]) => call.blockNumber === 12n && call.account === undefined,
    ),
  ).toBe(true);
  await market.confirmBlock();
  rpc.getBlock.mockResolvedValueOnce({ ...block, hash: "0x222" });
  await expect(market.confirmBlock()).rejects.toThrow("block changed");
});

it("rejects a two-hop result that disagrees with the per-pool route", async () => {
  rpc.simulateContract
    .mockResolvedValueOnce({ result: [20n, 4n] })
    .mockResolvedValueOnce({ result: [4n, 8n] })
    .mockResolvedValueOnce({ result: [5n, 4n] });
  const market = await openConversionMarket();
  await expect(market.quote(100n)).rejects.toThrow("quotes disagree");
});
