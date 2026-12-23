// @vitest-environment jsdom
import { it, expect, afterEach, vi } from "vitest";
import {
  encodeAbiParameters,
  encodeEventTopics,
  encodeFunctionData,
  erc20Abi,
  numberToHex,
  parseEther,
  toHex,
  zeroAddress,
  type Hex,
  type TransactionReceipt,
} from "viem";
import { config } from "../localFixture";
import type { Account } from "../../src/account";
import { compute, usdc } from "../../src/lending/market";
import * as lendingRead from "../../src/lending/read";
import { lendingCall, settledAmount } from "../../src/lending/history";
import { client, LOCAL_CHAIN_ID } from "../../src/network/local";
import {
  exactDelivery,
  pendingTransfer,
  recipient,
  reviewTransfer,
  submitTransfer,
} from "../../src/payroll/transfer";
import { requireIdleWallet, transferKey } from "../../src/settlement/journal";
const { payer: from, recipient: to } = config;
afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});
it("checks destinations and prevents retries across payment tools", () => {
  for (const target of [
    zeroAddress,
    compute,
    usdc,
    from,
    "test@example.test",
    "0x",
  ])
    expect(() => recipient(target, from)).toThrow();
  expect(recipient(" " + to, from)).toBe(to);
  localStorage.setItem(transferKey(config, from), "pending");
  expect(() => requireIdleWallet(config, from)).toThrow(/pending transfer/);
});
it.each(["Compute", "USDC"] as const)(
  "checks the exact %s debit and credit",
  (currency) => {
    const token = currency === "Compute" ? compute : usdc;
    const value = 10n ** (currency === "Compute" ? 18n : 6n);
    const order = { from, to, currency, value };
    const log = {
      address: token,
      topics: encodeEventTopics({
        abi: erc20Abi,
        eventName: "Transfer",
        args: { from, to },
      }),
      data: toHex(value, { size: 32 }),
    };
    const receipt = {
      to: token,
      from,
      status: "success",
      logs: [log],
    } as unknown as TransactionReceipt;
    expect(exactDelivery(receipt, order)).toBe(true);
    expect(exactDelivery(receipt, { ...order, to: config.address })).toBe(
      false,
    );
    expect(exactDelivery(receipt, { ...order, value: value + 1n })).toBe(false);
    expect(exactDelivery({ ...receipt, status: "reverted" }, order)).toBe(
      false,
    );
    const input = encodeFunctionData({
      abi: erc20Abi,
      functionName: "transfer",
      args: [to, value],
    });
    const op = lendingCall({ from, to: token, input }, config.address)!;
    expect(op.category).toBe("Transfers");
    expect(settledAmount(op, receipt)).toBe("1 " + currency);
    expect(() => settledAmount(op, { ...receipt, logs: [] })).toThrow();
  },
);

it("keeps malformed saved transfers blocked without submitting another request", async () => {
  for (const raw of ["{", "null", '{"order":{}}']) {
    localStorage.setItem(transferKey(config, from), raw);
    expect(() => pendingTransfer(config, from)).toThrow(/unreadable/);
    expect(() => requireIdleWallet(config, from)).toThrow(/pending transfer/);
  }
});

function stubTransferRpc(initial: {
  blockNumber: bigint;
  blockHash: Hex;
  balance: bigint;
  allowance: bigint;
  recipientCode: Hex;
  gasPrice: bigint;
  nativeBalance: bigint;
  nonce: number;
  pendingNonce: number;
  gas: bigint;
}) {
  const state = { ...initial };
  const txHash = ("0x" + "de".repeat(32)) as Hex;
  const trueBool = encodeAbiParameters([{ type: "bool" }], [true]);
  vi.spyOn(lendingRead, "verifyFork").mockResolvedValue(undefined);
  vi.spyOn(client, "getBlock").mockImplementation(
    async () =>
      ({
        number: state.blockNumber,
        hash: state.blockHash,
      }) as Awaited<ReturnType<typeof client.getBlock>>,
  );
  vi.spyOn(client, "readContract").mockImplementation(async (args) => {
    if (args.functionName === "balanceOf") return state.balance;
    if (args.functionName === "allowance") return state.allowance;
    throw Error("Unexpected readContract: " + String(args.functionName));
  });
  vi.spyOn(client, "getCode").mockImplementation(async () => state.recipientCode);
  vi.spyOn(client, "getGasPrice").mockImplementation(async () => state.gasPrice);
  vi.spyOn(client, "getBalance").mockImplementation(
    async () => state.nativeBalance,
  );
  vi.spyOn(client, "getTransactionCount").mockImplementation(async (args) =>
    "blockTag" in args && args.blockTag === "pending"
      ? state.pendingNonce
      : state.nonce,
  );
  vi.spyOn(client, "call").mockImplementation(async () => ({ data: trueBool }));
  vi.spyOn(client, "estimateGas").mockImplementation(async () => state.gas);

  const sendTx = vi.fn(async () => txHash);
  const provider = {
    request: vi.fn(async ({ method }: { method: string }) => {
      if (method === "eth_chainId") return numberToHex(LOCAL_CHAIN_ID);
      if (method === "eth_accounts") return [from];
      if (method === "eth_getBlockByNumber")
        return { hash: config.deploymentBlockHash };
      if (method === "eth_sendTransaction") return sendTx();
      throw Error("Unexpected provider request: " + method);
    }),
  };
  const account = {
    address: from,
    name: "Test wallet",
    local: false,
    provider,
  } as unknown as Account;
  const fixedConfig = { ...config, fixedTerm: true as const };
  return { state, account, fixedConfig, sendTx, txHash };
}

