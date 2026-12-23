import { expect, it } from "vitest";
import { encodeEventTopics, type TransactionReceipt } from "viem";
import { config } from "./localFixture";
import { abi } from "../src/abi";
import { fixedEvent } from "../src/lending/fixedHistory";
import { localAccount } from "../src/account";
import { usdc } from "../src/lending/market";
import { encodeFunctionData, erc20Abi } from "viem";
const log = {
  address: config.address,
  topics: encodeEventTopics({
    abi,
    eventName: "LoanAccepted",
    args: { id: 1n, lender: config.payer, borrower: config.recipient },
  }),
  data: "0x",
  removed: false,
  transactionHash: config.codeHash,
  blockHash: config.deploymentBlockHash,
};
const receipt = {
  to: config.address,
  from: config.recipient,
  logs: [log],
  transactionHash: config.codeHash,
  blockHash: config.deploymentBlockHash,
  status: "success",
} as unknown as TransactionReceipt;
it("matches a single event from Payfold to the right signer and receipt", () => {
  expect(fixedEvent(receipt, config.address)).toMatchObject({
    id: 1n,
    action: "Accept loan #1",
  });
  expect(
    fixedEvent({ ...receipt, status: "reverted" }, config.address),
  ).toBeUndefined();
  expect(fixedEvent(receipt, config.recipient)).toBeUndefined();
  expect(() =>
    fixedEvent({ ...receipt, from: config.payer }, config.address),
  ).toThrow(/signer/);
  expect(() =>
    fixedEvent(
      { ...receipt, logs: [...receipt.logs, ...receipt.logs] },
      config.address,
    ),
  ).toThrow(/receipt/);
  expect(() =>
    fixedEvent(
      { ...receipt, transactionHash: config.deploymentBlockHash },
      config.address,
    ),
  ).toThrow(/receipt/);
});
it("blocks USDC approval to external spenders from fixed-term test roles", async () => {
  const wallet = localAccount(config, "recipient");
  await expect(
    wallet.provider.request({
      method: "eth_sendTransaction",
      params: [
        {
          from: config.recipient,
          to: usdc,
          data: encodeFunctionData({
            abi: erc20Abi,
            functionName: "approve",
            args: [config.payer, 1n],
          }),
        },
      ],
    }),
  ).rejects.toThrow(/Invalid local approval/);
});
