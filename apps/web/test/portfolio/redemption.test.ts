import {
  encodeAbiParameters,
  encodeEventTopics,
  encodeFunctionResult,
  erc20Abi,
  zeroAddress,
  type Address,
  type Log,
} from "viem";
import { afterEach, expect, it, vi } from "vitest";
import { assets, compute } from "../../src/network/montra";
import * as protocol from "../../src/network/protocol";
import {
  prepareRedemption,
  redemptionAbi,
  redemptionCall,
  redemptionDelivery,
} from "../../src/contributor/portfolio/redemption";
import { config } from "../localFixture";

afterEach(() => vi.restoreAllMocks());

const terms = {
  holder: config.recipient,
  shares: 100n,
  floors: [1n, 2n, 3n, 4n],
};

function transfer(
  address: Address,
  from: Address,
  to: Address,
  value: bigint,
): Log {
  return {
    address,
    blockHash: config.deploymentBlockHash,
    blockNumber: 1n,
    transactionHash: config.codeHash,
    transactionIndex: 0,
    logIndex: 0,
    removed: false,
    topics: encodeEventTopics({
      abi: erc20Abi,
      eventName: "Transfer",
      args: { from, to },
    }) as Log["topics"],
    data: encodeAbiParameters([{ type: "uint256" }], [value]),
  };
}

it("targets Compute and verifies the holder's exact burn and net constituent credits", () => {
  expect(redemptionCall(terms).to).toBe(compute);
  expect(() => redemptionCall({ ...terms, floors: [1n] })).toThrow("Invalid");
  const logs = [
    transfer(compute, terms.holder, zeroAddress, terms.shares),
    ...assets.map(({ address }, index) =>
      transfer(address, compute, terms.holder, terms.floors[index]),
    ),
  ];
  expect(redemptionDelivery(logs, terms)).toEqual(terms.floors);
  expect(() => redemptionDelivery(logs.slice(1), terms)).toThrow("Share burn");
  expect(() =>
    redemptionDelivery(
      [...logs, transfer(assets[3].address, terms.holder, config.payer, 1n)],
      terms,
    ),
  ).toThrow("EQMU");
});

it("prepareRedemption checks simulated outputs against reviewed minimums at the supplied block", async () => {
  vi.spyOn(protocol, "checkChain").mockResolvedValue(undefined);
  vi.spyOn(protocol.client, "estimateGas").mockResolvedValue(150_000n);
  vi.spyOn(protocol.client, "getBalance").mockResolvedValue(10n ** 18n);
  vi.spyOn(protocol.client, "getGasPrice").mockResolvedValue(1_000_000_000n);
  const block = { number: 25n, hash: config.deploymentBlockHash };

  vi.spyOn(protocol.client, "call").mockResolvedValueOnce({
    data: encodeFunctionResult({
      abi: redemptionAbi,
      functionName: "redeem",
      result: [1n, 2n, 3n, 4n],
    }),
  });
  const ok = await prepareRedemption(config, terms, block);
  expect(ok).toMatchObject({
    blockNumber: 25n,
    blockHash: config.deploymentBlockHash,
    gas: 150_000n,
  });

  vi.spyOn(protocol.client, "call").mockResolvedValueOnce({
    data: encodeFunctionResult({
      abi: redemptionAbi,
      functionName: "redeem",
      result: [1n, 2n, 3n, 3n],
    }),
  });
  await expect(prepareRedemption(config, terms, block)).rejects.toThrow(
    /reviewed minimum/i,
  );
});
