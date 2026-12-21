import { beforeEach, expect, it, vi } from "vitest";
import { assets, compute } from "../../src/network/montra";
import {
  previewPortfolioRedemption,
  readPortfolio,
} from "../../src/contributor/portfolio/readPortfolio";
import { config } from "../localFixture";

const rpc = vi.hoisted(() => ({
  loadConfig: vi.fn(),
  checkChain: vi.fn(),
  getBlock: vi.fn(),
  readContract: vi.fn(),
  preview: vi.fn(),
}));
vi.mock("../../src/network/protocol", async (original) => ({
  ...(await original<typeof import("../../src/network/protocol")>()),
  ...rpc,
  client: rpc,
}));
const head = { number: 42n, hash: config.deploymentBlockHash };
const holdings = [25n, 40n, 0n, 90n];
const estimates = [14n, 15n, 20n, 6n];

beforeEach(() => {
  vi.resetAllMocks();
  rpc.getBlock.mockResolvedValue(head);
  rpc.loadConfig.mockResolvedValue(config);
  rpc.readContract.mockImplementation(
    async ({ address }: { address: string }) =>
      address === compute
        ? 100n
        : holdings[assets.findIndex((asset) => asset.address === address)],
  );
  rpc.preview.mockResolvedValue(estimates);
});

it("reads the wallet's shares, actual token balances and estimates at one block", async () => {
  expect(await readPortfolio(config.recipient)).toEqual({
    holder: config.recipient,
    shares: 100n,
    holdings,
    estimates,
    block: 42n,
    blockHash: head.hash,
  });
  expect(rpc.checkChain).toHaveBeenCalledWith(config, 42n);
  for (const address of [compute, ...assets.map((asset) => asset.address)]) {
    expect(rpc.readContract).toHaveBeenCalledWith(
      expect.objectContaining({
        address,
        functionName: "balanceOf",
        args: [config.recipient],
        blockNumber: 42n,
      }),
    );
  }
  expect(rpc.preview).toHaveBeenCalledWith(100n, 42n);
});

it("keeps token holdings available when redemption rounds down or the wallet has no shares", async () => {
  rpc.preview.mockRejectedValueOnce(Error("Estimate rounds to zero"));
  expect(await readPortfolio(config.recipient)).toMatchObject({
    holdings,
    estimates: undefined,
  });
  rpc.readContract.mockResolvedValueOnce(0n);
  expect(await readPortfolio(config.recipient)).toMatchObject({
    shares: 0n,
    holdings,
  });
  expect(rpc.preview).toHaveBeenCalledTimes(1);
});

it("withholds holdings if the block changes during the check", async () => {
  rpc.getBlock
    .mockResolvedValueOnce(head)
    .mockResolvedValueOnce({ ...head, hash: config.codeHash });
  await expect(readPortfolio(config.recipient)).rejects.toThrow(
    "block changed",
  );
});

it("prices the selected portion without exceeding the snapshot balance", async () => {
  const snapshot = await readPortfolio(config.recipient);
  rpc.preview.mockClear();
  await expect(previewPortfolioRedemption(snapshot, 101n)).rejects.toThrow(
    "exceeds",
  );
  expect(rpc.preview).not.toHaveBeenCalled();
  await expect(previewPortfolioRedemption(snapshot, 20n)).resolves.toEqual(
    estimates,
  );
  expect(rpc.preview).toHaveBeenCalledWith(20n, snapshot.block);
  rpc.getBlock.mockResolvedValueOnce({ ...head, hash: config.codeHash });
  await expect(previewPortfolioRedemption(snapshot, 20n)).rejects.toThrow(
    "block changed",
  );
});
