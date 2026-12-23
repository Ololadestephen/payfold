import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  decodeFunctionData,
  erc20Abi,
  numberToHex,
  zeroAddress,
  type EIP1193Provider,
} from "viem";
import { abi } from "../src/abi";
import { type Config } from "../src/network/protocol";
import {
  reconcile,
  simulate,
  submit,
  type Action,
  type Terms,
} from "../src/settlement/transactions";

import { invoiceCall } from "../src/settlement/actions";
import { readAttempt } from "../src/settlement/journal";

const rpc = vi.hoisted(() => ({
  getBlockNumber: vi.fn(),
  call: vi.fn(),
  estimateGas: vi.fn(),
  getBlock: vi.fn(),
  getTransaction: vi.fn(),
  getTransactionCount: vi.fn(),
  getTransactionReceipt: vi.fn(),
  readContract: vi.fn(),
}));
const chain = vi.hoisted(() => ({
  client: rpc,
  assets: [{}, {}],
  checkChain: vi.fn(),
  readInvoice: vi.fn(),
  preview: vi.fn(),
  verifyReceipt: vi.fn(),
  compute: "0x1111111111111111111111111111111111111111" as const,
}));
vi.mock("../src/network/protocol", () => chain);

const hash = numberToHex(777, { size: 32 });
const head = { number: 3n, hash: numberToHex(3, { size: 32 }) };
const config: Required<Omit<Config, "lendingOracle" | "fixedTerm">> = {
  computePurchases: true,
  address: "0x2222222222222222222222222222222222222222",
  recipient: "0x3333333333333333333333333333333333333333",
  payer: "0x4444444444444444444444444444444444444444",
  codeHash: numberToHex(1, { size: 32 }),
  deploymentBlockHash: numberToHex(2, { size: 32 }),
  invoiceId: "10",
  deploymentBlock: "2",
};
const terms: Terms = {
  composite: chain.compute,
  shares: 100n,
  mode: 1,
  expiresAt: 1234567890n,
  expectedPayer: zeroAddress,
  clientRef: numberToHex(300, { size: 32 }),
  minimumOut: [100n, 51n],
};
const invoice = {
  terms,
  recipient: config.recipient,
  status: 0,
  predecessor: 0n,
};
const approve: Action = { kind: "approve", id: 10n };
const pay: Action = { kind: "pay", id: 10n };
const send = vi.fn();
let connected = config.payer;
let allowance = 0n;
const wallet = {
  request: async ({
    method,
    params,
  }: {
    method: string;
    params: unknown[];
  }) => {
    switch (method) {
      case "eth_chainId":
        return "0x7a69";
      case "eth_accounts":
        return [connected];
      case "eth_getBlockByNumber":
        return { hash: config.deploymentBlockHash };
      case "eth_sendTransaction":
        return send(params[0]);
      default:
        throw Error(method);
    }
  },
} as EIP1193Provider;

beforeEach(() => {
  vi.resetAllMocks();
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    get length() {
      return stored.size;
    },
    key: (index: number) => [...stored.keys()][index],
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  });
  connected = config.payer;
  allowance = 0n;
  send.mockResolvedValue(hash);
  chain.readInvoice.mockResolvedValue(invoice);
  chain.preview.mockResolvedValue([101n, 51n]);
  chain.verifyReceipt.mockResolvedValue({ hash });
  rpc.getBlockNumber.mockResolvedValue(3n);
  rpc.getBlock.mockResolvedValue(head);
  rpc.getTransactionCount.mockResolvedValue(7);
  rpc.estimateGas.mockResolvedValue(170000n);
  rpc.readContract.mockImplementation(
    ({ functionName }) =>
      ({ balanceOf: 100n, allowance, invoiceIdFor: 10n })[
        functionName as "balanceOf" | "allowance" | "invoiceIdFor"
      ],
  );
  rpc.call.mockResolvedValue({ data: numberToHex(1, { size: 32 }) });
});

