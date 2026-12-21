// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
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
afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

it("records an unknown broadcast before the wallet request and blocks retries", async () => {
  vi.mocked(prepareRedemption).mockResolvedValue({
    blockNumber: 20n,
    blockHash: config.deploymentBlockHash,
    call: redemptionCall(terms),
    gas: 100n,
  });
  vi.spyOn(client, "getBlock").mockResolvedValue({
    hash: config.deploymentBlockHash,
  } as Awaited<ReturnType<typeof client.getBlock>>);
  vi.spyOn(client, "getTransactionCount").mockResolvedValue(4);
  const request = vi.fn(async () => {
    expect(readRedemption(config, terms.holder)).toMatchObject({
      terms,
      hash: undefined,
      origin: { block: 20n, hash: config.deploymentBlockHash, nonce: 4 },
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
