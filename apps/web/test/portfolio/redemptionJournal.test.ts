// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { numberToHex, type Hex } from "viem";
import type { Account, WalletRequests } from "../../src/account";
import { client } from "../../src/network/local";
import {
  prepareRedemption,
  redemptionCall,
} from "../../src/contributor/portfolio/redemption";
import {
  readRedemption,
  submitRedemption,
} from "../../src/contributor/portfolio/redemptionJournal";
import { checkWallet } from "../../src/settlement/transactions";
import { config } from "../localFixture";

vi.mock("../../src/settlement/transactions", () => ({ checkWallet: vi.fn() }));
vi.mock("../../src/contributor/portfolio/redemption", async (original) => ({
  ...(await original<
    typeof import("../../src/contributor/portfolio/redemption")
  >()),
  prepareRedemption: vi.fn(),
}));

const terms = {
  holder: config.recipient,
  shares: 100n,
  floors: [1n, 2n, 3n, 4n],
};
const block20Hash = config.deploymentBlockHash;
const block25Hash = ("0x" + "25".repeat(32)) as Hex;
const reorgHash = ("0x" + "99".repeat(32)) as Hex;
const txHash = ("0x" + "aa".repeat(32)) as Hex;

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

it("records an unknown broadcast before the wallet request and blocks retries", async () => {
  vi.mocked(prepareRedemption).mockResolvedValue({
    blockNumber: 20n,
    blockHash: block20Hash,
    call: redemptionCall(terms),
    gas: 100n,
  });
  vi.spyOn(client, "getBlock").mockResolvedValue({
    number: 20n,
    hash: block20Hash,
  } as Awaited<ReturnType<typeof client.getBlock>>);
  vi.spyOn(client, "getTransactionCount").mockResolvedValue(4);
  const request = vi.fn(async () => {
    expect(readRedemption(config, terms.holder)).toMatchObject({
      terms,
      hash: undefined,
      origin: { block: 20n, hash: block20Hash, nonce: 4 },
    });
    throw Error("Wallet disconnected");
  });
  const account: Account = {
    address: terms.holder,
    local: true,
    name: "Test recipient",
    provider: { request: request as WalletRequests["request"] },
  };
  await submitRedemption(config, account, terms);
  expect(checkWallet).toHaveBeenCalledWith(
    config,
    account.provider,
    terms.holder,
  );
  await expect(submitRedemption(config, account, terms)).rejects.toThrow(
    "earlier wallet request",
  );
  expect(request).toHaveBeenCalledOnce();
});

it("revalidates and submits redemption after harmless block advancement", async () => {
  const call = redemptionCall(terms);
  vi.mocked(prepareRedemption)
    .mockResolvedValueOnce({
      blockNumber: 20n,
      blockHash: block20Hash,
      call,
      gas: 100_000n,
    })
    .mockResolvedValueOnce({
      blockNumber: 25n,
      blockHash: block25Hash,
      call,
      gas: 110_000n,
    });
  vi.spyOn(client, "getBlock").mockImplementation(async (ref) => {
    if (ref && "blockNumber" in ref && ref.blockNumber === 20n) {
      return { number: 20n, hash: block20Hash } as Awaited<
        ReturnType<typeof client.getBlock>
      >;
    }
    return { number: 25n, hash: block25Hash } as Awaited<
      ReturnType<typeof client.getBlock>
    >;
  });
  vi.spyOn(client, "getTransactionCount").mockResolvedValue(4);
  const request = vi.fn(async () => txHash);
  const account: Account = {
    address: terms.holder,
    local: true,
    name: "Test recipient",
    provider: { request: request as WalletRequests["request"] },
  };

  await submitRedemption(config, account, terms);

  expect(prepareRedemption).toHaveBeenNthCalledWith(2, config, terms, {
    number: 25n,
    hash: block25Hash,
  });
  expect(request).toHaveBeenCalledExactlyOnceWith({
    method: "eth_sendTransaction",
    params: [
      {
        from: terms.holder,
        ...call,
        nonce: numberToHex(4),
        gas: numberToHex(132_000n),
      },
    ],
  });
  expect(readRedemption(config, terms.holder)).toMatchObject({
    terms,
    hash: txHash,
    origin: { block: 25n, hash: block25Hash, nonce: 4 },
  });
});