afterEach(() => vi.unstubAllGlobals());

function write(action: Action) {
  return submit(config, wallet, connected, action, vi.fn());
}

describe("preflight and exact calls", () => {
  it("constructs the cancellation and payment calls for the specified invoice", () => {
    const cancel = invoiceCall(config, "cancel", 10n);
    const payment = invoiceCall(config, "pay", 10n);
    expect(cancel.to).toBe(config.address);
    expect(payment.to).toBe(config.address);
    expect(decodeFunctionData({ abi, data: cancel.data })).toEqual({
      functionName: "cancelInvoice",
      args: [10n],
    });
    expect(decodeFunctionData({ abi, data: payment.data })).toEqual({
      functionName: "pay",
      args: [10n],
    });
  });
  it("approves only exact invoice shares from zero allowance and journals before prompting", async () => {
    allowance = 0n;
    send.mockImplementation(() => {
      expect(readAttempt(config, connected)!.action).toEqual(approve);
      return hash;
    });
    const attempt = await write(approve);
    const tx = send.mock.calls[0][0];
    expect(tx.to).toBe(chain.compute);
    expect(tx.gas).toBe(numberToHex(204000n));
    expect(decodeFunctionData({ abi: erc20Abi, data: tx.data })).toEqual({
      functionName: "approve",
      args: [config.address, 100n],
    });
    expect(rpc.call).toHaveBeenCalledWith({
      blockNumber: 3n,
      account: config.payer,
      ...attempt.call,
    });
    expect(readAttempt(config, connected)).toEqual(attempt);
    expect(
      readAttempt({ ...config, deploymentBlockHash: hash }, connected),
    ).toBeUndefined();
    await expect(write(approve)).rejects.toThrow(/earlier/);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("requires revoking a smaller or larger existing allowance before approving or paying a single invoice", async () => {
    const revoke: Action = { kind: "revoke", id: 10n };

    // Existing smaller allowance (50 < 100): blocks both approve and pay until revoked to 0
    allowance = 50n;
    await expect(simulate(config, connected, approve)).rejects.toThrow(
      /Clear your existing Compute approval/,
    );
    await expect(simulate(config, connected, pay)).rejects.toThrow(
      /Approval required/,
    );

    // Existing larger allowance (250 > 100): blocks pay (with or without gas gift) and approve until revoked
    allowance = 250n;
    await expect(simulate(config, connected, pay)).rejects.toThrow(
      /exceeds this invoice/,
    );
    await expect(
      simulate(config, connected, { kind: "pay", id: 10n, nativeGift: 5n }),
    ).rejects.toThrow(/exceeds this invoice/);
    await expect(simulate(config, connected, approve)).rejects.toThrow(
      /Clear your existing Compute approval/,
    );

    // Revoking clears to 0 and recovers cleanly when allowance drops to 0
    send.mockRejectedValueOnce(Error("offline"));
    await write(revoke);
    const attempt = readAttempt(config, connected)!;
    expect(
      decodeFunctionData({ abi: erc20Abi, data: attempt.call.data }),
    ).toEqual({ functionName: "approve", args: [config.address, 0n] });
    expect(await reconcile(config, attempt)).toEqual({ status: "checking" });
    allowance = 0n;
    expect(await reconcile(config, attempt)).toEqual({
      status: "allowance-observed",
    });
    expect(readAttempt(config, connected)).toBeUndefined();

    // Cannot revoke when allowance is already 0 or already exact
    await expect(simulate(config, connected, revoke)).rejects.toThrow(
      /No approval to clear/,
    );
    allowance = 100n;
    await expect(simulate(config, connected, revoke)).rejects.toThrow(
      /already matches/,
    );
  });

  it("rechecks authorization, allowance, status and floors after prior simulation", async () => {
    await expect(simulate(config, connected, pay)).rejects.toThrow(
      /Approval required/,
    );
    allowance = 100n;
    expect(await simulate(config, connected, pay)).toBe(170000n);
    await expect(write(approve)).rejects.toThrow(/unnecessary/);
    chain.readInvoice.mockResolvedValueOnce({
      ...invoice,
      terms: { ...terms, expectedPayer: config.address },
    });
    await expect(write(pay)).rejects.toThrow(/another payer/);
    chain.preview.mockResolvedValueOnce([120n, 50n]);
    await expect(write(pay)).rejects.toThrow(/minimum/);
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    ["paid", 1],
    ["canceled", 2],
    ["replaced", 3],
    ["expired", 4],
  ])(
    "does not request payment when the invoice became %s after review",
    async (_, status) => {
      allowance = 100n;
      expect(await simulate(config, connected, pay)).toBe(170000n);
      chain.readInvoice.mockResolvedValue({ ...invoice, status });
      await expect(write(pay)).rejects.toThrow(/no longer open/);
      expect(send).not.toHaveBeenCalled();
      expect(readAttempt(config, connected)).toBeUndefined();
    },
  );

  it("does not prompt after a simulation error or wallet change", async () => {
    rpc.call.mockRejectedValueOnce(Error("simulation failed"));
    await expect(write(approve)).rejects.toThrow(/simulation failed/);
    rpc.call.mockResolvedValueOnce({ data: numberToHex(0, { size: 32 }) });
    await expect(write(approve)).rejects.toThrow(/simulation failed/);
    connected = config.address;
    await expect(
      submit(config, wallet, config.payer, approve, vi.fn()),
    ).rejects.toThrow(/account changed/);
    expect(send).not.toHaveBeenCalled();
    expect(readAttempt(config, connected)).toBeUndefined();
  });

  it("refuses a different fork before prompting", async () => {
    await expect(
      submit(
        { ...config, deploymentBlockHash: hash },
        wallet,
        connected,
        approve,
        vi.fn(),
      ),
    ).rejects.toThrow(/local Anvil/);
    expect(send).not.toHaveBeenCalled();
    expect(readAttempt(config, connected)).toBeUndefined();
  });

  it("revalidates and succeeds after harmless block advancement during preflight", async () => {
    allowance = 100n;
    const advanced = { number: 7n, hash: numberToHex(7, { size: 32 }) };
    rpc.getBlock.mockImplementation(async (ref?: { blockNumber?: bigint }) => {
      if (ref?.blockNumber === head.number) return head;
      if (ref?.blockNumber === advanced.number) return advanced;
      return rpc.getBlock.mock.calls.length === 1 ? head : advanced;
    });
    rpc.estimateGas
      .mockResolvedValueOnce(170000n)
      .mockResolvedValueOnce(180000n);

    const attempt = await write(pay);
    expect(rpc.call).toHaveBeenCalledTimes(2);
    expect(rpc.call).toHaveBeenLastCalledWith({
      blockNumber: advanced.number,
      account: config.payer,
      ...attempt.call,
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toMatchObject({
      nonce: numberToHex(7),
      gas: numberToHex(216000n),
    });
  });

  it.each([
    [
      "replacement at the same height",
      async (ref?: { blockNumber?: bigint }) => {
        if (ref?.blockNumber === head.number) return { ...head, hash };
        return rpc.getBlock.mock.calls.length === 1 ? head : { ...head, hash };
      },
    ],
    [
      "backwards block height",
      async (ref?: { blockNumber?: bigint }) => {
        if (ref?.blockNumber === head.number) return head;
        return rpc.getBlock.mock.calls.length === 1
          ? head
          : { number: 2n, hash: numberToHex(2, { size: 32 }) };
      },
    ],
    [
      "reorg of the revalidated block",
      async (ref?: { blockNumber?: bigint }) => {
        const advanced = { number: 7n, hash: numberToHex(7, { size: 32 }) };
        if (ref?.blockNumber === head.number) return head;
        if (ref?.blockNumber === advanced.number) return { ...advanced, hash };
        return rpc.getBlock.mock.calls.length === 1 ? head : advanced;
      },
    ],
  ])("stops before prompting on a %s", async (_, blockImpl) => {
    rpc.getBlock.mockImplementation(blockImpl);
    await expect(write(approve)).rejects.toThrow(/Chain head changed/);
    expect(send).not.toHaveBeenCalled();
    expect(readAttempt(config, connected)).toBeUndefined();
  });

  it("stops before prompting when nonce, allowance, status or minimums change on an advanced block", async () => {
    allowance = 100n;
    const advanced = { number: 7n, hash: numberToHex(7, { size: 32 }) };
    const advanceBlocks = () => {
      let latestReads = 0;
      rpc.getBlock.mockImplementation(async (ref?: { blockNumber?: bigint }) => {
        if (ref?.blockNumber === head.number) return head;
        if (ref?.blockNumber === advanced.number) return advanced;
        return latestReads++ === 0 ? head : advanced;
      });
    };

    // Pending nonce mismatch
    advanceBlocks();
    rpc.getTransactionCount.mockImplementation(async (args) =>
      "blockTag" in args && args.blockTag === "pending" ? 8 : 7,
    );
    await expect(write(pay)).rejects.toThrow(/pending transaction/);

    // Confirmed nonce changed on the advanced block
    advanceBlocks();
    rpc.getTransactionCount.mockImplementation(async (args) =>
      "blockNumber" in args && args.blockNumber === advanced.number ? 8 : 7,
    );
    await expect(write(pay)).rejects.toThrow(/pending transaction/);
    rpc.getTransactionCount.mockResolvedValue(7);

    // Reviewed minimum breached on the advanced block
    advanceBlocks();
    chain.preview
      .mockResolvedValueOnce([101n, 51n])
      .mockResolvedValueOnce([101n, 50n]);
    await expect(write(pay)).rejects.toThrow(/minimum/);

    // Invoice canceled on the advanced block
    advanceBlocks();
    chain.readInvoice
      .mockResolvedValueOnce(invoice)
      .mockResolvedValueOnce({ ...invoice, status: 2 });
    await expect(write(pay)).rejects.toThrow(/no longer open/);

    // Exact approval shifted between initial prepare and advanced block
    advanceBlocks();
    rpc.readContract.mockImplementation(({ functionName, blockNumber }) => {
      if (functionName === "allowance")
        return blockNumber === advanced.number ? 150n : 100n;
      return 100n;
    });
    await expect(write(pay)).rejects.toThrow(/exceeds this invoice/);

    expect(send).not.toHaveBeenCalled();
    expect(readAttempt(config, connected)).toBeUndefined();
  });

  it("skips a redemption estimate in shares mode and sends only pay(id)", async () => {
    allowance = 100n;
    chain.readInvoice.mockResolvedValue({
      ...invoice,
      terms: { ...terms, mode: 0, minimumOut: [] },
    });
    const tx = await write(pay);
    expect(chain.preview).not.toHaveBeenCalled();
    expect(decodeFunctionData({ abi, data: tx.call.data })).toEqual({
      functionName: "pay",
      args: [10n],
    });
    expect(tx.call.to).toBe(config.address);
  });
});

describe("recovery", () => {
  it("leaves the invoice unpaid and preserves allowance after a rejected payment", async () => {
    allowance = 100n;
    send.mockRejectedValueOnce({ code: 4001 });
    await expect(write(pay)).rejects.toThrow(/Wallet request rejected/);
    expect(readAttempt(config, connected)).toBeUndefined();
    expect(send).toHaveBeenCalledTimes(1);
    expect(chain.verifyReceipt).not.toHaveBeenCalled();
    expect(await simulate(config, connected, pay)).toBe(170000n);
  });

  it("clears a request the wallet refused to authorize without retrying", async () => {
    send.mockRejectedValueOnce({ code: 4100 });
    await expect(write(approve)).rejects.toThrow(/Wallet permission denied/);
    expect(readAttempt(config, connected)).toBeUndefined();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("skips reconciliation while the wallet request owns the lock and reads the current journal once released", async () => {
    const held = new Set<string>();
    vi.stubGlobal("navigator", {
      locks: {
        async request<T>(
          key: string,
          options: { ifAvailable: boolean },
          callback: (lock: Lock | null) => T,
        ): Promise<Awaited<T>> {
          expect(options.ifAvailable).toBe(true);
          if (held.has(key)) return await callback(null);
          held.add(key);
          try {
            return await callback({ name: key, mode: "exclusive" });
          } finally {
            held.delete(key);
          }
        },
      },
    });
    let returnHash!: (value: typeof hash) => void;
    send.mockReturnValueOnce(
      new Promise<typeof hash>((resolve) => {
        returnHash = resolve;
      }),
    );
    const first = write(approve);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    const beforeHash = readAttempt(config, connected)!;
    expect(beforeHash.hash).toBeUndefined();
    allowance = 100n;
    await expect(write(approve)).rejects.toThrow(
      /wallet request is in progress/,
    );
    expect(await reconcile(config, beforeHash)).toEqual({ status: "checking" });
    expect(readAttempt(config, connected)).toEqual(beforeHash);
    returnHash(hash);
    const saved = await first;
    expect(readAttempt(config, connected)).toEqual(saved);
    rpc.getTransactionReceipt.mockRejectedValueOnce(Error("RPC unavailable"));
    expect(await reconcile(config, beforeHash)).toEqual({ status: "checking" });
    expect(rpc.getTransactionReceipt).toHaveBeenCalledExactlyOnceWith({ hash });
    expect(readAttempt(config, connected)).toEqual(saved);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("fails closed on damaged storage and invalid action identity", async () => {
    connected = config.recipient;
    const action: Action = { kind: "create", terms };
    await write(action);
    const key = localStorage.key(0)!;
    const saved = JSON.parse(localStorage.getItem(key)!);
    for (const damaged of [
      "",
      "{",
      "null",
      "{}",
      JSON.stringify({ ...saved, account: config.payer }),
      JSON.stringify({ ...saved, status: "paid" }),
      JSON.stringify({ ...saved, hash: "0x123" }),
      JSON.stringify({ ...saved, action: { kind: "pay", id: "10n" } }),
      JSON.stringify({
        ...saved,
        action: { ...saved.action, terms: { ...saved.action.terms, mode: 2 } },
      }),
      JSON.stringify({
        ...saved,
        action: {
          ...saved.action,
          terms: { ...saved.action.terms, shares: "50n" },
        },
      }),
    ]) {
      localStorage.setItem(key, damaged);
      expect(() => readAttempt(config, connected)).toThrow(
        /saved wallet request/,
      );
      await expect(write(action)).rejects.toThrow(/saved wallet request/);
    }
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("distinguishes rejection from a lost response and recovers the successor by clientRef", async () => {
    connected = config.recipient;
    const replacement: Action = { kind: "replace", id: 9n, terms };
    send.mockRejectedValueOnce({ code: 4001 });
    await expect(write(replacement)).rejects.toThrow(/rejected/);
    expect(readAttempt(config, connected)).toBeUndefined();
    send.mockRejectedValueOnce(Error("offline"));
    await write(replacement);
    const attempt = readAttempt(config, connected)!;
    expect(attempt.hash).toBeUndefined();
    expect(attempt.action).toEqual(replacement);
    expect(await reconcile(config, attempt)).toEqual({ status: "checking" });
    chain.readInvoice.mockResolvedValue({ ...invoice, predecessor: 9n });
    expect(await reconcile(config, attempt)).toEqual({
      status: "confirmed",
      invoiceId: 10n,
    });
    expect(readAttempt(config, connected)).toBeUndefined();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("keeps a lost approval pending until the exact allowance is seen", async () => {
    send.mockRejectedValueOnce(Error("offline"));
    await write(approve);
    const attempt = readAttempt(config, connected)!;
    expect(await reconcile(config, attempt)).toEqual({ status: "checking" });
    allowance = 100n;
    expect(await reconcile(config, attempt)).toEqual({
      status: "allowance-observed",
    });
    expect(readAttempt(config, connected)).toBeUndefined();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("clears a reverted transaction only after verifying the exact call", async () => {
    const attempt = await write(approve);
    rpc.getTransactionReceipt.mockResolvedValue({
      blockNumber: 4n,
      blockHash: hash,
      transactionHash: hash,
      transactionIndex: 0,
      status: "reverted",
    });
    rpc.getBlock.mockResolvedValue({ hash, transactions: [hash] });
    const tx = {
      hash,
      blockHash: hash,
      from: connected,
      to: chain.compute,
      input: attempt.call.data,
      value: 0n,
    };
    rpc.getTransaction
      .mockResolvedValueOnce({ ...tx, input: "0x01" })
      .mockResolvedValue(tx);
    expect(await reconcile(config, attempt)).toEqual({ status: "checking" });
    expect(await reconcile(config, attempt)).toEqual({ status: "reverted" });
    expect(readAttempt(config, connected)).toBeUndefined();
  });

  it("requires a matching canonical receipt and independently verified payment", async () => {
    allowance = 100n;
    const attempt = await write(pay);
    const receipt = {
      blockNumber: 4n,
      blockHash: hash,
      transactionHash: hash,
      transactionIndex: 0,
      status: "success",
    };
    rpc.getTransactionReceipt.mockResolvedValue(receipt);
    rpc.getTransaction.mockResolvedValue({
      hash,
      blockHash: hash,
      from: connected,
      to: config.address,
      input: attempt.call.data,
      value: 0n,
    });
    rpc.getBlock
      .mockResolvedValueOnce({ hash: config.deploymentBlockHash })
      .mockResolvedValue({ hash, transactions: [hash] });
    chain.readInvoice.mockResolvedValue({
      ...invoice,
      paidBy: connected,
      status: 1,
    });
    expect(await reconcile(config, attempt)).toEqual({ status: "checking" });
    chain.verifyReceipt.mockRejectedValueOnce(Error("missing payment event"));
    expect(await reconcile(config, attempt)).toEqual({ status: "checking" });
    expect(readAttempt(config, connected)).toBeDefined();
    expect(await reconcile(config, attempt)).toEqual({
      status: "confirmed",
      invoiceId: 10n,
    });
    expect(readAttempt(config, connected)).toBeUndefined();
  });
});

describe("atomic invoice batches", () => {
  function action(): Extract<Action, { kind: "batch" }> {
    return {
      kind: "batch",
      allowed: allowance,
      total: 200n,
      items: [10n, 11n].map((id) => ({
        id,
        recipient: config.recipient,
        terms,
      })),
    };
  }
  beforeEach(() => {
    rpc.readContract.mockImplementation(({ functionName }) =>
      functionName === "allowance" ? allowance : 200n,
    );
  });
  it("only approves the exact checked aggregate and journals it before sending", async () => {
    const batch = action();
    send.mockImplementation(() => {
      expect(readAttempt(config, connected)?.action).toEqual(batch);
      return hash;
    });
    const attempt = await write(batch);
    expect(attempt.call.to).toEqual(chain.compute);
    expect(
      decodeFunctionData({ abi: erc20Abi, data: attempt.call.data }),
    ).toEqual({ functionName: "approve", args: [config.address, 200n] });
    expect(send).toHaveBeenCalledOnce();
  });
  it("requires clearing an unexpected allowance before approving", async () => {
    allowance = 555n;
    const attempt = await write(action());
    expect(
      decodeFunctionData({ abi: erc20Abi, data: attempt.call.data }),
    ).toEqual({ functionName: "approve", args: [config.address, 0n] });
    expect(readAttempt(config, connected)).toEqual(attempt);
  });
  it("rejects duplicates, excessive totals and the wrong wallet", async () => {
    const batch = action();
    await expect(write({ ...batch, total: 201n })).rejects.toThrow();
    await expect(
      write({ ...batch, items: [batch.items[0], batch.items[0]] }),
    ).rejects.toThrow();
    await expect(
      write({ ...batch, items: batch.items.slice().reverse() }),
    ).rejects.toThrow();
    connected = config.recipient;
    await expect(write(batch)).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
  });
  it("binds the review to every invoice, allowance and minimum before the prompt", async () => {
    allowance = 200n;
    const batch = action();
    expect(await simulate(config, connected, batch)).toBe(170000n);
    chain.readInvoice
      .mockResolvedValueOnce(invoice)
      .mockResolvedValueOnce({ ...invoice, status: 3 });
    await expect(write(batch)).rejects.toThrow(/no longer open/);
    chain.readInvoice.mockResolvedValueOnce({
      ...invoice,
      recipient: config.address,
    });
    await expect(write(batch)).rejects.toThrow(/details changed/);
    chain.readInvoice.mockResolvedValueOnce({
      ...invoice,
      terms: { ...terms, shares: 1n },
    });
    await expect(write(batch)).rejects.toThrow(/details changed/);
    chain.preview
      .mockResolvedValueOnce([100n, 51n])
      .mockResolvedValueOnce([100n, 50n]);
    await expect(write(batch)).rejects.toThrow(/minimum/);
    allowance = 201n;
    await expect(write(batch)).rejects.toThrow(/approval changed/);
    expect(send).not.toHaveBeenCalled();
  });
  it("submits one batch, keeps it locked until all receipts match and never retries it", async () => {
    allowance = 200n;
    const attempt = await write(action());
    expect(decodeFunctionData({ abi, data: attempt.call.data })).toEqual({
      functionName: "payBatch",
      args: [[10n, 11n], 200n],
    });
    expect(attempt.call.to).toBe(config.address);
    rpc.getTransactionReceipt.mockResolvedValue({
      blockNumber: 4n,
      blockHash: hash,
      transactionHash: hash,
      transactionIndex: 0,
      status: "success",
    });
    rpc.getTransaction.mockResolvedValue({
      hash,
      blockHash: hash,
      from: connected,
      to: config.address,
      input: attempt.call.data,
      value: 0n,
    });
    rpc.getBlock.mockResolvedValue({ hash, transactions: [hash] });
    chain.readInvoice.mockResolvedValue({
      ...invoice,
      paidBy: connected,
      status: 1,
    });
    const event = { hash, logIndex: 0, blockHash: hash };
    chain.verifyReceipt
      .mockResolvedValueOnce(event)
      .mockResolvedValueOnce({ ...event, logIndex: 1, hash: head.hash });
    expect(await reconcile(config, attempt)).toEqual({ status: "checking" });
    await expect(write(action())).rejects.toThrow(/earlier/);
    chain.verifyReceipt
      .mockResolvedValueOnce(event)
      .mockResolvedValueOnce({ ...event, logIndex: 1 });
    expect(await reconcile(config, attempt)).toEqual({
      status: "batch-confirmed",
      hash,
    });
    expect(readAttempt(config, connected)).toBeUndefined();
    expect(send).toHaveBeenCalledOnce();
  });

  it("revalidates batch settlement across harmless block advancement and preserves gifts, minimums and exact approval", async () => {
    allowance = 200n;
    const advanced = { number: 8n, hash: numberToHex(8, { size: 32 }) };
    const batchWithGas: Extract<Action, { kind: "batch" }> = {
      ...action(),
      items: [
        { id: 10n, recipient: config.recipient, terms, nativeGift: 5n },
        { id: 11n, recipient: config.recipient, terms, nativeGift: 0n },
      ],
    };
    let latestReads = 0;
    rpc.getBlock.mockImplementation(async (ref?: { blockNumber?: bigint }) => {
      if (ref?.blockNumber === head.number) return head;
      if (ref?.blockNumber === advanced.number) return advanced;
      return latestReads++ === 0 ? head : advanced;
    });
    rpc.estimateGas
      .mockResolvedValueOnce(250000n)
      .mockResolvedValueOnce(260000n);

    const attempt = await write(batchWithGas);
    expect(decodeFunctionData({ abi, data: attempt.call.data })).toEqual({
      functionName: "payBatchWithGas",
      args: [[10n, 11n], 200n, [5n, 0n]],
    });
    expect(attempt.call.value).toBe(5n);
    expect(rpc.call).toHaveBeenCalledTimes(2);
    expect(rpc.call).toHaveBeenLastCalledWith({
      blockNumber: advanced.number,
      account: config.payer,
      ...attempt.call,
    });
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][0]).toMatchObject({
      value: numberToHex(5n),
      nonce: numberToHex(7),
      gas: numberToHex(312000n),
    });
  });

  it("rejects batch settlement on an advanced block if an invoice, minimum, exact approval, nonce or canonical hash changes", async () => {
    allowance = 200n;
    const advanced = { number: 8n, hash: numberToHex(8, { size: 32 }) };
    const advanceBlocks = () => {
      let latestReads = 0;
      rpc.getBlock.mockImplementation(async (ref?: { blockNumber?: bigint }) => {
        if (ref?.blockNumber === head.number) return head;
        if (ref?.blockNumber === advanced.number) return advanced;
        return latestReads++ === 0 ? head : advanced;
      });
    };

    // One batch invoice drops below reviewed minimum at block 8
    advanceBlocks();
    chain.preview.mockImplementation(async (_shares, blockNumber) =>
      blockNumber === advanced.number ? [101n, 50n] : [101n, 51n],
    );
    await expect(write(action())).rejects.toThrow(/below its minimum/);
    chain.preview.mockResolvedValue([101n, 51n]);

    // One batch invoice closes at block 8
    advanceBlocks();
    chain.readInvoice.mockImplementation(async (_cfg, id, blockNumber) =>
      blockNumber === advanced.number && id === 11n
        ? { ...invoice, status: 2 }
        : invoice,
    );
    await expect(write(action())).rejects.toThrow(/no longer open/);
    chain.readInvoice.mockResolvedValue(invoice);

    // Exact aggregate approval changes at block 8
    advanceBlocks();
    rpc.readContract.mockImplementation(({ functionName, blockNumber }) => {
      if (functionName === "allowance")
        return blockNumber === advanced.number ? 199n : 200n;
      return 200n;
    });
    await expect(write(action())).rejects.toThrow(/approval changed/);
    rpc.readContract.mockImplementation(({ functionName }) =>
      functionName === "allowance" ? allowance : 200n,
    );

    // Pending nonce changed during batch prepare
    advanceBlocks();
    rpc.getTransactionCount.mockImplementation(async (args) =>
      "blockTag" in args && args.blockTag === "pending" ? 8 : 7,
    );
    await expect(write(action())).rejects.toThrow(/pending transaction/);
    rpc.getTransactionCount.mockResolvedValue(7);

    // Reorg at simulated block 3
    rpc.getBlock.mockImplementation(async (ref?: { blockNumber?: bigint }) =>
      ref?.blockNumber === head.number ? { ...head, hash } : head,
    );
    await expect(write(action())).rejects.toThrow(/Chain head changed/);

    expect(send).not.toHaveBeenCalled();
    expect(readAttempt(config, connected)).toBeUndefined();
  });
});