it("revalidates and succeeds after harmless block advancement between review and confirm", async () => {
  const { state, account, fixedConfig, sendTx, txHash } = stubTransferRpc({
    blockNumber: 100n,
    blockHash: ("0x" + "11".repeat(32)) as Hex,
    balance: parseEther("1"),
    allowance: parseEther("0.1"),
    recipientCode: "0x",
    gasPrice: 1_000_000_000n,
    nativeBalance: parseEther("1"),
    nonce: 7,
    pendingNonce: 7,
    gas: 90_000n,
  });

  const review = await reviewTransfer(
    fixedConfig,
    from,
    "Compute",
    to,
    "0.1",
    parseEther("0.005"),
  );
  expect(review.step).toBe("send");
  expect(review.block).toBe("100");

  // Simulate normal continuous chain progression while the confirmation modal is open.
  state.blockNumber = 104n;
  state.blockHash = ("0x" + "22".repeat(32)) as Hex;
  state.gas = 92_000n;
  state.gasPrice = 1_050_000_000n;

  const submitted = await submitTransfer(fixedConfig, account, review);
  expect(submitted).toBe(txHash);
  expect(sendTx).toHaveBeenCalledTimes(1);
  const saved = pendingTransfer(fixedConfig, from);
  expect(saved?.block).toBe("104");
  expect(saved?.anchor).toBe("0x" + "22".repeat(32));
  expect(saved?.hash).toBe(txHash);
  expect(saved?.order.nativeGift).toBe(parseEther("0.005").toString());
});

it.each([
  [
    "pending nonce changed",
    (s: ReturnType<typeof stubTransferRpc>["state"]) => {
      s.blockNumber = 101n;
      s.blockHash = ("0x" + "33".repeat(32)) as Hex;
      s.pendingNonce = 8;
    },
    /block or account changed/i,
  ],
  [
    "token balance fell below transfer amount",
    (s: ReturnType<typeof stubTransferRpc>["state"]) => {
      s.blockNumber = 101n;
      s.blockHash = ("0x" + "33".repeat(32)) as Hex;
      s.balance = parseEther("0.05");
    },
    /available Compute balance/i,
  ],
  [
    "allowance changed before confirm",
    (s: ReturnType<typeof stubTransferRpc>["state"]) => {
      s.blockNumber = 101n;
      s.blockHash = ("0x" + "33".repeat(32)) as Hex;
      s.allowance = 0n;
    },
    /balance, approval, or account activity changed/i,
  ],
  [
    "recipient gained contract code",
    (s: ReturnType<typeof stubTransferRpc>["state"]) => {
      s.blockNumber = 101n;
      s.blockHash = ("0x" + "33".repeat(32)) as Hex;
      s.recipientCode = "0x6001";
    },
    /personal receiving address/i,
  ],
  [
    "native HYPE balance fell below gift plus fees",
    (s: ReturnType<typeof stubTransferRpc>["state"]) => {
      s.blockNumber = 101n;
      s.blockHash = ("0x" + "33".repeat(32)) as Hex;
      s.nativeBalance = parseEther("0.004");
    },
    /HYPE/i,
  ],
  [
    "estimated network fees jumped sharply",
    (s: ReturnType<typeof stubTransferRpc>["state"]) => {
      s.blockNumber = 101n;
      s.blockHash = ("0x" + "33".repeat(32)) as Hex;
      s.gasPrice = 2_000_000_000n;
    },
    /fees increased/i,
  ],
  [
    "block height moved backwards",
    (s: ReturnType<typeof stubTransferRpc>["state"]) => {
      s.blockNumber = 99n;
      s.blockHash = ("0x" + "33".repeat(32)) as Hex;
    },
    /block or account changed/i,
  ],
])(
  "rejects submission without prompting wallet when %s",
  async (_label, mutate, expectedError) => {
    const { state, account, fixedConfig, sendTx } = stubTransferRpc({
      blockNumber: 100n,
      blockHash: ("0x" + "11".repeat(32)) as Hex,
      balance: parseEther("1"),
      allowance: parseEther("0.1"),
      recipientCode: "0x",
      gasPrice: 1_000_000_000n,
      nativeBalance: parseEther("1"),
      nonce: 7,
      pendingNonce: 7,
      gas: 90_000n,
    });
    const review = await reviewTransfer(
      fixedConfig,
      from,
      "Compute",
      to,
      "0.1",
      parseEther("0.005"),
    );
    mutate(state);
    await expect(submitTransfer(fixedConfig, account, review)).rejects.toThrow(
      expectedError,
    );
    expect(sendTx).not.toHaveBeenCalled();
    expect(pendingTransfer(fixedConfig, from)).toBeUndefined();
  },
);
