import { afterEach, expect, it, vi } from "vitest";
import {
  encodeAbiParameters,
  encodeEventTopics,
  numberToHex,
  zeroAddress,
  zeroHash,
  type Address,
  type Log,
} from "viem";
import { abi } from "../src/abi";
import {
  assets,
  checkChain,
  client,
  compute,
  confirmedAmounts,
  loadConfig,
  preview,
  readInvoice,
  verifyReceipt,
  type Config,
  type Invoice,
} from "../src/protocol";

const address = (n: number): Address => numberToHex(n, { size: 20 });
const hash = (n: number) => numberToHex(n, { size: 32 });
const config: Config = {
  address: address(1),
  payer: address(2),
  recipient: address(3),
  codeHash:
    "0xa12d25add37566a9ca568fb90ef8c26d42d06ddff8e1a176537873efe694dee8",
  genesisHash: hash(9),
  invoiceId: "12",
  deploymentBlock: "100",
};
const id = 12n;
const legs = assets.map((a) => a.address);
const floors = [100n, 101n, 102n, 103n];

function fixture(
  mode = 1,
  quantities = mode === 1 ? floors : [25n],
  delivered: Address[] = mode === 1 ? legs : [compute],
) {
  const invoice: Invoice = {
    terms: {
      composite: compute,
      shares: 25n,
      mode,
      expiresAt: 500n,
      expectedPayer: zeroAddress,
      clientRef: hash(12),
      minimumOut: mode === 1 ? floors : [],
    },
    recipient: config.recipient,
    paidBy: config.payer,
    status: 1,
    settlementBlock: 105n,
    assets: mode === 1 ? legs : [],
    predecessor: 0n,
    successor: 0n,
  };
  const transactionHash = hash(19);
  const block = {
    number: 105n,
    hash: hash(20),
    transactions: [hash(18), transactionHash],
  };
  const log: Log<bigint, number, false> = {
    address: config.address,
    blockHash: block.hash,
    blockNumber: block.number,
    transactionHash,
    transactionIndex: 1,
    logIndex: 7,
    removed: false,
    topics: encodeEventTopics({
      abi,
      eventName: "InvoicePaid",
      args: { id, payer: config.payer, recipient: config.recipient },
    }) as Log["topics"],
    data: encodeAbiParameters(
      [
        { type: "uint8" },
        { type: "uint256" },
        { type: "address[]" },
        { type: "uint256[]" },
      ],
      [mode, 25n, delivered, quantities],
    ),
  };
  const evidence = {
    block,
    logs: [log],
    receipt: {
      blockHash: block.hash,
      blockNumber: block.number,
      transactionHash,
      transactionIndex: 1,
      status: "success" as const,
      logs: [{ ...log }],
    },
  };
  return {
    invoice,
    evidence,
    check: () => confirmedAmounts(config.address, id, invoice, evidence),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("validates the local deployment identity independently of links", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(Response.json(config))
      .mockResolvedValueOnce(Response.json({ ...config, codeHash: zeroHash }))
      .mockResolvedValueOnce(Response.json({ ...config, invoiceId: "0" })),
  );
  expect(await loadConfig()).toEqual(config);
  await expect(loadConfig()).rejects.toThrow("Unrecognized");
  await expect(loadConfig()).rejects.toThrow("identifiers");
});

it("blocks wrong-chain reads before checking contract addresses", async () => {
  vi.spyOn(client, "getChainId").mockResolvedValue(99901);
  await expect(checkChain(config, 105n)).rejects.toThrow("Wrong network");
  await expect(
    checkChain({ ...config, codeHash: zeroHash }, 105n),
  ).rejects.toThrow("Unknown settlement");
});

it("rejects zero estimates and changed basket order", async () => {
  const { invoice } = fixture();
  const reader = vi.spyOn(client, "readContract");
  reader
    .mockResolvedValueOnce([1n, 2n, 3n, 0n])
    .mockResolvedValueOnce({ ...invoice, assets: [...legs].reverse() });
  await expect(preview(25n, 105n)).rejects.toThrow("positive");
  await expect(readInvoice(config, id, 105n)).rejects.toThrow("terms");
  expect(reader).toHaveBeenNthCalledWith(
    1,
    expect.objectContaining({ blockNumber: 105n, args: [25n] }),
  );
});

it("rejects open invoices or a settlement above local head", async () => {
  const { invoice } = fixture();
  await expect(
    verifyReceipt(config, id, { ...invoice, status: 0 }),
  ).rejects.toThrow("No confirmed payment");
  vi.spyOn(client, "getBlockNumber").mockResolvedValue(104n);
  await expect(verifyReceipt(config, id, invoice)).rejects.toThrow("Waiting");
});

it("compares exact shares and all underlying quantities with their terms", () => {
  expect(fixture(0).check()).toEqual([25n]);
  expect(fixture().check()).toEqual(floors);
  const more = [110n, 111n, 112n, 113n];
  expect(fixture(1, more).check()).toEqual(more);
  expect(fixture(0, [24n]).check).toThrow("Delivery");
  expect(fixture(1, [100n, 101n, 102n, 102n]).check).toThrow("Delivery");
  expect(fixture(1, [100n]).check).toThrow("Delivery");
  expect(fixture(1, floors, [...legs].reverse()).check).toThrow("Delivery");
});

it("requires a unique event from the correct contract in both log sources", () => {
  const { evidence, check } = fixture();
  const log = evidence.logs[0];
  evidence.logs = [];
  expect(check).toThrow();
  evidence.logs = [log, log];
  expect(check).toThrow();
  evidence.logs = [{ ...log, address: compute }];
  expect(check).toThrow();
  evidence.logs = [log];
  evidence.receipt.logs = [];
  expect(check).toThrow();
  evidence.receipt.logs = [log, log];
  expect(check).toThrow();
  evidence.receipt.logs = [{ ...log, data: "0x" }];
  expect(check).toThrow();
});

it("withholds delivery after a reorg or a reverted transaction", () => {
  const { evidence, invoice, check } = fixture();
  const { block, receipt } = evidence;
  expect(() =>
    confirmedAmounts(config.address, id, invoice, {
      ...evidence,
      receipt: { ...receipt, status: "reverted" },
    }),
  ).toThrow();
  block.transactions.reverse();
  expect(check).toThrow();
  block.transactions.reverse();
  block.hash = hash(100);
  expect(check).toThrow();
});

it("rejects a different payer, recipient, invoice ID or amount", () => {
  const { evidence, invoice } = fixture();
  for (const change of [
    { paidBy: address(44) },
    { recipient: address(45) },
    { terms: { ...invoice.terms, expectedPayer: address(44) } },
    { terms: { ...invoice.terms, shares: 24n } },
  ]) {
    expect(() =>
      confirmedAmounts(config.address, id, { ...invoice, ...change }, evidence),
    ).toThrow();
  }
  expect(() =>
    confirmedAmounts(config.address, id + 1n, invoice, evidence),
  ).toThrow();
});