it("stops redemption before prompting on reorg, backwards head, nonce change or breached minimums", async () => {
  const call = redemptionCall(terms);
  const request = vi.fn(async () => txHash);
  const account: Account = {
    address: terms.holder,
    local: true,
    name: "Test recipient",
    provider: { request: request as WalletRequests["request"] },
  };

  // Reorg at initial block 20
  vi.mocked(prepareRedemption).mockResolvedValue({
    blockNumber: 20n,
    blockHash: block20Hash,
    call,
    gas: 100_000n,
  });
  vi.spyOn(client, "getBlock").mockImplementation(async (ref) => {
    if (ref && "blockNumber" in ref && ref.blockNumber === 20n) {
      return { number: 20n, hash: reorgHash } as Awaited<
        ReturnType<typeof client.getBlock>
      >;
    }
    return { number: 25n, hash: block25Hash } as Awaited<
      ReturnType<typeof client.getBlock>
    >;
  });
  vi.spyOn(client, "getTransactionCount").mockResolvedValue(4);
  await expect(submitRedemption(config, account, terms)).rejects.toThrow(
    /chain changed/i,
  );

  // Backwards head
  vi.spyOn(client, "getBlock").mockImplementation(async (ref) => {
    if (ref && "blockNumber" in ref && ref.blockNumber === 20n) {
      return { number: 20n, hash: block20Hash } as Awaited<
        ReturnType<typeof client.getBlock>
      >;
    }
    return { number: 19n, hash: reorgHash } as Awaited<
      ReturnType<typeof client.getBlock>
    >;
  });
  await expect(submitRedemption(config, account, terms)).rejects.toThrow(
    /chain changed/i,
  );

  // Reorg of the revalidated block 25
  vi.mocked(prepareRedemption)
    .mockResolvedValueOnce({
      blockNumber: 20n,
      blockHash: block20Hash,
      call,
      gas: 100_000n,
    })
    .mockResolvedValueOnce({
      blockNumber: 25n,
      blockHash: block25Hash,
      call,
      gas: 100_000n,
    });
  vi.spyOn(client, "getBlock").mockImplementation(async (ref) => {
    if (ref && "blockNumber" in ref && ref.blockNumber === 20n) {
      return { number: 20n, hash: block20Hash } as Awaited<
        ReturnType<typeof client.getBlock>
      >;
    }
    if (ref && "blockNumber" in ref && ref.blockNumber === 25n) {
      return { number: 25n, hash: reorgHash } as Awaited<
        ReturnType<typeof client.getBlock>
      >;
    }
    return { number: 25n, hash: block25Hash } as Awaited<
      ReturnType<typeof client.getBlock>
    >;
  });
  await expect(submitRedemption(config, account, terms)).rejects.toThrow(
    /chain changed/i,
  );

  // Nonce changed on advanced block 25
  vi.mocked(prepareRedemption)
    .mockResolvedValueOnce({
      blockNumber: 20n,
      blockHash: block20Hash,
      call,
      gas: 100_000n,
    })
    .mockResolvedValueOnce({
      blockNumber: 25n,
      blockHash: block25Hash,
      call,
      gas: 100_000n,
    });
  vi.spyOn(client, "getBlock").mockImplementation(async (ref) => {
    if (ref && "blockNumber" in ref && ref.blockNumber === 20n) {
      return { number: 20n, hash: block20Hash } as Awaited<
        ReturnType<typeof client.getBlock>
      >;
    }
    return { number: 25n, hash: block25Hash } as Awaited<
      ReturnType<typeof client.getBlock>
    >;
  });
  vi.spyOn(client, "getTransactionCount").mockImplementation(async (args) =>
    "blockNumber" in args && args.blockNumber === 25n ? 5 : 4,
  );
  await expect(submitRedemption(config, account, terms)).rejects.toThrow(
    /pending transaction/i,
  );

  // Reviewed minimums breached on advanced block 25
  vi.spyOn(client, "getTransactionCount").mockResolvedValue(4);
  vi.mocked(prepareRedemption)
    .mockResolvedValueOnce({
      blockNumber: 20n,
      blockHash: block20Hash,
      call,
      gas: 100_000n,
    })
    .mockRejectedValueOnce(
      Error("Redemption output is below the reviewed minimum."),
    );
  await expect(submitRedemption(config, account, terms)).rejects.toThrow(
    /reviewed minimum/i,
  );

  expect(request).not.toHaveBeenCalled();
  expect(readRedemption(config, terms.holder)).toBeUndefined();
});
