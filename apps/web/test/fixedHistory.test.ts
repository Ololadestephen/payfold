import { afterEach, expect, it, vi } from "vitest";
import {
  encodeAbiParameters,
  encodeEventTopics,
  encodeFunctionData,
  erc20Abi,
  type TransactionReceipt,
} from "viem";
import { config } from "./localFixture";
import { abi } from "../src/abi";
import { fixedEntry, fixedEvent } from "../src/lending/fixedHistory";
import { localAccount } from "../src/account";
import { client } from "../src/network/local";
import { usdc } from "../src/lending/market";
afterEach(() => vi.restoreAllMocks());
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

it("distinguishes RepaymentHeld + LoanRepaid for borrower vs lender and enforces receipt checks", async () => {
  const repayment = 20_200_000n;
  const heldLog = {
    address: config.address,
    topics: encodeEventTopics({
      abi,
      eventName: "RepaymentHeld",
      args: { id: 1n, lender: config.payer },
    }),
    data: encodeAbiParameters([{ type: "uint256" }], [repayment]),
    removed: false,
    transactionHash: config.codeHash,
    blockHash: config.deploymentBlockHash,
  };
  const repaidLog = {
    address: config.address,
    topics: encodeEventTopics({
      abi,
      eventName: "LoanRepaid",
      args: { id: 1n, lender: config.payer, borrower: config.recipient },
    }),
    data: "0x",
    removed: false,
    transactionHash: config.codeHash,
    blockHash: config.deploymentBlockHash,
  };
  const heldReceipt = {
    to: config.address,
    from: config.recipient,
    logs: [heldLog, repaidLog],
    transactionHash: config.codeHash,
    blockHash: config.deploymentBlockHash,
    blockNumber: 12n,
    status: "success",
  } as unknown as TransactionReceipt;

  expect(fixedEvent(heldReceipt, config.address)).toMatchObject({
    name: "LoanRepaid",
    id: 1n,
    heldAmount: repayment,
    action: "Repay fixed loan #1 (held in Payfold)",
  });

  // Orphan RepaymentHeld or tampered hashes fail closed
  expect(() =>
    fixedEvent(
      { ...heldReceipt, logs: [heldLog] } as unknown as TransactionReceipt,
      config.address,
    ),
  ).toThrow(/receipt/);
  expect(() =>
    fixedEvent(
      {
        ...heldReceipt,
        logs: [{ ...heldLog, removed: true }, repaidLog],
      } as unknown as TransactionReceipt,
      config.address,
    ),
  ).toThrow(/receipt/);
  expect(() =>
    fixedEvent({ ...heldReceipt, from: config.payer }, config.address),
  ).toThrow(/signer/);

  vi.spyOn(client, "readContract").mockResolvedValue({
    lender: config.payer,
    borrower: config.recipient,
    principal: 20_000_000n,
    collateral: 10n ** 18n,
    repayment,
    offerExpiry: 100n,
    duration: 86400n,
    dueAt: 200n,
    claimAt: 300n,
    status: 2,
  });

  // Borrower sees discharge (held for lender); lender sees held/ready to withdraw — NOT received in wallet.
  expect(
    await fixedEntry(heldReceipt, config.address, config.recipient),
  ).toEqual({
    category: "Borrow",
    action: "Repay fixed loan #1 (held for lender)",
    amount: "20.2 USDC",
  });
  expect(await fixedEntry(heldReceipt, config.address, config.payer)).toEqual({
    category: "Earn",
    action: "Repayment held #1 (ready to withdraw)",
    amount: "20.2 USDC",
  });
});

it("decodes RepaymentWithdrawn and LoanGraceExtended with strict signer checks and zero transfer amount on grace extension", async () => {
  const withdrawnAmount = 15_150_000n;
  const withdrawLog = {
    address: config.address,
    topics: encodeEventTopics({
      abi,
      eventName: "RepaymentWithdrawn",
      args: { lender: config.payer, to: config.recipient },
    }),
    data: encodeAbiParameters([{ type: "uint256" }], [withdrawnAmount]),
    removed: false,
    transactionHash: config.codeHash,
    blockHash: config.deploymentBlockHash,
  };
  const withdrawReceipt = {
    to: config.address,
    from: config.payer,
    logs: [withdrawLog],
    transactionHash: config.codeHash,
    blockHash: config.deploymentBlockHash,
    blockNumber: 13n,
    status: "success",
  } as unknown as TransactionReceipt;

  expect(fixedEvent(withdrawReceipt, config.address)).toEqual({
    name: "RepaymentWithdrawn",
    lender: config.payer,
    to: config.recipient,
    amount: withdrawnAmount,
    action: "Withdraw held USDC",
    borrowerAction: false,
  });
  expect(() =>
    fixedEvent({ ...withdrawReceipt, from: config.recipient }, config.address),
  ).toThrow(/signer/);
  expect(() =>
    fixedEvent(
      { ...withdrawReceipt, transactionHash: config.deploymentBlockHash },
      config.address,
    ),
  ).toThrow(/receipt/);
  expect(
    await fixedEntry(withdrawReceipt, config.address, config.payer),
  ).toEqual({
    category: "Earn",
    action: "Withdraw held USDC",
    amount: "15.15 USDC",
  });

  const extendedClaimAt = 1_700_000_000n;
  const extendLog = {
    address: config.address,
    topics: encodeEventTopics({
      abi,
      eventName: "LoanGraceExtended",
      args: { id: 2n, borrower: config.recipient },
    }),
    data: encodeAbiParameters([{ type: "uint64" }], [extendedClaimAt]),
    removed: false,
    transactionHash: config.codeHash,
    blockHash: config.deploymentBlockHash,
  };
  const extendReceipt = {
    to: config.address,
    from: config.recipient,
    logs: [extendLog],
    transactionHash: config.codeHash,
    blockHash: config.deploymentBlockHash,
    blockNumber: 14n,
    status: "success",
  } as unknown as TransactionReceipt;

  expect(fixedEvent(extendReceipt, config.address)).toEqual({
    name: "LoanGraceExtended",
    id: 2n,
    borrower: config.recipient,
    claimAt: extendedClaimAt,
    action: "Extend grace #2",
    borrowerAction: true,
  });
  expect(() =>
    fixedEvent({ ...extendReceipt, from: config.payer }, config.address),
  ).toThrow(/signer/);
  expect(() =>
    fixedEvent(
      { ...extendReceipt, blockHash: config.codeHash },
      config.address,
    ),
  ).toThrow(/receipt/);

  vi.spyOn(client, "readContract").mockResolvedValue({
    lender: config.payer,
    borrower: config.recipient,
    principal: 20_000_000n,
    collateral: 10n ** 18n,
    repayment: 20_200_000n,
    offerExpiry: 100n,
    duration: 86400n,
    dueAt: 200n,
    claimAt: extendedClaimAt,
    status: 1,
  });

  // Grace extension transfers NO funds -> amount must be omitted!
  const borrowEntry = await fixedEntry(
    extendReceipt,
    config.address,
    config.recipient,
  );
  expect(borrowEntry).toEqual({
    category: "Borrow",
    action: "Extend grace #2",
  });
  expect(borrowEntry && "amount" in borrowEntry).toBe(false);

  const earnEntry = await fixedEntry(
    extendReceipt,
    config.address,
    config.payer,
  );
  expect(earnEntry).toEqual({
    category: "Earn",
    action: "Extend grace #2",
  });
});
